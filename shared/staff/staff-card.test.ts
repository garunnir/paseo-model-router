import assert from "node:assert/strict";
import { test } from "node:test";
import { nameTaken } from "./staff-card.ts";

const MODELS = ["claude-opus-5-6", "claude-sonnet-5-6"];
const OPUS = "claude-opus-5-6";
const SONNET = "claude-sonnet-5-6";
const member = (nickname: string) => ({ nickname, specialty: "", portrait: null, restingPortrait: null, busyPortrait: null, urgentPortrait: null, inactivePortrait: null });

test("an employee cannot go by the name or the nickname of another, given or left by taking a nickname away", () => {
  assert.equal(nameTaken({ staff: { [SONNET]: member("칸나") } }, MODELS, SONNET), false);
  // The model name of an employee without a nickname.
  assert.equal(nameTaken({ staff: { [SONNET]: member("opus 5.6") } }, MODELS, SONNET), true);
  assert.equal(nameTaken({ staff: { [SONNET]: member("칸나"), [OPUS]: member("칸나") } }, MODELS, OPUS), true);
  // Opus gave up its nickname while Sonnet goes by "Opus 5.6".
  assert.equal(nameTaken({ staff: { [SONNET]: member("Opus 5.6"), [OPUS]: member("") } }, MODELS, OPUS), true);
  // Without the profiles Opus is not known to exist: the reason a name is not changed then.
  assert.equal(nameTaken({ staff: { [SONNET]: member("Opus 5.6") } }, [], SONNET), false);
});
