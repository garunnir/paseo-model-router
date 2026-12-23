import assert from "node:assert/strict";
import test from "node:test";
import { migrateRouterSettings, RouterSettingsSchema } from "./policy.ts";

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

const off = { enabled: false, roles: ["primary"] };

test("v3 settings migrate: one list per category in the old order, on only where the profile had roles", () => {
  const entry = (profileId: string, enabled: boolean, roles: object) => ({ profileId, enabled, roles });
  const { entries, blockedProviders } = RouterSettingsSchema.parse(
    migrateRouterSettings(
      {
        entries: [
          entry("both", true, { dev: ["light"], art: ["advisor"], writing: [], orche: [] }),
          entry("off", false, { dev: ["advisor"], art: [], writing: [], orche: [] }),
          entry("unset", true, { dev: [], art: [], writing: [], orche: [] }),
        ],
        blockedProviders: ["x"],
      },
      3,
    ),
  );
  assert.deepEqual(entries, {
    dev: [
      { profileId: "both", enabled: true, roles: ["light"] },
      { profileId: "off", enabled: false, roles: ["advisor"] },
      // No roles = the profile's default ones.
      { profileId: "unset", enabled: true, roles: [] },
    ],
    art: [{ profileId: "both", enabled: true, roles: ["advisor"] }, { profileId: "off", ...off }, { profileId: "unset", ...off }],
    writing: ["both", "off", "unset"].map((profileId) => ({ profileId, ...off })),
    orche: ["both", "off", "unset"].map((profileId) => ({ profileId, ...off })),
  });
  assert.deepEqual(blockedProviders, ["x"]);
});

test("v2 settings migrate: orchestrator becomes orche primary, every other role is development", () => {
  const migrate = (roles: string[]) =>
    RouterSettingsSchema.parse(migrateRouterSettings({ entries: [{ profileId: "p", enabled: true, roles }] }, 2)).entries;
  const chat = migrate(["orchestrator"]);
  assert.deepEqual([chat.dev[0], chat.orche[0]], [{ profileId: "p", ...off }, { profileId: "p", enabled: true, roles: ["primary"] }]);
  assert.deepEqual(migrate(["advisor", "orchestrator", "primary"]).dev[0].roles, ["advisor", "primary"]);
  assert.throws(() => migrate(["boss"]));
});

test("a policy with broken roles is refused, not repaired", () => {
  const read = (roles: unknown) => RouterSettingsSchema.parse(migrateRouterSettings({ entries: [{ profileId: "p", roles }] }, 3));
  for (const roles of [["orchestrator"], null, "primary", { orche: ["boss"] }, { orche: "primary" }]) assert.throws(() => read(roles), JSON.stringify(roles));
  assert.deepEqual(read(undefined).entries.dev, [{ profileId: "p", enabled: true, roles: ["primary"] }]);
});
