import assert from "node:assert/strict";
import test from "node:test";
import { migrateRouterSettings, roleTable, RouterSettingsSchema } from "./policy.ts";

test("v1 settings migrate: global floor -> both kinds, pool weekly -> max(global, pool)", () => {
  const migrated = RouterSettingsSchema.parse(
    migrateRouterSettings({
      entries: [],
      minRemainingPct: 5,
      weeklyMinRemainingPctByPool: { codex: 20, claude: 2 },
      blockedProviders: ["codex"],
    }, 1),
  );
  assert.deepEqual(migrated.quotaThresholds, { fiveHour: 5, weekly: 5 });
  assert.deepEqual(migrated.quotaThresholdsByPool, { codex: { weekly: 20 }, claude: { weekly: 5 } });
  assert.equal("minRemainingPct" in migrated, false);
  assert.deepEqual(migrated.blockedProviders, ["codex"]);
});

test("v2 settings migrate: orchestrator becomes orche primary, every other role is development", () => {
  const entry = (roles: unknown) => ({ profileId: "p", enabled: false, roles });
  const migrated = RouterSettingsSchema.parse(
    migrateRouterSettings({ entries: [entry(["advisor", "orchestrator", "primary"]), entry(["orchestrator"]), entry([])], blockedProviders: ["x"] }, 2),
  );
  assert.deepEqual(migrated.entries, [
    entry(roleTable({ dev: ["advisor", "primary"], orche: ["primary"] })),
    entry(roleTable({ orche: ["primary"] })),
    entry(roleTable({})),
  ]);
  assert.deepEqual(migrated.blockedProviders, ["x"]);
  assert.throws(() => RouterSettingsSchema.parse(migrateRouterSettings({ entries: [entry(["boss"])] }, 2)));
});
