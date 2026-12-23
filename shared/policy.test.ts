import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS, RouterSettingsSchema, ruleLists } from "./policy.ts";

test("a saved policy has all four lists and no other, and every rule says whether it is on", () => {
  const rule = { profileId: "p", enabled: true, roles: ["primary"] };
  const reads = (entries: unknown) => RouterSettingsSchema.safeParse({ entries }).success;
  assert.equal(reads({ ...ruleLists({}), orche: [rule] }), true);
  // A list that is missing would switch its profiles on in development by default.
  assert.equal(reads({ orche: [rule] }), false);
  assert.equal(reads({ ...ruleLists({}), orche: [{ profileId: "p" }] }), false);
  assert.equal(reads({ ...ruleLists({}), orche: [{ ...rule, roles: ["orchestrator"] }] }), false);
  // The shape of version 3.
  assert.equal(reads([{ ...rule, roles: { dev: ["primary"] } }]), false);
});

test("nothing saved yet: no rules, so every profile gets its default one", () => {
  assert.deepEqual(DEFAULT_ROUTER_SETTINGS.entries, ruleLists({}));
});

/** Every copy of `value` with one key misspelt, and where. */
function* misspelt(value: unknown, path: string[] = []): Generator<[string, unknown]> {
  if (Array.isArray(value)) {
    for (const [at, item] of value.entries()) {
      for (const [where, changed] of misspelt(item, [...path, String(at)])) yield [where, value.map((old, i) => (i === at ? changed : old))];
    }
  } else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      const { [key]: _, ...rest } = value as Record<string, unknown>;
      // A pool is named by the user.
      if (path.at(-1) !== "quotaThresholdsByPool") yield [[...path, key].join("."), { ...rest, [`${key}x`]: inner }];
      for (const [where, changed] of misspelt(inner, [...path, key])) yield [where, { ...value, [key]: changed }];
    }
  }
}

test("a misspelt key anywhere makes the policy unreadable: dropping it would put a default in its place", () => {
  const rule = { profileId: "p", enabled: false, roles: ["primary"] };
  const full = {
    ...DEFAULT_ROUTER_SETTINGS,
    entries: { dev: [rule], art: [rule], writing: [rule], orche: [rule] },
    quotaThresholdsByPool: { claude: { fiveHour: 5, weekly: 20 } },
  };
  assert.equal(RouterSettingsSchema.safeParse(full).success, true);
  const broken = [...misspelt(full)];
  assert.equal(broken.length, 30);
  for (const [where, policy] of broken) assert.equal(RouterSettingsSchema.safeParse(policy).success, false, where);
});
