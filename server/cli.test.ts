import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS } from "../shared/policy.ts";

test("CLI refuses broken policy envelopes and inaccessible paths before querying usage", (t) => {
  const home = fs.mkdtempSync(path.resolve(".policy-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "plugin-settings", "model-router");
  fs.mkdirSync(dir, { recursive: true });
  const check = () => {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "server/cli.ts", "--home", home], {
      encoding: "utf8", env: { ...process.env, PASEO_BIN: path.join(home, "unused") },
    });
    assert.equal(result.status, 1, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.deepEqual(output.picks, []);
    assert.match(output.warnings[0], /policy .* could not be read/);
  };
  for (const body of ['{"version":2,"values":null}', '{"version":2}', '[]', '{']) {
    fs.writeFileSync(path.join(dir, "policy.json"), body);
    check();
  }
  const policy = path.join(dir, "policy.json");
  fs.unlinkSync(policy);
  fs.mkdirSync(policy);
  check();
});

test("CLI: an unknown category or role is refused with the list, and a policy of another version or not whole is not read", (t) => {
  const home = fs.mkdtempSync(path.resolve(".policy-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "plugin-settings", "model-router");
  fs.mkdirSync(dir, { recursive: true });
  const list = (on: string | null) => ["chat", "a"].map((profileId) => ({ profileId, enabled: profileId === on, roles: ["primary"] }));
  const lists = { dev: list("a"), art: list(null), writing: list(null), orche: list("chat") };
  const save = (version: number, entries: object) =>
    fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify({ version, values: { ...DEFAULT_ROUTER_SETTINGS, unknownUsagePolicy: "allow", entries } }));
  const profile = (id: string) => ({ id, name: id, provider: "claude", model: `claude-${id}` });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ daemon: { agentProfiles: [profile("chat"), profile("a")] } }));
  const ask = (status: number, ...args: string[]) => {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "server/cli.ts", "--home", home, ...args], {
      encoding: "utf8", env: { ...process.env, PASEO_BIN: path.join(home, "unused") },
    });
    assert.equal(result.status, status, result.stderr);
    return JSON.parse(result.stdout);
  };
  save(4, lists);
  assert.match(ask(1, "--category", "music").warnings[0], /Unknown category 'music'.*dev, art, writing, orche/);
  assert.match(ask(1, "--category").warnings[0], /Unknown category/);
  assert.match(ask(1, "--role", "boss").warnings[0], /Unknown role 'boss'.*primary, light, advisor, reader, diverse/);
  assert.equal(ask(0).pick.profileId, "a");
  assert.equal(ask(0, "--category", "orche").pick.profileId, "chat");
  // The whole answer: the session queue reads it.
  assert.deepEqual(Object.keys(ask(0, "--role", "reader")), ["ok", "fetchedAt", "settingsSource", "category", "role", "pick", "picks", "warnings"]);
  const known = ask(1, "--category", "art", "--role", "advisor");
  assert.deepEqual([known.category, known.role, "skipped" in known], ["art", "advisor", false]);
  assert.match(known.warnings.at(-1), /No agent profile is switched on for 'art'/);
  // Read as they are, both would hand development work to `chat`.
  for (const [version, entries] of [[3, lists], [5, lists], [4, { orche: lists.orche }], [4, lists.dev]] as const) {
    save(version, entries);
    assert.match(ask(1).warnings[0], /could not be read; nobody is picked/, JSON.stringify([version, entries]));
  }
  // A file that is there is a saved document: settings left out are not filled in with the defaults.
  for (const values of [{ entries: lists }, { ...DEFAULT_ROUTER_SETTINGS, entries: undefined }, {}, null]) {
    fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify({ version: 4, values }));
    assert.match(ask(1).warnings[0], /could not be read; nobody is picked/, JSON.stringify(values));
  }
});
