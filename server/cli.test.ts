import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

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

test("CLI refuses an unknown category or role and lists the known ones; a policy of an older version is read", (t) => {
  const home = fs.mkdtempSync(path.resolve(".policy-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "plugin-settings", "model-router");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "policy.json"), '{"version":2,"values":{"unknownUsagePolicy":"allow","entries":[{"profileId":"chat","enabled":true,"roles":["orchestrator"]},{"profileId":"a","enabled":true,"roles":["primary"]}]}}');
  const profile = (id: string) => ({ id, name: id, provider: "claude", model: `claude-${id}` });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ daemon: { agentProfiles: [profile("chat"), profile("a")] } }));
  const ask = (status: number, ...args: string[]) => {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "server/cli.ts", "--home", home, ...args], {
      encoding: "utf8", env: { ...process.env, PASEO_BIN: path.join(home, "unused") },
    });
    assert.equal(result.status, status, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.match(ask(1, "--category", "music").warnings[0], /Unknown category 'music'.*dev, art, writing, orche/);
  assert.match(ask(1, "--category").warnings[0], /Unknown category/);
  assert.match(ask(1, "--role", "boss").warnings[0], /Unknown role 'boss'.*primary, light, advisor, diverse/);
  assert.equal(ask(0).pick.profileId, "a");
  assert.equal(ask(0, "--category", "orche").pick.profileId, "chat");
  const known = ask(1, "--category", "art", "--role", "advisor");
  assert.deepEqual([known.category, known.role, "skipped" in known], ["art", "advisor", false]);
  assert.match(known.warnings.at(-1), /No agent profile is switched on for 'art'/);
});
