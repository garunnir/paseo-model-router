import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DEFAULT_ROUTER_SETTINGS } from "../shared/policy.ts";
import { cliAnswer } from "./cli-answer.ts";
import { outsideRepositories, testFolder, testOutside } from "./test-folder.ts";
import { namedPage, pagesFolder, projectId } from "./work/work-pages.ts";

/** What the paseo binary answers when it is asked for the usage. */
const USAGE = { read: async (): Promise<{ stdout: string }> => { throw new Error("no usage in this test"); } };
// Empty, and never the `--home` of a call: an answer from here would be of the defaults and no profile.
testOutside(undefined, async () => USAGE.read());

test("CLI refuses broken policy envelopes and inaccessible paths before querying usage", async () => {
  const home = testFolder();
  const dir = path.join(home, "plugin-settings", "model-router");
  fs.mkdirSync(dir, { recursive: true });
  const check = async () => {
    const result = await cliAnswer(["--home", home]);
    assert.equal(result.exitCode, 1);
    const output = JSON.parse(result.stdout);
    assert.deepEqual(output.picks, []);
    assert.match(output.warnings[0], /policy .* could not be read/);
  };
  for (const body of ['{"version":2,"values":null}', '{"version":2}', '[]', '{']) {
    fs.writeFileSync(path.join(dir, "policy.json"), body);
    await check();
  }
  const policy = path.join(dir, "policy.json");
  fs.unlinkSync(policy);
  fs.mkdirSync(policy);
  await check();
});

test("CLI: an unknown category or role is refused with the list, and a policy of another version or not whole is not read", async () => {
  const home = testFolder();
  const dir = path.join(home, "plugin-settings", "model-router");
  fs.mkdirSync(dir, { recursive: true });
  const list = (on: string | null) => ["chat", "a"].map((profileId) => ({ profileId, enabled: profileId === on, roles: ["primary"] }));
  const lists = { dev: list("a"), art: list(null), writing: list(null), orche: list("chat") };
  const save = (version: number, entries: object) =>
    fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify({ version, values: { ...DEFAULT_ROUTER_SETTINGS, unknownUsagePolicy: "allow", entries } }));
  const profile = (id: string) => ({ id, name: id, provider: "claude", model: `claude-${id}` });
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ daemon: { agentProfiles: [profile("chat"), profile("a")] } }));
  const ask = async (exitCode: number, ...args: string[]) => {
    const result = await cliAnswer(["--home", home, ...args]);
    assert.equal(result.exitCode, exitCode);
    return JSON.parse(result.stdout);
  };
  save(4, lists);
  assert.match((await ask(1, "--category", "music")).warnings[0], /Unknown category 'music'.*dev, art, writing, orche/);
  assert.match((await ask(1, "--category")).warnings[0], /Unknown category/);
  assert.match((await ask(1, "--role", "boss")).warnings[0], /Unknown role 'boss'.*primary, light, advisor, reader, diverse/);
  assert.equal((await ask(0)).pick.profileId, "a");
  assert.equal((await ask(0, "--category", "orche")).pick.profileId, "chat");
  // The whole answer: the session queue reads it.
  assert.deepEqual(Object.keys(await ask(0, "--role", "reader")), ["ok", "fetchedAt", "settingsSource", "category", "role", "pick", "picks", "warnings"]);
  const known = await ask(1, "--category", "art", "--role", "advisor");
  assert.deepEqual([known.category, known.role, "skipped" in known], ["art", "advisor", false]);
  assert.match(known.warnings.at(-1), /No agent profile is switched on for 'art'/);
  // Read as they are, both would hand development work to `chat`.
  for (const [version, entries] of [[3, lists], [5, lists], [4, { orche: lists.orche }], [4, lists.dev]] as const) {
    save(version, entries);
    assert.match((await ask(1)).warnings[0], /could not be read; nobody is picked/, JSON.stringify([version, entries]));
  }
  // A file that is there is a saved document: settings left out are not filled in with the defaults.
  for (const values of [{ entries: lists }, { ...DEFAULT_ROUTER_SETTINGS, entries: undefined }, {}, null]) {
    fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify({ version: 4, values }));
    assert.match((await ask(1)).warnings[0], /could not be read; nobody is picked/, JSON.stringify(values));
  }
});

test("CLI: --work-pages lists the named works of the folder's project, by the queue's names, and nothing else", async () => {
  const home = testFolder();
  const ask = async (cwd: string, exitCode = 0) => {
    const result = await cliAnswer(["--work-pages", "--home", home, "--cwd", cwd]);
    assert.equal(result.exitCode, exitCode);
    return JSON.parse(result.stdout);
  };
  const here = import.meta.dirname;
  assert.deepEqual(await ask(here), { ok: true, pages: [], warnings: [] });
  const folder = pagesFolder(home);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${namedPage(await projectId(here), "work/stairs-plan")}.md`);
  for (const name of [file, ...["0123456789ab~work~other.md", "wks_1.md", "wks_1.unpinned"].map((name) => path.join(folder, name))]) fs.writeFileSync(name, "private overview");
  const { ok, pages, warnings } = await ask(path.join(here, "work"));
  assert.deepEqual([ok, warnings, pages], [true, [], [{ work: "work/stairs-plan", file, updatedAt: fs.statSync(file).mtime.toISOString() }]]);
  const none = await ask(outsideRepositories(), 1);
  assert.deepEqual([none.ok, none.pages], [false, []]);
  assert.match(none.warnings[0], /no repository/);
  fs.rmSync(folder, { recursive: true });
  fs.writeFileSync(folder, "a file where the folder should be");
  assert.equal((await ask(here, 1)).ok, false);
});

test("CLI: the mobilized pool goes first, and not when the usage read for this very answer has it at its floor", async (t) => {
  const home = testFolder();
  const write = (file: string, content: object) => {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    fs.writeFileSync(path.join(home, file), JSON.stringify(content));
  };
  const profile = (id: string, provider: string, model: string) => ({ id, name: id, provider, model });
  const agentProfiles = [profile("opus", "claude", "claude-opus-5-6"), profile("neon", "antigravity", "gemini-4-neon"), profile("agy", "antigravity", "claude-opus-5-5")];
  write("config.json", { daemon: { agentProfiles } });
  const rules = agentProfiles.map(({ id }) => ({ profileId: id, enabled: true, roles: ["primary"] }));
  write("plugin-settings/model-router/policy.json", { version: 4, values: { ...DEFAULT_ROUTER_SETTINGS, entries: { dev: rules, art: [], writing: [], orche: [] } } });
  const window = (id: string, remainingPct: number) => ({ id, label: id, remainingPct });
  let gemini = 60;
  t.mock.method(USAGE, "read", async () => ({
    stdout: JSON.stringify([
      { sourceId: "claude", report: { status: "available", windows: [window("weekly", 90)] } },
      { sourceId: "antigravity", report: { status: "available", windows: [window("gemini-weekly", gemini), window("3p-weekly", 70)] } },
    ]),
  }));
  const picked = async () => JSON.parse((await cliAnswer(["--home", home])).stdout).pick.profileId;
  assert.equal(await picked(), "opus");
  write("plugin-data/model-router/urgent.json", { activePoolKey: "antigravity:gemini", activatedAt: "2026-12-29T00:00:00.000Z" });
  assert.equal(await picked(), "neon");
  gemini = 3;
  assert.equal(await picked(), "opus");
  t.mock.method(console, "error", () => {});
  write("plugin-data/model-router/urgent.json", { activePoolKey: 7 });
  gemini = 60;
  assert.equal(await picked(), "opus");
});
