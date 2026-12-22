import {
  type PluginSurfaceProps,
  useRpc,
  useSettings,
} from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import {
  type EffectiveProfileRow,
  type GuardMode,
  type MidSessionSwitch,
  type PoolThresholdOverride,
  type ProfileRole,
  type ProfileRule,
  type QuotaRemaining,
  type QuotaWindowKind,
  type RouteDecision,
  type RouterSettings,
  type UnknownUsagePolicy,
  listQuotaPools,
  previewRouteRpc,
  QUOTA_WINDOW_KINDS,
  routerSettings,
} from "../shared/settings.ts";
import { DraggableRow, type DragState, dropIndex, shiftFor } from "./drag-reorder.tsx";
import { FloorStepper } from "./floor-stepper.tsx";
import { useProfileChanges } from "./staff-data.tsx";

const KIND_LABEL: Record<QuotaWindowKind, string> = { fiveHour: "5시간", weekly: "주간" };
const KIND_SHORT: Record<QuotaWindowKind, string> = { fiveHour: "5h", weekly: "주" };

type Tone = "ok" | "warn" | "danger" | "muted";

/** danger = at/below floor (skipped), warn = within 10 points of it. */
function kindTone(remaining: number | null, floor: number): Tone {
  if (remaining === null) return "muted";
  if (remaining <= floor) return "danger";
  if (remaining <= floor + 10) return "warn";
  return "ok";
}

function formatRemainingSummary(remaining: QuotaRemaining): string | undefined {
  const parts = QUOTA_WINDOW_KINDS.filter((k) => remaining[k] !== null).map(
    (k) => `${KIND_LABEL[k]} ${remaining[k]}%`,
  );
  return parts.length > 0 ? `잔여 ${parts.join(" · ")}` : undefined;
}

const UNKNOWN_USAGE_OPTIONS: readonly { label: string; value: UnknownUsagePolicy }[] = [
  { label: "건너뛰기 (안전 · 사용량 확인된 모델 우선)", value: "skip" },
  { label: "허용 (API 종량제·미지원 프로바이더 포함)", value: "allow" },
];

const GUARD_MODE_OPTIONS: readonly { label: string; value: GuardMode }[] = [
  { label: "금지 프로바이더만 차단 (권장)", value: "block-only" },
  { label: "한도 미달 시 자동 폴백", value: "auto-fallback" },
];

const MID_SESSION_OPTIONS: readonly { label: string; value: MidSessionSwitch }[] = [
  { label: "같은 대화에서 자동 전환 (권장)", value: "handover" },
  { label: "아무것도 안 함", value: "off" },
];

const ROLE_META: readonly { role: ProfileRole; label: string }[] = [
  { role: "primary", label: "기본" },
  { role: "light", label: "경량" },
  { role: "advisor", label: "어드바이저" },
  { role: "orchestrator", label: "오케스트레이터" },
];

function formatDecisionLine(decision: RouteDecision): string {
  const first = decision.picks[0];
  if (!first) return "가용 모델 없음";
  const modelText = first.model ? `${first.provider}/${first.model}` : first.provider;
  const emerg = first.emergencyFallback ? " ⚠ 비상 폴백" : "";
  return `${first.name} · ${modelText}${emerg}`;
}

function decisionHint(decision: RouteDecision): string | undefined {
  const first = decision.picks[0];
  if (!first) return decision.warnings[0];
  const summary = formatRemainingSummary(first.remaining) ?? "사용량 미확인";
  const fellBack = first.outsideRole ? " · 역할 밖 대체" : "";
  const emerg = first.emergencyFallback ? " · 모든 후보가 하한 이하라 잔여 최대 후보를 반환" : "";
  return `${summary}${fellBack}${emerg}`;
}

/** Row status shown instead of quota when the profile cannot be routed at all. */
function rowBlockedText(row: EffectiveProfileRow): string | null {
  if (row.providerBlocked) return "차단된 프로바이더";
  if (row.providerDisabledInConfig) return "Paseo에서 비활성";
  if (row.quotaStatus !== "available") return "사용량 미확인";
  return null;
}

export function ModelRouterSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(routerSettings);
  const fetchPreview = useRpc(previewRouteRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [refreshing, setRefreshing] = useState(false);

  useProfileChanges();
  const previewQuery = useQuery({
    queryKey: ["model-router", "preview"],
    queryFn: () => fetchPreview({ refresh: false }),
    staleTime: 10_000,
  });

  const handleSave = useCallback(
    async (next: RouterSettings): Promise<boolean> => {
      if (settings.status !== "ready") return false;
      const ok = await settings.save(next, settings.revision);
      if (!ok) {
        toast.error(settings.saveError ?? "설정 저장에 실패했습니다.");
        return false;
      }
      await queryClient.invalidateQueries({ queryKey: ["model-router", "preview"] });
      return true;
    },
    [settings, toast, queryClient],
  );

  const handleRefreshUsage = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await fetchPreview({ refresh: true });
      queryClient.setQueryData(["model-router", "preview"], fresh);
      toast.show("실시간 사용량을 새로고침했습니다.", { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "사용량 새로고침 실패");
    } finally {
      setRefreshing(false);
    }
  }, [fetchPreview, queryClient, toast]);

  const effectiveEntries = useMemo((): ProfileRule[] => {
    if (!previewQuery.data) return settings.status === "ready" ? settings.values.entries : [];
    return previewQuery.data.effectiveRows.map((r) => r.rule);
  }, [previewQuery.data, settings]);

  const updateEntries = useCallback(
    (updater: (current: ProfileRule[]) => ProfileRule[]) => {
      if (settings.status !== "ready") return;
      const nextEntries = updater(effectiveEntries);
      void handleSave({ ...settings.values, entries: nextEntries });
    },
    [settings, effectiveEntries, handleSave],
  );

  // Order shown until the saved order comes back in a fresh preview (no snap-back after a drop).
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  useEffect(() => setPendingOrder(null), [previewQuery.data]);

  const orderedRows = useMemo((): EffectiveProfileRow[] => {
    const rows = previewQuery.data?.effectiveRows ?? [];
    if (!pendingOrder) return rows;
    const rank = new Map(pendingOrder.map((id, i) => [id, i] as const));
    return [...rows].sort(
      (a, b) => (rank.get(a.profile.id) ?? rows.length) - (rank.get(b.profile.id) ?? rows.length),
    );
  }, [previewQuery.data, pendingOrder]);

  const commitOrder = useCallback(
    async (orderedIds: string[]) => {
      if (settings.status !== "ready") return;
      setPendingOrder(orderedIds);
      const rank = new Map(orderedIds.map((id, i) => [id, i] as const));
      const nextEntries = [...effectiveEntries].sort(
        (a, b) =>
          (rank.get(a.profileId) ?? orderedIds.length) - (rank.get(b.profileId) ?? orderedIds.length),
      );
      const ok = await handleSave({ ...settings.values, entries: nextEntries });
      if (!ok) setPendingOrder(null);
    },
    [settings, effectiveEntries, handleSave],
  );

  const rowHeights = useRef(new Map<string, number>());
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const orderedRowsRef = useRef(orderedRows);
  orderedRowsRef.current = orderedRows;

  const heightsInOrder = useCallback(
    (rows: readonly EffectiveProfileRow[]) => rows.map((r) => rowHeights.current.get(r.profile.id) ?? 0),
    [],
  );

  const handleDragStart = useCallback((profileId: string) => {
    const from = orderedRowsRef.current.findIndex((r) => r.profile.id === profileId);
    if (from < 0) return;
    dragRef.current = { profileId, from, dy: 0 };
    setDrag(dragRef.current);
  }, []);

  const handleDragMove = useCallback((dy: number) => {
    if (!dragRef.current) return;
    dragRef.current = { ...dragRef.current, dy };
    setDrag(dragRef.current);
  }, []);

  const handleDragEnd = useCallback(
    (commit: boolean) => {
      const current = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!commit || !current) return;
      const rows = orderedRowsRef.current;
      const target = dropIndex(heightsInOrder(rows), current.from, current.dy);
      if (target === current.from) return;
      const ids = rows.map((r) => r.profile.id);
      const [moved] = ids.splice(current.from, 1);
      ids.splice(target, 0, moved);
      void commitOrder(ids);
    },
    [heightsInOrder, commitOrder],
  );

  const toggleEntryEnabled = useCallback(
    (profileId: string) => {
      updateEntries((current) =>
        current.map((item) =>
          item.profileId === profileId ? { ...item, enabled: !item.enabled } : item,
        ),
      );
    },
    [updateEntries],
  );

  const toggleEntryRole = useCallback(
    (profileId: string, role: ProfileRole) => {
      updateEntries((current) =>
        current.map((item) => {
          if (item.profileId !== profileId) return item;
          const has = item.roles.includes(role);
          const nextRoles = has
            ? item.roles.filter((r) => r !== role)
            : [...item.roles, role];
          return {
            ...item,
            roles: nextRoles.length > 0 ? nextRoles : [role],
          };
        }),
      );
    },
    [updateEntries],
  );

  const toggleBlockedProvider = useCallback(
    (providerId: string, blocked: boolean) => {
      if (settings.status !== "ready") return;
      const lower = providerId.toLowerCase();
      const set = new Set(settings.values.blockedProviders.map((p) => p.toLowerCase()));
      if (blocked) set.add(lower);
      else set.delete(lower);
      void handleSave({
        ...settings.values,
        blockedProviders: Array.from(set).sort(),
      });
    },
    [settings, handleSave],
  );

  const setGlobalFloor = useCallback(
    (kind: QuotaWindowKind, value: number) => {
      if (settings.status !== "ready") return;
      void handleSave({
        ...settings.values,
        quotaThresholds: { ...settings.values.quotaThresholds, [kind]: value },
      });
    },
    [settings, handleSave],
  );

  /** `value === undefined` clears the override so the pool inherits the global floor again. */
  const setPoolFloor = useCallback(
    (poolKey: string, kind: QuotaWindowKind, value: number | undefined) => {
      if (settings.status !== "ready") return;
      const nextMap: Record<string, PoolThresholdOverride> = {
        ...settings.values.quotaThresholdsByPool,
      };
      const entry: PoolThresholdOverride = { ...nextMap[poolKey] };
      if (value === undefined) delete entry[kind];
      else entry[kind] = value;
      if (entry.fiveHour === undefined && entry.weekly === undefined) delete nextMap[poolKey];
      else nextMap[poolKey] = entry;
      void handleSave({ ...settings.values, quotaThresholdsByPool: nextMap });
    },
    [settings, handleSave],
  );

  if (settings.status === "loading" || (previewQuery.isLoading && !previewQuery.data)) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <Loading />
      </View>
    );
  }

  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <View
        style={{
          flex: 1,
          padding: layout.compact ? 16 : 24,
          backgroundColor: theme.colors.surface0,
          gap: 12,
        }}
      >
        <Text style={{ color: theme.colors.statusDanger, fontSize: 15, fontWeight: "600" }}>
          설정을 불러오지 못했습니다: {settings.error}
        </Text>
        <SettingsAction
          label="설정 초기화"
          hint="기본 라우팅 정책으로 되돌립니다."
          actionLabel="초기화"
          onPress={() => void settings.reset()}
        />
      </View>
    );
  }

  const values = settings.values;
  const preview = previewQuery.data;
  const blockedSet = new Set(values.blockedProviders.map((p) => p.toLowerCase()));


  const toneColor = (tone: Tone) => {
    switch (tone) {
      case "ok":
        return theme.colors.statusSuccess;
      case "warn":
        return theme.colors.statusWarning;
      case "danger":
        return theme.colors.statusDanger;
      default:
        return theme.colors.foregroundMuted;
    }
  };

  const fontSm = 12;
  const fontBase = 14;
  const muted = { color: theme.colors.foregroundMuted, fontSize: fontSm } as const;
  const cardPad = { paddingHorizontal: 14, paddingVertical: 12 } as const;
  const divider = { borderBottomWidth: 1, borderBottomColor: theme.colors.border } as const;

  const knownProviders = preview?.knownProviders ?? FALLBACK_PROVIDERS;
  const disabledInConfig = new Set(preview?.disabledProviders ?? []);
  // Active pools first; blocked / disabled pools sink to the bottom, dimmed.
  const pools = listQuotaPools(knownProviders, values.quotaThresholdsByPool)
    .map((pool) => {
      const prov = pool.provider.toLowerCase();
      const inactive = blockedSet.has(prov)
        ? "차단됨"
        : disabledInConfig.has(prov)
          ? "Paseo 비활성"
          : null;
      return { pool, inactive };
    })
    .sort((a, b) => Number(a.inactive !== null) - Number(b.inactive !== null));

  const fetchedAt = preview ? new Date(preview.fetchedAt) : null;
  const fetchedAtText = fetchedAt
    ? `${String(fetchedAt.getHours()).padStart(2, "0")}:${String(fetchedAt.getMinutes()).padStart(2, "0")} 기준`
    : null;

  const decisionRows: readonly { key: ProfileRole; label: string }[] = ROLE_META.map(({ role, label }) => ({ key: role, label }));

  return (
    <ScrollView
      scrollEnabled={drag === null}
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{
        padding: layout.compact ? 14 : 24,
        gap: 20,
        paddingBottom: 40,
      }}
    >
      {/* 1. What pick_model returns right now */}
      <SettingsSection
        title="지금 선택되는 모델"
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="사용량 새로고침"
            disabled={refreshing}
            onPress={() => void handleRefreshUsage()}
            hitSlop={6}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, opacity: refreshing ? 0.6 : 1 }}
          >
            {fetchedAtText ? <Text style={muted}>{fetchedAtText}</Text> : null}
            <Text style={{ color: theme.colors.accent, fontSize: fontSm, fontWeight: "600" }}>
              {refreshing ? "조회 중…" : "↻ 새로고침"}
            </Text>
          </Pressable>
        }
      >
        <SettingsCard>
          {decisionRows.map(({ key, label }) => {
            const decision = preview?.decisions[key];
            const emergency = decision?.picks[0]?.emergencyFallback ?? false;
            const none = decision ? decision.picks.length === 0 : false;
            return (
              <SettingsRow key={key} label={label} hint={decision ? decisionHint(decision) : undefined}>
                <Text
                  numberOfLines={2}
                  style={{
                    color: none || emergency ? theme.colors.statusDanger : theme.colors.foreground,
                    fontSize: fontSm + 1,
                    fontWeight: "600",
                    textAlign: "right",
                    flexShrink: 1,
                  }}
                >
                  {decision ? formatDecisionLine(decision) : "불러오는 중…"}
                </Text>
              </SettingsRow>
            );
          })}
        </SettingsCard>
      </SettingsSection>

      {/* 2. Priority chain */}
      <SettingsSection title="우선순위">
        <SettingsCard>
          <View style={[cardPad, divider]}>
            <Text style={muted}>
              위에서부터 하한을 통과한 첫 모델이 선택됩니다. ≡ 를 끌어 순서를 바꾸고, 역할 칩으로 쓰임새를 지정하세요. 오케스트레이터는 나와 대화하는 자리이며, 그 칩만 켠 모델은 다른 에이전트에게 배정되지 않습니다.
            </Text>
          </View>
          {preview && preview.effectiveRows.length === 0 ? (
            <SettingsRow
              label="등록된 Agent Profile 없음"
              hint="Paseo Settings → Profiles에서 프로파일을 먼저 추가하세요."
            />
          ) : null}
          {orderedRows.map((row, index) => {
            const isDragged = drag?.profileId === row.profile.id;
            const dragTarget = drag ? dropIndex(heightsInOrder(orderedRows), drag.from, drag.dy) : -1;
            const offsetY = drag
              ? isDragged
                ? drag.dy
                : shiftFor(index, drag.from, dragTarget, rowHeights.current.get(drag.profileId) ?? 0)
              : 0;
            const routable = row.rule.enabled && !row.providerBlocked && !row.providerDisabledInConfig;
            const blockedText = rowBlockedText(row);
            return (
              <View
                key={row.profile.id}
                onLayout={(e) => rowHeights.current.set(row.profile.id, e.nativeEvent.layout.height)}
                style={{
                  ...cardPad,
                  borderBottomWidth: index < orderedRows.length - 1 ? 1 : 0,
                  borderBottomColor: theme.colors.border,
                  gap: 8,
                  transform: [{ translateY: offsetY }],
                  zIndex: isDragged ? 10 : 0,
                  backgroundColor: isDragged ? theme.colors.surface2 : undefined,
                  borderRadius: isDragged ? 8 : 0,
                  shadowColor: "#000",
                  shadowOpacity: isDragged ? 0.25 : 0,
                  shadowRadius: isDragged ? 8 : 0,
                  shadowOffset: { width: 0, height: 2 },
                  elevation: isDragged ? 6 : 0,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <DraggableRow
                    profileId={row.profile.id}
                    disabled={settings.saving || orderedRows.length < 2}
                    onDragStart={handleDragStart}
                    onDragMove={handleDragMove}
                    onDragEnd={handleDragEnd}
                    renderHandle={(handlers) => (
                      <View
                        {...handlers}
                        accessibilityLabel={`${row.profile.name} 순서 드래그`}
                        hitSlop={8}
                        style={[
                          { paddingHorizontal: 4, paddingVertical: 6 },
                          Platform.OS === "web"
                            ? ({ cursor: isDragged ? "grabbing" : "grab", userSelect: "none" } as object)
                            : null,
                        ]}
                      >
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>≡</Text>
                      </View>
                    )}
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: 2, opacity: routable ? 1 : 0.55 }}>
                    <Text
                      numberOfLines={1}
                      style={{ color: theme.colors.foreground, fontSize: fontBase, fontWeight: "600" }}
                    >
                      {index + 1}. {row.profile.name}
                    </Text>
                    <Text numberOfLines={1} style={muted}>
                      {row.profile.provider}
                      {row.profile.model ? `/${row.profile.model}` : ""}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: row.rule.enabled }}
                    accessibilityLabel={`${row.profile.name} 라우팅 ${row.rule.enabled ? "끄기" : "켜기"}`}
                    disabled={settings.saving}
                    onPress={() => toggleEntryEnabled(row.profile.id)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 999,
                      backgroundColor: row.rule.enabled ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: row.rule.enabled ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: row.rule.enabled ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                        fontSize: fontSm,
                        fontWeight: "600",
                      }}
                    >
                      {row.rule.enabled ? "ON" : "OFF"}
                    </Text>
                  </Pressable>
                </View>

                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 6,
                    opacity: routable ? 1 : 0.55,
                  }}
                >
                  {ROLE_META.map(({ role, label }) => {
                    const active = row.rule.roles.includes(role);
                    return (
                      <Pressable
                        key={role}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: active }}
                        accessibilityLabel={`${row.profile.name} 역할 ${label}`}
                        disabled={settings.saving}
                        onPress={() => toggleEntryRole(row.profile.id, role)}
                        style={{
                          paddingHorizontal: 9,
                          paddingVertical: 3,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? theme.colors.accent : theme.colors.border,
                          backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
                        }}
                      >
                        <Text
                          style={{
                            color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                            fontSize: fontSm - 1,
                            fontWeight: active ? "600" : "400",
                          }}
                        >
                          {active ? `✓ ${label}` : label}
                        </Text>
                      </Pressable>
                    );
                  })}
                  <View style={{ flex: 1 }} />
                  {blockedText ? (
                    <Text style={{ ...muted, color: row.providerBlocked ? theme.colors.statusDanger : theme.colors.foregroundMuted }}>
                      {blockedText}
                    </Text>
                  ) : (
                    QUOTA_WINDOW_KINDS.map((kind) => {
                      const remaining = row.remaining[kind];
                      if (remaining === null) return null;
                      const floor = row.thresholds[kind];
                      return (
                        <Text
                          key={kind}
                          accessibilityLabel={`${KIND_LABEL[kind]} 잔여 ${remaining}%, 하한 ${floor}%`}
                          style={{ color: toneColor(kindTone(remaining, floor)), fontSize: fontSm, fontWeight: "600" }}
                        >
                          {KIND_SHORT[kind]} {remaining}%
                        </Text>
                      );
                    })
                  )}
                </View>
              </View>
            );
          })}
        </SettingsCard>
      </SettingsSection>

      {/* 3. Quota floors: 5h and weekly split, global default + per-pool override */}
      <SettingsSection title="할당량 하한">
        <SettingsCard>
          <View style={[cardPad, divider]}>
            <Text style={muted}>
              잔여량이 하한 이하가 되면 그 모델을 건너뜁니다. 5시간 창은 몇 시간 뒤 회복되니 낮게, 주간 창은 며칠을 막으니 여유 있게 잡는 것을 권장합니다. 모든 후보가 하한 이하이면 잔여가 가장 많은 모델을 비상 반환합니다.
            </Text>
          </View>

          <View style={[cardPad, divider, { gap: 6 }]}>
            <Text style={{ color: theme.colors.foreground, fontSize: fontBase, fontWeight: "600" }}>
              기본값
            </Text>
            <Text style={muted}>따로 지정하지 않은 모든 풀에 적용됩니다.</Text>
            {QUOTA_WINDOW_KINDS.map((kind) => (
              <FloorStepper
                key={kind}
                theme={theme}
                label={KIND_LABEL[kind]}
                floor={values.quotaThresholds[kind]}
                disabled={settings.saving}
                onChange={(next) => setGlobalFloor(kind, next)}
              />
            ))}
          </View>

          {pools.map(({ pool, inactive }, i) => {
            const override = values.quotaThresholdsByPool[pool.key] ?? {};
            const remaining = preview?.poolRemaining?.[pool.key];
            return (
              <View
                key={pool.key}
                style={[
                  cardPad,
                  i < pools.length - 1 ? divider : null,
                  { gap: 6, opacity: inactive ? 0.55 : 1 },
                ]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text
                    numberOfLines={1}
                    style={{ flex: 1, color: theme.colors.foreground, fontSize: fontBase, fontWeight: "600" }}
                  >
                    {pool.label}
                  </Text>
                  {inactive ? <Text style={muted}>{inactive}</Text> : null}
                </View>
                {QUOTA_WINDOW_KINDS.map((kind) => {
                  const own = override[kind];
                  const floor = own ?? values.quotaThresholds[kind];
                  const rem = remaining?.[kind] ?? null;
                  return (
                    <FloorStepper
                      key={kind}
                      theme={theme}
                      label={KIND_LABEL[kind]}
                      floor={floor}
                      inherited={own === undefined}
                      remaining={rem}
                      remainingColor={toneColor(kindTone(rem, floor))}
                      disabled={settings.saving}
                      onChange={(next) => setPoolFloor(pool.key, kind, next)}
                      onReset={() => setPoolFloor(pool.key, kind, undefined)}
                    />
                  );
                })}
              </View>
            );
          })}
          <SettingsSelect
            label="세션 중 하한에 닿으면"
            hint="Paseo는 실행 중인 에이전트의 프로바이더를 바꿀 수 없어, 턴이 끝난 뒤 다른 할당량 풀의 모델로 새 탭을 열고 작업을 넘깁니다. 서브에이전트·백그라운드·연속 세션 워커는 제외됩니다."
            value={values.midSessionSwitch}
            options={MID_SESSION_OPTIONS}
            disabled={settings.saving}
            onValueChange={(midSessionSwitch) => void handleSave({ ...values, midSessionSwitch })}
          />
        </SettingsCard>
      </SettingsSection>

      {/* 4. Providers */}
      <SettingsSection title="프로바이더">
        <SettingsCard>
          <SettingsSwitch
            label="선택창에 프로필 모델만 표시"
            hint="프로필이 바뀌면 목록도 따라갑니다. 프로바이더 설정에는 모든 모델이 나오고, 프로필 편집 화면에서는 「모든 모델」 줄이나 검색으로 찾습니다. 휴대폰 앱에서는 나머지 모델이 「모든 모델」 줄로 접힙니다."
            value={values.profileModelsOnly}
            disabled={settings.saving}
            onValueChange={(profileModelsOnly) => void handleSave({ ...values, profileModelsOnly })}
          />
          {knownProviders.map((provId) => {
            const isBlocked = blockedSet.has(provId.toLowerCase());
            const off = disabledInConfig.has(provId.toLowerCase());
            return (
              <SettingsSwitch
                key={provId}
                label={`${provId} 차단`}
                hint={
                  isBlocked
                    ? "라우팅에서 제외되고 이 프로바이더로의 에이전트 생성도 막힙니다."
                    : off
                      ? "Paseo config.json에서 비활성화됨"
                      : undefined
                }
                value={isBlocked}
                disabled={settings.saving}
                onValueChange={(next) => toggleBlockedProvider(provId, next)}
              />
            );
          })}
          <SettingsSelect
            label="사용량을 알 수 없을 때"
            hint="usage API가 없는 프로바이더(API 종량제, OpenCode 등)를 후보로 둘지 정합니다."
            value={values.unknownUsagePolicy}
            options={UNKNOWN_USAGE_OPTIONS}
            disabled={settings.saving}
            onValueChange={(unknownUsagePolicy) => void handleSave({ ...values, unknownUsagePolicy })}
          />
        </SettingsCard>
      </SettingsSection>

      {/* 5. Advanced */}
      <SettingsSection title="고급">
        <SettingsCard>
          <SettingsSelect
            label="에이전트 생성 가드"
            hint="차단 프로바이더는 항상 막습니다. 자동 폴백을 고르면 하한 이하 모델로 생성할 때 다음 순위로 바꿔 줍니다."
            value={values.createGuardMode}
            options={GUARD_MODE_OPTIONS}
            disabled={settings.saving}
            onValueChange={(createGuardMode) => void handleSave({ ...values, createGuardMode })}
          />
          <SettingsSwitch
            label="경량 역할에서 AGY Opus → Sonnet"
            hint="light 요청에서 Antigravity Claude Opus가 뽑히면 claude-sonnet-5-5로 낮춰 반환합니다."
            value={values.lightDowngradeAgyClaudeToSonnet}
            disabled={settings.saving}
            onValueChange={(lightDowngradeAgyClaudeToSonnet) =>
              void handleSave({ ...values, lightDowngradeAgyClaudeToSonnet })
            }
          />
          <SettingsSwitch
            label="pick_model 툴 주입"
            hint="모든 에이전트에 결정론적 모델 조회 툴을 제공합니다."
            value={values.injectAgentTool}
            disabled={settings.saving}
            onValueChange={(injectAgentTool) => void handleSave({ ...values, injectAgentTool })}
          />
          <SettingsSwitch
            label="pick_model 안내 프롬프트 주입"
            hint="에이전트가 모델을 임의로 고르지 않도록 한 줄 지침을 붙입니다."
            value={values.injectSystemPromptHint}
            disabled={settings.saving}
            onValueChange={(injectSystemPromptHint) =>
              void handleSave({ ...values, injectSystemPromptHint })
            }
          />
          <SettingsAction
            label="기본값으로 되돌리기"
            hint="우선순위·하한·차단 목록을 포함한 모든 설정을 초기화합니다."
            actionLabel="초기화"
            disabled={settings.saving}
            onPress={() => {
              void settings.reset().then(async (ok) => {
                if (ok) {
                  await queryClient.invalidateQueries({ queryKey: ["model-router", "preview"] });
                  toast.show("Model Router 설정을 초기화했습니다.", { variant: "info" });
                }
              });
            }}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}

const FALLBACK_PROVIDERS = ["antigravity", "claude", "codex", "opencode"];
