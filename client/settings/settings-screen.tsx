import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Loading, ScrollView, SettingsAction, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { previewRouteRpc, routerSettings } from "../../shared/contracts.ts";
import type { Category, RouterSettings } from "../../shared/policy.ts";
import { isPreviewOf } from "../preview-of.ts";
import { PREVIEW_KEY, useProfileRows } from "../profile-queries.ts";
import { AdvancedSection } from "./advanced-section.tsx";
import { CategoryTabs } from "./category-tabs.tsx";
import { FloorsSection } from "./floors-section.tsx";
import { mutedText } from "./form-style.ts";
import type { PolicyForm } from "./policy-form.ts";
import { PreviewSection } from "./preview-section.tsx";
import { PrioritySection } from "./priority-section.tsx";
import { ProvidersSection } from "./providers-section.tsx";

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
  if (settings.status !== "ready" || preview.isLoading) {
    return (
      <View style={page}>
        <Loading />
      </View>
    );
  }

  const save = async (patch: Partial<RouterSettings>): Promise<boolean> => {
    // The preview follows by itself: it is asked per saved policy (useProfileRows).
    const ok = await settings.save({ ...settings.values, ...patch }, settings.revision);
    if (!ok) toast.error(settings.saveError ?? "설정 저장에 실패했습니다.");
    return ok;
  };
  const reset = async () => {
    if (await settings.reset()) toast.show("Model Router 설정을 초기화했습니다.", { variant: "info" });
  };
  const refreshUsage = async () => {
    setRefreshing(true);
    try {
      // Its answer is not shown. The daemon keeps the usage it fetched, so the preview's own read, the only one that
      // fills it, gets that. A read under way was asked before the refresh: without cached data it would not be
      // replaced by the invalidation, so it is dropped first.
      await fetchPreview({ refresh: true });
      await queryClient.cancelQueries({ queryKey: PREVIEW_KEY });
      await queryClient.invalidateQueries({ queryKey: PREVIEW_KEY });
      toast.show("실시간 사용량을 새로고침했습니다.", { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "사용량 새로고침 실패");
    } finally {
      setRefreshing(false);
    }
  };

  const form: PolicyForm = {
    theme,
    values: settings.values,
    saving: settings.saving,
    preview: preview.data,
    previewIsCurrent: isPreviewOf(settings.revision, preview.data),
    save,
  };
  return (
    <ScrollView
      scrollEnabled={!dragging}
      style={page}
      contentContainerStyle={{ padding: layout.compact ? 14 : 24, gap: 20, paddingBottom: 40 }}
    >
      <CategoryTabs selected={category} onSelect={setCategory} theme={theme} />
      <PreviewSection {...form} category={category} failed={preview.isError} refreshing={refreshing} onRefresh={() => void refreshUsage()} />
      {/* A key per tab: an order waiting to be confirmed belongs to the tab it was dragged in. */}
      <PrioritySection key={category} {...form} category={category} onDragging={setDragging} />
      <Text style={mutedText(theme)}>아래 설정은 모든 탭에 함께 적용됩니다.</Text>
      <FloorsSection {...form} />
      <ProvidersSection {...form} />
      <AdvancedSection {...form} onReset={() => void reset()} />
    </ScrollView>
  );
}
