import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { PreviewSnapshot, Takeover } from "../../shared/route.ts";
import { previewQuery, profileRows, savedAs } from "../preview-rows.ts";
import { createAutoStage, type OpenChat } from "./auto-stage.ts";

const same = (sameStaff: Record<string, string>, anyone: string | null) => ({ sameStaff, anyone });
const all = (taker: ReturnType<typeof same>) => ({ dev: taker, art: taker, writing: taker, orche: taker });
const NEON_OFF: Takeover = { provider: "antigravity", model: "gemini-4-neon", cause: "off", takers: { ...all(same({}, "carbon")), art: same({}, "opus") } };
const OPENCODE_OFF: Takeover = { provider: "opencode", cause: "provider-disabled", takers: all(same({ "gemini-neon-4": "neon" }, "opus")) };
const preview = (...takeovers: Takeover[]) => ({ takeovers }) as PreviewSnapshot;
const chat = (rest: Partial<OpenChat> = {}): OpenChat => ({
  agentId: "a", provider: "antigravity", model: "gemini-4-neon", mode: "full-access", session: { labels: {}, background: false, metadata: {} }, atRest: true, ...rest,
});

test("a chat on a model switched off gets who takes over in its category, by provider and model", () => {
  const { next } = createAutoStage();
  const off = preview(NEON_OFF, OPENCODE_OFF);
  assert.equal(next(off, chat()), "carbon");
  assert.equal(next(off, chat({ session: { metadata: { "model-router.category": "art" } } })), "opus");
  assert.equal(next(off, chat({ model: "gemini-4-carbon" })), null);
  // The same model on another provider is another profile.
  assert.equal(next(off, chat({ provider: "elsewhere" })), null);
  // The provider is off: any model of it, one whose profile was deleted too, and the same employee first.
  assert.equal(next(off, chat({ provider: "opencode", model: "google-ai-plan/gemini-4-neon" })), "neon");
  assert.equal(next(off, chat({ provider: "opencode", model: "vendor/deleted-1" })), "opus");
  assert.equal(next(off, chat({ provider: "opencode", model: null })), "opus");
  assert.equal(next(preview({ ...NEON_OFF, takers: all(same({}, null)) }), chat()), null);
});

test("it leaves a chat alone that is not the user's, only reads, is at work or is not known yet", () => {
  const { next } = createAutoStage();
  const off = preview(NEON_OFF);
  for (const labels of [{ "model-router.origin": "delegated" }, { "paseo.parent-agent-id": "p" }, { "sq.run": "1" }, { "model-router.readOnly": "true" }] as Record<string, string>[]) {
    assert.equal(next(off, chat({ session: { labels } })), null, JSON.stringify(labels));
  }
  assert.equal(next(off, chat({ session: { background: true } })), null);
  assert.equal(next(off, chat({ mode: "plan" })), null);
  assert.equal(next(off, chat({ mode: "read-only" })), null);
  assert.equal(next(off, chat({ atRest: false })), null);
  assert.equal(next(off, null), null);
});

test("once per chat and model: a cancel, a pick by hand or a composer mounted anew does not bring it back", () => {
  const { next, settle, forgetUsable } = createAutoStage();
  const off = preview(NEON_OFF);
  settle(chat());
  // Another answer of the same content, as after any save or re-read.
  forgetUsable(preview(NEON_OFF));
  assert.equal(next(preview(NEON_OFF), chat()), null);
  assert.equal(next(off, chat({ agentId: "b" })), "carbon");
  // The user went elsewhere and came back to it by hand.
  assert.equal(next(off, chat({ provider: "claude", model: "claude-opus-5-6" })), null);
  assert.equal(next(off, chat()), null);
});

test("a model that may work again starts afresh when it is switched off once more", () => {
  const { next, settle, forgetUsable } = createAutoStage();
  settle(chat());
  // Nothing to go by is no news.
  forgetUsable(undefined);
  assert.equal(next(preview(NEON_OFF), chat()), null);
  // Seen by whichever composer is open, not that of the chat alone.
  forgetUsable(preview());
  assert.equal(next(preview(NEON_OFF), chat()), "carbon");
});

test("only an answer that still holds is acted on: not the one shown from before a save, nor what is left after a failed read", async (t) => {
  const { next } = createAutoStage();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const answers: (() => PreviewSnapshot)[] = [];
  const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
  let release = () => {};
  const read = async () => {
    await new Promise<void>((resolve) => (release = resolve));
    return answers.shift()!();
  };
  savedAs(client, "a");
  const observer = new QueryObserver(client, previewQuery(client, read));
  const stop = observer.subscribe(() => {});
  t.after(() => (stop(), client.clear()));
  const arrives = async (answer: () => PreviewSnapshot) => {
    answers.push(answer);
    await settled();
    release();
    await settled();
  };
  const staged = (revision: string) => {
    const { shown, current } = profileRows(client, revision);
    return [next(shown, chat()), next(current, chat())];
  };
  await arrives(() => ({ ...preview(NEON_OFF), policyRevision: "a" }));
  assert.deepEqual(staged("a"), ["carbon", "carbon"]);
  // Switched on again: what is shown still says it is off.
  savedAs(client, "b");
  assert.deepEqual(staged("b"), ["carbon", null]);
  await arrives(() => {
    throw new Error("the daemon does not answer");
  });
  assert.deepEqual(staged("b"), ["carbon", null]);
});
