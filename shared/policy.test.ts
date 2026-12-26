import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, RouterSettingsSchema, ruleLists, SavedRouterSettingsSchema } from "./policy.ts";

const rule = { profileId: "p", enabled: false, roles: ["primary"] };
/** A saved document with something at every level. */
const FULL = {
  ...DEFAULT_ROUTER_SETTINGS,
  entries: { dev: [rule], art: [rule], writing: [rule], orche: [rule] },
  quotaThresholdsByPool: { claude: { fiveHour: 5, weekly: 20 } },
};
const reads = (values: unknown) => RouterSettingsSchema.safeParse(values).success;

test("nothing saved yet is the defaults: no rules, so every profile gets its default one", () => {
  assert.deepEqual(RouterSettingsSchema.parse({}), DEFAULT_ROUTER_SETTINGS);
  assert.deepEqual(DEFAULT_ROUTER_SETTINGS.entries, ruleLists({}));
  // What a reset saves is read back.
  assert.deepEqual(RouterSettingsSchema.parse(DEFAULT_ROUTER_SETTINGS), DEFAULT_ROUTER_SETTINGS);
  assert.equal(reads(FULL), true);
  // A file that is there was saved: it is never the empty document.
  assert.equal(SavedRouterSettingsSchema.safeParse({}).success, false);
});

/** Every copy of `value` with one key left out (`-key`) or one unknown key added (`+`), and where. */
function* damaged(value: unknown, path: string[] = []): Generator<[string, unknown]> {
  if (Array.isArray(value)) {
    for (const [at, item] of value.entries()) {
      for (const [where, changed] of damaged(item, [...path, String(at)])) yield [where, value.map((old, i) => (i === at ? changed : old))];
    }
  } else if (value && typeof value === "object") {
    // Pools are named by the user, and a floor left out of one is the general floor.
    const pools = path.at(-1) === "quotaThresholdsByPool";
    const onePool = path.at(-2) === "quotaThresholdsByPool";
    if (!pools) yield [[...path, "+"].join("."), { ...value, added: true }];
    for (const [key, inner] of Object.entries(value)) {
      const { [key]: _, ...rest } = value as Record<string, unknown>;
      if (!pools && !onePool) yield [[...path, `-${key}`].join("."), rest];
      for (const [where, changed] of damaged(inner, [...path, key])) yield [where, { ...value, [key]: changed }];
    }
  }
}

test("a saved document is whole: a key left out, or one the plugin does not know, makes it unreadable at every level", () => {
  const cases = [...damaged(FULL)];
  // 8 objects that take no other key; 10 settings, 4 lists, 3 keys of 4 rules, 2 floors.
  assert.equal(cases.length, 8 + 10 + 4 + 12 + 2);
  for (const [where, policy] of cases) assert.equal(reads(policy), false, where);
});

test("a rule names known roles and a profile has one rule in a list", () => {
  const withDev = (dev: unknown) => reads({ ...FULL, entries: { ...FULL.entries, dev } });
  assert.equal(withDev([rule, { ...rule, profileId: "q" }]), true);
  assert.equal(withDev([{ ...rule, roles: ["reader"] }]), true);
  assert.equal(withDev([rule, { ...rule, enabled: true }]), false);
  assert.equal(withDev([{ ...rule, roles: ["orchestrator"] }]), false);
  // The shape of version 3.
  assert.equal(reads({ ...FULL, entries: [{ ...rule, roles: { dev: ["primary"] } }] }), false);
});
