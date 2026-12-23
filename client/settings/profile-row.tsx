import type { PluginTheme } from "@getpaseo/plugin";
import { Platform, Pressable, Text, View } from "react-native";
import { isUsable } from "../../shared/verdict.ts";
import type { ProfileRole } from "../../shared/policy.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import { QUOTA_WINDOW_KINDS, type QuotaWindowKind } from "../../shared/usage.ts";
import { KIND_LABEL, ROLE_LABEL, ROLES, VERDICT_TEXT } from "../labels.ts";
import { DraggableRow } from "./drag-reorder.tsx";
import { CARD_PADDING, FONT_BASE, FONT_SMALL, mutedText, remainingColor } from "./form-style.ts";
import type { PriorityOrder } from "./use-priority-order.ts";

const KIND_SHORT: Record<QuotaWindowKind, string> = { fiveHour: "5h", weekly: "주" };

/** The last role cannot be taken away. */
function toggleRole(roles: readonly ProfileRole[], role: ProfileRole): ProfileRole[] {
  const next = roles.includes(role) ? roles.filter((r) => r !== role) : [...roles, role];
  return next.length > 0 ? next : [role];
}

export function ProfileRow({ row, index, order, locked, theme }: {
  row: EffectiveProfileRow;
  index: number;
  order: PriorityOrder;
  /** A save is under way, or the rows are still those of the policy before. */
  locked: boolean;
  theme: PluginTheme;
}) {
  const { dragged, y } = order.offsetOf(index);
  const routable = isUsable(row);
  // A profile switched off still shows its quota: that is what the user weighs before switching it on.
  const hasQuota = QUOTA_WINDOW_KINDS.some((kind) => row.remaining[kind] !== null);
  const blockedText = VERDICT_TEXT[row.verdict === "off" ? (hasQuota ? "ok" : "usage-unknown") : row.verdict];
  return (
    <View
      onLayout={(e) => order.measure(row.profile.id, e.nativeEvent.layout.height)}
      style={{
        ...CARD_PADDING,
        borderBottomWidth: index < order.rows.length - 1 ? 1 : 0,
        borderBottomColor: theme.colors.border,
        gap: 8,
        transform: [{ translateY: y }],
        zIndex: dragged ? 10 : 0,
        backgroundColor: dragged ? theme.colors.surface2 : undefined,
        borderRadius: dragged ? 8 : 0,
        shadowColor: "#000",
        shadowOpacity: dragged ? 0.25 : 0,
        shadowRadius: dragged ? 8 : 0,
        shadowOffset: { width: 0, height: 2 },
        elevation: dragged ? 6 : 0,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <DraggableRow
          profileId={row.profile.id}
          disabled={locked || order.rows.length < 2}
          onDragStart={order.startDrag}
          onDragMove={order.moveDrag}
          onDragEnd={order.endDrag}
          renderHandle={(handlers) => (
            <View
              {...handlers}
              accessibilityLabel={`${row.profile.name} 순서 드래그`}
              hitSlop={8}
              style={[
                { paddingHorizontal: 4, paddingVertical: 6 },
                Platform.OS === "web"
                  ? ({ cursor: dragged ? "grabbing" : "grab", userSelect: "none" } as object)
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
            style={{ color: theme.colors.foreground, fontSize: FONT_BASE, fontWeight: "600" }}
          >
            {index + 1}. {row.profile.name}
          </Text>
          <Text numberOfLines={1} style={mutedText(theme)}>
            {row.profile.provider}
            {row.profile.model ? `/${row.profile.model}` : ""}
          </Text>
        </View>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: row.rule.enabled }}
          accessibilityLabel={`${row.profile.name} 라우팅 ${row.rule.enabled ? "끄기" : "켜기"}`}
          disabled={locked}
          onPress={() => order.setRule(row.profile.id, (rule) => ({ ...rule, enabled: !rule.enabled }))}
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
              fontSize: FONT_SMALL,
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
        {ROLES.map((role) => {
          const label = ROLE_LABEL[role];
          const active = row.rule.roles.includes(role);
          return (
            <Pressable
              key={role}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: active }}
              accessibilityLabel={`${row.profile.name} 역할 ${label}`}
              disabled={locked}
              onPress={() => order.setRule(row.profile.id, (rule) => ({ ...rule, roles: toggleRole(rule.roles, role) }))}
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
                  fontSize: FONT_SMALL - 1,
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
          <Text style={{ ...mutedText(theme), color: row.verdict === "provider-blocked" ? theme.colors.statusDanger : theme.colors.foregroundMuted }}>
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
                style={{ color: remainingColor(theme, remaining, floor), fontSize: FONT_SMALL, fontWeight: "600" }}
              >
                {KIND_SHORT[kind]} {remaining}%
              </Text>
            );
          })
        )}
      </View>
    </View>
  );
}
