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
