import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Loading, ScrollView, SettingsAction, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { previewRouteRpc, routerSettings } from "../../shared/contracts.ts";
import type { Category, RouterSettings } from "../../shared/policy.ts";
import { listQuotaPools } from "../../shared/quota-pools.ts";
import { refreshUsage as refreshPreviewUsage } from "../preview-rows.ts";
import { useProfileRows } from "../profile-queries.ts";
import { AdvancedSection } from "./advanced-section.tsx";
import { CategoryTabs } from "./category-tabs.tsx";
import { FloorsSection } from "./floors-section.tsx";
import { FONT_BASE, mutedText } from "./form-style.ts";
import type { PolicyForm } from "./policy-form.ts";
import { PreviewSection } from "./preview-section.tsx";
import { PrioritySection } from "./priority-section.tsx";
import { ProvidersSection } from "./providers-section.tsx";
import { withPatch } from "./saved-rules.ts";

export function ModelRouterSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(routerSettings);
  const preview = useProfileRows(10_000);
  const fetchPreview = useRpc(previewRouteRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [category, setCategory] = useState<Category>("dev");
  const page = { flex: 1, backgroundColor: theme.colors.surface0 } as const;

  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <View style={{ ...page, padding: layout.compact ? 16 : 24, gap: 12 }}>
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
  if (settings.status !== "ready" || preview.loading) {
    return (
      <View style={page}>
        <Loading />
      </View>
    );
  }

  const save = async (patch: Partial<RouterSettings>): Promise<boolean> => {
    // The preview follows by itself: it is asked again for the policy saved (useProfileRows).
    const ok = await settings.save(withPatch(settings.values, patch), settings.revision);
    if (!ok) toast.error(settings.saveError ?? "설정 저장에 실패했습니다.");
    return ok;
  };
  const reset = async () => {
    if (await settings.reset()) toast.show("Model Router 설정을 초기화했습니다.", { variant: "info" });
  };
  const refreshUsage = async () => {
    setRefreshing(true);
    try {
      await refreshPreviewUsage(queryClient, () => fetchPreview({ refresh: true }));
      toast.show("실시간 사용량을 새로고침했습니다.", { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "사용량 새로고침 실패");
    } finally {
      setRefreshing(false);
    }
  };

  const urgentPool = preview.shown?.urgent.activePoolKey ?? null;
  const urgentLabel = listQuotaPools(preview.shown?.knownProviders ?? []).find((pool) => pool.key === urgentPool)?.label ?? urgentPool;

  const form: PolicyForm = {
    theme,
    values: settings.values,
    saving: settings.saving,
    preview: preview.shown,
    previewIsCurrent: preview.current !== undefined,
    save,
  };
  return (
    <ScrollView
      scrollEnabled={!dragging}
      style={page}
      contentContainerStyle={{ padding: layout.compact ? 14 : 24, gap: 20, paddingBottom: 40 }}
    >
      {urgentPool ? (
        <View accessibilityRole="alert" style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 2, borderRadius: 10, borderWidth: 1, borderColor: theme.colors.statusDanger, backgroundColor: theme.colors.surface1 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: FONT_BASE, fontWeight: "700" }}>{`긴급 투입 중 · ${urgentLabel}`}</Text>
          <Text style={mutedText(theme)}>아래 우선순위보다 이 할당량 풀을 먼저 씁니다. 해제는 직원 명부에서 합니다.</Text>
        </View>
      ) : null}
      <CategoryTabs selected={category} onSelect={setCategory} theme={theme} />
      <PreviewSection {...form} category={category} failed={preview.failed} refreshing={refreshing} onRefresh={() => void refreshUsage()} />
      {/* A key per tab: an order waiting to be confirmed belongs to the tab it was dragged in. */}
      <PrioritySection key={category} {...form} category={category} onDragging={setDragging} />
      <Text style={mutedText(theme)}>아래 설정은 모든 탭에 함께 적용됩니다.</Text>
      <FloorsSection {...form} />
      <ProvidersSection {...form} />
      <AdvancedSection {...form} onReset={() => void reset()} />
    </ScrollView>
  );
}
