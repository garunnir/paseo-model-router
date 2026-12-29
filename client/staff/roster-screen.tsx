// The staff roster (직원 명부).

import { type PluginScreenProps, useAgents, useSettings } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { rosterSettings } from "../../shared/contracts.ts";
import { CATEGORIES } from "../../shared/policy.ts";
import type { PreviewSnapshot } from "../../shared/route.ts";
import { monthLabel, winnerOf } from "../../shared/staff/award.ts";
import { staffCard, staffKeys } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { staffState } from "../../shared/staff/staff-state.ts";
import { NOT_URGENT, type UrgentState } from "../../shared/urgent.ts";
import { rolesText } from "../labels.ts";
import { useMonthRecords, useProfileRows, useSpend } from "../profile-queries.ts";
import { canPickPicture } from "../web/portrait-file.ts";
import { StaffCardView } from "./roster-card.tsx";
import { TextButton } from "./buttons.tsx";
import { UrgentBar } from "./urgent-bar.tsx";
import { useRosterEdits } from "./use-roster-edits.ts";

/** The running month, and the one before it until the 8th closes it. */
const SHOWN_MONTHS = 2;

/** The one clock of the screen, for every countdown on it. */
function useMinute(): number {
  const [nowMs, setNowMs] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}

const rowsOf = (rows: PreviewSnapshot["rows"], key: string) =>
  Object.fromEntries(CATEGORIES.map((c) => [c, rows[c].filter((row) => staffKey(row.profile.model) === key)])) as PreviewSnapshot["rows"];

export function RosterScreen({ theme, layout, host, navigation }: PluginScreenProps) {
  const settings = useSettings(rosterSettings);
  const preview = useProfileRows();
  const record = useMonthRecords();
  const spend = useSpend();
  const working = useAgents({
    hosts: [host.id],
    where: (agent) => !agent.background && agent.status === "running" && staffKey(agent.model) !== null,
    orderBy: ["lastActivityAt", "desc"],
    groupBy: (agent) => staffKey(agent.model) ?? [],
  });

  const nowMs = useMinute();
  /** Off whenever the roster opens: the cards then only show. */
  const [editing, setEditing] = useState(false);
  // What a press was answered with holds until the preview that was shown then is replaced.
  const [pressed, setPressed] = useState<{ urgent: UrgentState; over: PreviewSnapshot | undefined } | null>(null);
  const urgent = (pressed?.over === preview.shown ? pressed?.urgent : null) ?? preview.shown?.urgent ?? NOT_URGENT;

  const update = useRosterEdits(settings, preview.shown?.effectiveRows.map((row) => row.profile.model));

  const page = { flex: 1, backgroundColor: theme.colors.surface0 } as const;
  if (settings.status === "loading" || preview.loading) {
    return (
      <View style={page}>
        <Loading />
      </View>
    );
  }
  if (settings.status !== "ready") {
    return (
      <View style={[page, { padding: 24 }]}>
        <Text style={{ color: theme.colors.statusDanger }}>직원 명부를 불러오지 못했습니다: {settings.error}</Text>
      </View>
    );
  }

  const roster = settings.values;
  const rows = preview.shown?.effectiveRows ?? [];
  const cards = staffKeys(roster, rows.map((row) => row.profile.model)).map((key) => staffCard(roster, key));

  const months = record.data?.months ?? [];
  const awards = months
    .map((month) => ({ month: month.month, winner: winnerOf(month) }))
    .filter((award) => award.winner !== null)
    .map((award) => ({ month: award.month, key: award.winner!.key, name: staffCard(roster, award.winner!.key).name }))
    .reverse();
  // The badge is for the last closed month only: a month nobody won leaves everyone without one.
  const lastClosed = months.findLast((month) => month.final)?.month;
  const unreadable = record.data?.unreadable ?? [];
  const maybeNewer = unreadable.some((name) => !lastClosed || name.slice(0, 7) > lastClosed);
  const latestAward = maybeNewer ? undefined : awards.find((award) => award.month === lastClosed);
  const withGaps = months.filter((month) => month.gaps.length > 0);

  return (
    <ScrollView style={page} contentContainerStyle={{ padding: layout.compact ? 14 : 24, gap: 16 }}>
      {preview.shown ? (
        <UrgentBar
          preview={preview.shown}
          urgent={urgent}
          onAnswer={(answer) => setPressed({ urgent: answer, over: preview.shown })}
          nowMs={nowMs}
          theme={theme}
          compact={layout.compact}
        />
      ) : null}
      {preview.failed ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>할당량을 불러오지 못했습니다.</Text>
      ) : null}
      {spend.isError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>종량제 사용 금액을 불러오지 못했습니다.</Text>
      ) : null}
      {record.isError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>이달의 직원 기록을 불러오지 못했습니다.</Text>
      ) : null}
      {unreadable.length > 0 ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{`읽지 못한 월 기록: ${unreadable.join(", ")}`}</Text>
      ) : null}
      {withGaps.map((month) => (
        <Text key={month.month} style={{ color: theme.colors.statusDanger, fontSize: 13 }}>
          {`${monthLabel(month.month)} 기록 누락 ${month.gaps.length}건, 확정 보류: ${month.gaps.slice(0, 3).join(" · ")}`}
        </Text>
      ))}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          {awards.length > 0 ? (
            <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>
              {`🏆 이달의 직원 — ${awards.map((award) => `${monthLabel(award.month)} ${award.name}`).join(" · ")}`}
            </Text>
          ) : null}
          {editing ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
              {canPickPicture
                ? "사진을 누르면 이미지를 올릴 수 있고, 별명과 특기는 눌러서 바로 고칩니다."
                : "별명과 특기는 눌러서 고칩니다. 사진은 데스크톱 앱에서 올릴 수 있습니다."}
            </Text>
          ) : null}
        </View>
        <TextButton label={editing ? "편집 완료" : "프로필 편집"} theme={theme} tone={editing ? "accent" : "quiet"} onPress={() => setEditing(!editing)} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
        {cards.map((card) => {
          const own = rows.filter((row) => staffKey(row.profile.model) === card.key);
          const work = working.find((group) => group.key === card.key)?.items ?? [];
          return (
            <StaffCardView
              key={card.key}
              card={card}
              state={staffState(own, work.length > 0, urgent, nowMs)}
              nowMs={nowMs}
              theme={theme}
              compact={layout.compact}
              editing={editing}
              months={months.slice(-SHOWN_MONTHS)}
              award={latestAward?.key === card.key ? latestAward.month : null}
              rows={own}
              spend={spend.data}
              roles={preview.shown ? rolesText(rowsOf(preview.shown.rows, card.key)) : ""}
              work={work}
              onUpdate={(patch) => update(card.key, patch)}
              onOpenAgent={navigation ? (agentId) => navigation.openAgent({ agentId }) : null}
            />
          );
        })}
      </View>
    </ScrollView>
  );
}
