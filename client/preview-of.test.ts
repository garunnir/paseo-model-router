import assert from "node:assert/strict";
import { test } from "node:test";
import type { PreviewSnapshot } from "../shared/route.ts";
import { isPreviewOf, previewOf } from "./preview-of.ts";

test("a preview is kept, and its rules edited, only as the one of the policy it was computed from", () => {
  const answer = { policyRevision: "b" } as PreviewSnapshot;
  assert.equal(previewOf("b", answer), answer);
  // Asked under `a`, answered after another client saved `b`: kept as `a`'s it would be shown when `a` is saved again.
  assert.throws(() => previewOf("a", answer));
  assert.throws(() => previewOf(null, answer));
  // After a save or a reset the preview of the policy before stays on screen until the new one is there.
  assert.equal(isPreviewOf("b", answer), true);
  assert.equal(isPreviewOf("c", answer), false);
  assert.equal(isPreviewOf("c", undefined), false);
});
