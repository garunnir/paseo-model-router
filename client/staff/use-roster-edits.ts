import type { useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import type { rosterSettings } from "../../shared/contracts.ts";
import { type StaffMember, StaffMemberSchema } from "../../shared/staff/roster.ts";
import { nameTaken, staffCard } from "../../shared/staff/staff-card.ts";

/**
 * Saves changes to one employee at a time; `models` are those of the agent profiles, for the names already taken.
 * Undefined = the profiles are not known: no telling which names are taken, so no name is changed.
 */
export function useRosterEdits(
  settings: ReturnType<typeof useSettings<typeof rosterSettings.schema>>,
  models: readonly (string | null)[] | undefined,
) {
  const toast = useToast();
  // Edits run one at a time against the newest document. A stale revision (second client, picture chosen
  // minutes after the press) is refused by the host, so reload and apply the same edit again.
  const latest = useRef(settings);
  latest.current = settings;
  const known = useRef(models);
  known.current = models;
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const applyEdit = async (key: string, patch: Partial<StaffMember>): Promise<boolean> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = latest.current;
      if (current.status === "ready") {
        const { staff } = current.values;
        const member = StaffMemberSchema.parse({ ...staff[key], ...patch });
        const after = { ...current.values, staff: { ...staff, [key]: member } };
        // Giving a nickname and taking one away both change what the employee goes by.
        if ("nickname" in patch) {
          const profileModels = known.current;
          if (!profileModels) {
            toast.error("직원 목록을 불러오지 못해 지금은 이름을 바꿀 수 없습니다.");
            return false;
          }
          if (nameTaken(after, profileModels, key)) {
            toast.error(`'${staffCard(after, key).name}'은(는) 다른 직원이 쓰는 이름입니다.`);
            return false;
          }
        }
        if (await current.save(after, current.revision)) return true;
      }
      await current.reload();
      // Let the reloaded document render into `latest`.
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    toast.error("저장하지 못했습니다. 다시 시도해 주세요.");
    return false;
  };

  return (key: string, patch: Partial<StaffMember>): Promise<boolean> => {
    const result = queue.current.then(() => applyEdit(key, patch));
    queue.current = result.catch(() => undefined);
    return result;
  };
}
