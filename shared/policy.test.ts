import assert from "node:assert/strict";
import test from "node:test";
import { migrateRouterSettingsV1, RouterSettingsSchema } from "./policy.ts";

test("v1 settings migrate: global floor -> both kinds, pool weekly -> max(global, pool)", () => {
  const migrated = RouterSettingsSchema.parse(
    migrateRouterSettingsV1({
      entries: [],
      minRemainingPct: 5,
      weeklyMinRemainingPctByPool: { codex: 20, claude: 2 },
      blockedProviders: ["codex"],
    }),
  );
  assert.deepEqual(migrated.quotaThresholds, { fiveHour: 5, weekly: 5 });
  assert.deepEqual(migrated.quotaThresholdsByPool, { codex: { weekly: 20 }, claude: { weekly: 5 } });
  assert.equal("minRemainingPct" in migrated, false);
  assert.deepEqual(migrated.blockedProviders, ["codex"]);
});
