import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { testFolder } from "../server/test-folder.ts";
import plugin, { asHookCall, refusal } from "./opencode-guard.mjs";

/** The handler OpenCode is given, with sessions in the folders as named. */
async function guard(folders = {}, location = "Z:\\project") {
  let handler;
  const asked = [];
  await plugin.setup({
    location: { directory: location },
    session: { get: async ({ sessionID }) => {
      asked.push(sessionID);
      if (!folders[sessionID]) throw new Error("Session not found");
      return { location: { directory: folders[sessionID] } };
    } },
    tool: { hook: async (name, run) => {
      assert.equal(name, "execute.before");
      handler = run;
    } },
  });
  return { asked, call: (tool, input, sessionID = "s") => handler({ tool, input, sessionID }) };
}
const patch = (...lines) => ({ patchText: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n") });
const LEDGERS = "Z:\\Work\\tools\\usage-ledger";

describe("the guards on OpenCode", () => {
  it("refuse what writes to the boot drive or live data, by each tool", async () => {
    const { call } = await guard({ s: "Z:\\project" });
    await Promise.all([
      ["write", { path: "C:/x.txt", content: "" }], ["edit", { path: "c:\\x.txt", oldString: "a", newString: "b" }],
      ["shell", { command: "echo x > C:/x.txt" }], ["bash", { command: "echo x > C:/x.txt" }],
      ["shell", { command: "echo x > x.txt", workdir: "C:/" }], ["shell", { command: "echo x > x.txt", cwd: "/c/" }],
      ["patch", patch("*** Add File: C:/x.txt", "+x")], ["patch", patch("  *** Add File: C:/x.txt", "+x")],
      ["patch", patch("*** Update File: a.txt", "*** Move to: C:/x.txt")],
    ].map(([tool, input]) => assert.rejects(call(tool, input), /^Error: \[boot-drive\]/, JSON.stringify(input))));
    await Promise.all([
      ["write", { path: `${LEDGERS}\\ledger.db`, content: "" }], ["shell", { command: "Remove-Item ledger.db", workdir: LEDGERS }],
      ["shell", { command: "rm ledger.db", workdir: "../Work/tools/usage-ledger" }], ["patch", patch(`*** Delete File: ${LEDGERS}\\ledger.db`)],
    ].map(([tool, input]) => assert.rejects(call(tool, input), /^Error: \[live-data\]/, JSON.stringify(input))));
  });
  it("let work elsewhere and reading through, and ask nothing about a tool that writes no files", async () => {
    const { asked, call } = await guard({ s: "Z:\\project" });
    await Promise.all([
      call("write", { path: "a.txt", content: "C:/x.txt" }), call("shell", { command: "npm test > out.txt" }), call("patch", patch("*** Add File: a.txt", "+x")),
      call("shell", { command: `sqlite3 -readonly ${LEDGERS}\\ledger.db "select 1"`.replaceAll("\\", "/") }),
    ]);
    asked.length = 0;
    await call("read", { path: "C:/x.txt" });
    await call("constructor", {});
    assert.deepEqual(asked, []);
  });
  it("go by the folder of the session that calls, not that of the server", async () => {
    const { call } = await guard({ live: LEDGERS, other: "Z:\\project" });
    await assert.rejects(call("write", { path: "ledger.db", content: "" }, "live"), /\[live-data\]/);
    await call("write", { path: "ledger.db", content: "" }, "other");
    // A session that cannot be read: the folder the plugin was loaded for.
    await assert.rejects((await guard({}, LEDGERS)).call("write", { path: "ledger.db", content: "" }), /\[live-data\]/);
  });
  it("take a relative working directory from the session's", () => {
    assert.equal(asHookCall({ tool: "shell", input: { command: "x", workdir: "b" } }, "Z:\\a").cwd, "Z:\\a\\b");
    assert.equal(asHookCall({ tool: "read", input: {} }, "Z:\\a"), null);
  });
  it("ignore the marks of a session, which say nothing on a shared server", async () => {
    process.env.MODEL_ROUTER_SEAL = "1";
    process.env.PAS_QUESTION_SCOPE = "broken";
    try {
      assert.equal(await refusal(asHookCall({ tool: "shell", input: { command: "echo x" } }, "Z:\\a")), null);
    } finally {
      delete process.env.MODEL_ROUTER_SEAL;
      delete process.env.PAS_QUESTION_SCOPE;
    }
  });
  it("without an answer of the hook there is no leave", async () => {
    const missing = path.join(testFolder(), "gone.mjs");
    await assert.rejects(refusal({ tool_name: "shell", tool_input: { command: "echo x" }, cwd: "Z:\\a" }, missing));
  });
});
