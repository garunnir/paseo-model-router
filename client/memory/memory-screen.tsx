// The standing memory (기억): what sessions are told of the user's wishes, and the candidates that wait for the user.

import { type PluginScreenProps, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { Loading, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { memoryChangedSubscription, memoryChangeRpc, memoryListRpc } from "../../shared/contracts.ts";
import { MEMORY_CATEGORIES, type UserChange } from "../../shared/memory.ts";
import { mutedText } from "../settings/form-style.ts";
import { Choice, TextButton } from "./buttons.tsx";
import { MemoryCard } from "./memory-card.tsx";
import { EVERY_PROJECT, MemoryForm, projectOptions } from "./memory-form.tsx";
import { MEMORY_CATEGORY_LABEL, type MemoryFilter, shownEntries } from "./memory-text.ts";

export const MEMORY_SCREEN = "memory";

const ANY = "any";
const LIST_KEY = ["model-router", "memory"];
const CATEGORY_FILTERS = [
  { key: ANY, label: "전체", value: null },
  ...MEMORY_CATEGORIES.map((value) => ({ key: value, label: MEMORY_CATEGORY_LABEL[value], value })),
];

function useMemory() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const fetchList = useRpc(memoryListRpc);
  const sendChange = useRpc(memoryChangeRpc);
  const reload = () => queryClient.invalidateQueries({ queryKey: LIST_KEY });
  useSubscription(memoryChangedSubscription, {}, () => void reload());
  const list = useQuery({ queryKey: LIST_KEY, queryFn: () => fetchList({}), retry: false });
  const saving = useMutation({ mutationFn: (change: UserChange) => sendChange({ change }), onSettled: reload });
  const change = async (asked: UserChange): Promise<boolean> => {
    try {
      const { status, reason } = await saving.mutateAsync(asked);
      if (status === "refused") toast.error(reason ?? "바꾸지 못했습니다.");
      return status === "done";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "바꾸지 못했습니다.");
      return false;
    }
  };
  return { list, busy: saving.isPending, change };
}

export function MemoryScreen({ theme, layout, navigation }: PluginScreenProps) {
  const { list, busy, change } = useMemory();
  const [filter, setFilter] = useState<MemoryFilter>({ category: null, project: null });
  const [adding, setAdding] = useState(false);

  const page = { flex: 1, backgroundColor: theme.colors.surface0 } as const;
  // Before the entries at hand: after a failure those may no longer be what the sessions get.
  if (list.isError) {
    return (
      <View style={{ ...page, padding: 24, gap: 12, alignItems: "flex-start" }}>
        <Text style={{ color: theme.colors.statusDanger }}>{`기억을 불러오지 못했습니다. ${list.error.message}`}</Text>
        <TextButton label="다시 읽기" theme={theme} disabled={list.isFetching} onPress={() => void list.refetch()} />
      </View>
    );
  }
  if (!list.data) {
    return (
      <View style={page}>
        <Loading />
      </View>
    );
  }

  const { entries, projects } = list.data;
  const shown = shownEntries(entries, filter);
  const projectFilters = [
    { key: ANY, label: "전체", value: null },
    ...projectOptions(projects).map(({ key, label, value }) => ({ key, label, value: { key: value } })),
  ];
  return (
    <ScrollView style={page} contentContainerStyle={{ padding: layout.compact ? 14 : 24, gap: 14, paddingBottom: 40 }}>
      <Text style={mutedText(theme)}>
        「앞으로는 …」 하고 말한 지시가 여기 모입니다. 대화는 다음에 열릴 때부터 자기 역할과 프로젝트에 맞는 것만 받고, 승인 대기 중인 후보는 받지 않습니다.
      </Text>
      <Choice label="역할" options={CATEGORY_FILTERS} selected={filter.category ?? ANY} theme={theme} onSelect={(category) => setFilter({ ...filter, category })} />
      <Choice
        label="프로젝트"
        options={projectFilters}
        selected={filter.project ? (filter.project.key ?? EVERY_PROJECT) : ANY}
        theme={theme}
        onSelect={(project) => setFilter({ ...filter, project })}
      />
      {adding ? (
        <MemoryForm
          initial={{ text: "", category: filter.category ?? "common", project: filter.project?.key ?? null }}
          projects={projects}
          theme={theme}
          busy={busy}
          onCancel={() => setAdding(false)}
          onSave={async (content) => {
            if (await change({ kind: "add", ...content })) setAdding(false);
          }}
        />
      ) : (
        <View style={{ flexDirection: "row" }}>
          <TextButton label="직접 추가" tone="accent" theme={theme} onPress={() => setAdding(true)} />
        </View>
      )}
      {shown.length === 0 ? (
        <Text style={mutedText(theme)}>{entries.length === 0 ? "아직 기억이 없습니다." : "이 조건에 맞는 기억이 없습니다."}</Text>
      ) : null}
      {shown.map((entry) => {
        const { agentId } = entry.source;
        return (
          <MemoryCard
            key={entry.id}
            entry={entry}
            replacing={entries.find(({ id }) => id === entry.replaces)?.text}
            projects={projects}
            theme={theme}
            busy={busy}
            onChange={change}
            onOpenChat={navigation && agentId ? () => navigation.openAgent({ agentId }) : null}
          />
        );
      })}
    </ScrollView>
  );
}
