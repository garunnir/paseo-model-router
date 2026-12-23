import { useEffect, useRef, useState } from "react";
import type { Category, ProfileRule } from "../../shared/policy.ts";
import type { EffectiveProfileRow } from "../../shared/route.ts";
import { type DragState, dropIndex, shiftFor } from "./drag-reorder.tsx";
import type { PolicyForm } from "./policy-form.ts";
import { withUnseen } from "./saved-rules.ts";

/** The profile rows of a category in their order, and the drag that changes it. */
export function usePriorityOrder(category: Category, { values, preview, previewIsCurrent, save }: PolicyForm, onDragging: (dragging: boolean) => void) {
  // Order shown until the saved one comes back in a fresh preview (no snap-back after a drop).
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  useEffect(() => setPendingOrder(null), [preview]);
  const rank = (id: string) => {
    const index = pendingOrder?.indexOf(id) ?? -1;
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  const saved = preview?.rows[category] ?? [];
  const rows = pendingOrder ? [...saved].sort((a, b) => rank(a.profile.id) - rank(b.profile.id)) : saved;

  // What is edited is the rule of every profile as the server made it of the saved policy, the defaults filled in.
  // A preview of the policy before has that policy's rules: saving from it would bring them back.
  const rules = saved.map((row) => row.rule);
  const saveRules = async (next: ProfileRule[]) =>
    previewIsCurrent && (await save({ entries: { ...values.entries, [category]: withUnseen(values.entries[category], next) } }));
  const setRule = (profileId: string, change: (rule: ProfileRule) => ProfileRule) =>
    void saveRules(rules.map((rule) => (rule.profileId === profileId ? change(rule) : rule)));

  const commitOrder = async (ids: string[]) => {
    setPendingOrder(ids);
    const byId = new Map(rules.map((rule) => [rule.profileId, rule]));
    const moved = ids.flatMap((id) => byId.get(id) ?? []);
    const ok = await saveRules([...moved, ...rules.filter((rule) => !ids.includes(rule.profileId))]);
    if (!ok) setPendingOrder(null);
  };

  const heights = useRef(new Map<string, number>());
  const heightsOf = (list: readonly EffectiveProfileRow[]) => list.map((row) => heights.current.get(row.profile.id) ?? 0);
  const [drag, setDrag] = useState<DragState | null>(null);
  // Moves arrive faster than renders.
  const current = useRef<DragState | null>(null);
  const setCurrent = (next: DragState | null) => {
    current.current = next;
    setDrag(next);
  };

  return {
    rows,
    setRule,
    measure: (profileId: string, height: number) => void heights.current.set(profileId, height),
    startDrag: (profileId: string) => {
      const from = rows.findIndex((row) => row.profile.id === profileId);
      if (from < 0) return;
      setCurrent({ profileId, from, dy: 0 });
      onDragging(true);
    },
    moveDrag: (dy: number) => {
      if (current.current) setCurrent({ ...current.current, dy });
    },
    endDrag: (commit: boolean) => {
      const ended = current.current;
      setCurrent(null);
      onDragging(false);
      if (!commit || !ended) return;
      // The list changed under the drag: its distances mean nothing any more.
      if (rows[ended.from]?.profile.id !== ended.profileId) return;
      const target = dropIndex(heightsOf(rows), ended.from, ended.dy);
      if (target === ended.from) return;
      const ids = rows.map((row) => row.profile.id);
      ids.splice(target, 0, ...ids.splice(ended.from, 1));
      void commitOrder(ids);
    },
    /** How far row `index` is drawn from its place, and whether it is the one being dragged. */
    offsetOf: (index: number): { dragged: boolean; y: number } => {
      if (!drag) return { dragged: false, y: 0 };
      if (rows[index].profile.id === drag.profileId) return { dragged: true, y: drag.dy };
      const target = dropIndex(heightsOf(rows), drag.from, drag.dy);
      return { dragged: false, y: shiftFor(index, drag.from, target, heights.current.get(drag.profileId) ?? 0) };
    },
  };
}

export type PriorityOrder = ReturnType<typeof usePriorityOrder>;
