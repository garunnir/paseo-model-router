// Puts whom `auto-stage.ts` says on the chat of a composer, by pressing the profile's row as a pick by hand does. On another
// provider Paseo then waits for the next message, with a banner to cancel it.

import { useToast } from "@getpaseo/plugin/client/ui";
import { type RefObject, useEffect, useRef } from "react";
import { atRest } from "../../shared/session-category.ts";
import { staffCard } from "../../shared/staff/staff-card.ts";
import { staffKey } from "../../shared/staff/staff-key.ts";
import { useProfileRows, useRoster } from "../profile-queries.ts";
import { applyProfile, composerState } from "../web/staff-button.ts";
import { createAutoStage, type OpenChat } from "./auto-stage.ts";
import { useComposerSession } from "./use-composer-session.ts";

/** Opening the model list takes the cursor away, and a Korean syllable being typed would be cut. */
const TYPING_PAUSE_MS = 500;
/** When the composer cannot be used now: hidden, a list open, the user typing elsewhere. */
const LOOK_AGAIN_MS = 5000;

/** For every composer of the window: a chat can be open in two, and each composer is mounted anew with its tab. */
const autoStage = createAutoStage();
/** Paseo has one model list, so one composer at a time. */
let staging = false;

/** `button` = the staff button; `enabled` = it stands in the toolbar. */
export function useAutoStage(button: RefObject<unknown>, enabled: boolean): void {
  const { composer, agentId, agent, session } = useComposerSession();
  const { current } = useProfileRows();
  const roster = useRoster();
  const toast = useToast();
  const { provider, model, mode } = composer.agent;
  const chat: OpenChat | null = agent && provider ? { agentId, provider, model, mode, session, atRest: atRest(agent) } : null;
  const profileId = enabled ? autoStage.next(current, chat) : null;

  // The timer acts on what holds when it fires, not on what held when it was set.
  const latest = useRef({ current, chat, composer, roster });
  latest.current = { current, chat, composer, roster };
  useEffect(() => autoStage.forgetUsable(current), [current]);
  useEffect(() => {
    if (!profileId) return;
    let timer: ReturnType<typeof setTimeout>;
    const stage = async () => {
      const now = latest.current;
      const taker = autoStage.next(now.current, now.chat);
      if (!taker || !now.chat) return;
      const state = composerState(button.current);
      if (state.kind === "staged") return autoStage.settle(now.chat);
      if (state.kind === "busy" || staging) {
        timer = setTimeout(() => void stage(), LOOK_AGAIN_MS);
        return;
      }
      autoStage.settle(now.chat);
      staging = true;
      try {
        await applyProfile(button.current, taker);
        const key = staffKey(now.current?.effectiveRows.find((row) => row.profile.id === taker)?.profile.model);
        toast.show(`지금 모델은 쓸 수 없어 ${key ? staffCard(latest.current.roster, key).name : "다른 직원"}에게 맡깁니다.`);
        // The employee is on by now: a cursor that cannot go back is no failure to report.
        if (state.focused) await now.composer.focus().catch(() => {});
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "직원을 바꾸지 못했습니다.");
      } finally {
        staging = false;
      }
    };
    timer = setTimeout(() => void stage(), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [profileId, agentId, provider, model, composer.prompt]);
}
