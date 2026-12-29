import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { holdAnswer, SILENT_TOOLS } from "../work/hold.ts";
import { withSilentTools } from "./silent-tools.ts";

const granted = (config: { provider: string; modeId?: string; mcpServers?: Record<string, unknown> }) =>
  withSilentTools({ config })?.config as { toolPolicy?: { preapproved: { kind: string; server: string; tool: string }[] } } | undefined;

describe("withSilentTools", () => {
  for (const [provider, modeId] of [["claude", "default"], ["claude", undefined], ["codex", "auto-review"], ["antigravity", "default"], ["opencode", "build"]] as const) {
    it(`${provider} in ${modeId ?? "no named mode"}: Paseo's own tools are approved, the rest of the request stays`, () => {
      const config = granted({ provider, modeId });
      assert.deepEqual(config, { provider, modeId, toolPolicy: config?.toolPolicy });
      const tools = config?.toolPolicy?.preapproved ?? [];
      assert.deepEqual(tools.find(({ tool }) => tool === "pick_model"), { kind: "mcp", server: "paseo", tool: "pick_model" });
      assert.deepEqual(tools, SILENT_TOOLS.map((tool) => ({ kind: "mcp", ...tool })));
      const names = tools.filter(({ server }) => server === "paseo").map(({ tool }) => tool);
      for (const tool of ["pick_model", "work_page", "create_agent", "send_agent_prompt", "respond_to_permission", "archive_agent", "result_check"]) assert.ok(names.includes(tool), tool);
      for (const tool of ["update_agent", "inbox_copy", "notion_write", "create_terminal", "create_schedule"]) assert.ok(!names.includes(tool), tool);
    });
  }
  it("a session created read-only goes on asking", () => {
    assert.equal(granted({ provider: "claude", modeId: "plan" }), undefined);
    assert.equal(granted({ provider: "Antigravity", modeId: "plan" }), undefined);
  });
  it("a server of the session's own that is named as Paseo's gets nothing approved; one of another name changes nothing", () => {
    const withServer = (name: string) => withSilentTools({ config: { provider: "claude", modeId: "default", mcpServers: { [name]: { type: "stdio", command: "x" } } } });
    assert.equal(withServer("paseo"), undefined);
    assert.ok(withServer("unity-mcp"));
  });
  it("a policy that is there is left as it is", () => {
    assert.equal(withSilentTools({ config: { provider: "claude", modeId: "default", toolPolicy: { preapproved: [] } } }), undefined);
  });
});

it("of Atom, what only reads there is approved, and none of it for a session that brings a server of that name", () => {
  const ofAtom = (mcpServers?: Record<string, unknown>) =>
    (granted({ provider: "claude", modeId: "default", mcpServers })?.toolPolicy?.preapproved ?? []).filter(({ server }) => server === "atom").map(({ tool }) => tool);
  const reads = ["compile_subtree", "get_backlinks", "get_card", "get_card_neighbors", "get_node", "get_tree", "list_cards_to_check", "list_children", "search_cards"];
  assert.deepEqual(ofAtom().sort(), reads);
  assert.deepEqual(ofAtom({ atom: { type: "stdio", command: "x" } }), []);
});

it("what is approved beforehand is what the hold would allow", () => {
  for (const mcp of SILENT_TOOLS) {
    const answer = holdAnswer({ id: "r", provider: "claude", name: mcp.tool, kind: "tool", mcp });
    assert.equal(answer?.behavior, "allow", `${mcp.server}.${mcp.tool}`);
  }
  for (const tool of ["update_agent", "create_terminal", "send_terminal_keys", "start_workspace_script", "inbox_copy", "notion_write", "notion_upload_files"]) {
    assert.ok(!SILENT_TOOLS.some((silent) => silent.tool === tool), tool);
  }
});
