import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { holdAnswer, SILENT_TOOLS } from "../work/hold.ts";
import { withSilentTools } from "./silent-tools.ts";

const granted = (config: { provider: string; modeId?: string }) =>
  withSilentTools({ config })?.config as { toolPolicy?: { preapproved: { kind: string; server: string; tool: string }[] } } | undefined;

describe("withSilentTools", () => {
  for (const [provider, modeId] of [["claude", "default"], ["claude", undefined], ["codex", "auto-review"], ["antigravity", "default"], ["opencode", "build"]] as const) {
    it(`${provider} in ${modeId ?? "no named mode"}: Paseo's own tools are approved, the rest of the request stays`, () => {
      const config = granted({ provider, modeId });
      assert.deepEqual(config, { provider, modeId, toolPolicy: config?.toolPolicy });
      const tools = config?.toolPolicy?.preapproved ?? [];
      assert.deepEqual(tools.find(({ tool }) => tool === "pick_model"), { kind: "mcp", server: "paseo", tool: "pick_model" });
      const names = tools.map(({ tool }) => tool);
      assert.deepEqual(names, SILENT_TOOLS);
      for (const tool of ["pick_model", "work_page", "create_agent", "send_agent_prompt", "respond_to_permission", "archive_agent", "result_check"]) assert.ok(names.includes(tool), tool);
      for (const tool of ["update_agent", "inbox_copy", "notion_write", "create_terminal", "create_schedule"]) assert.ok(!names.includes(tool), tool);
    });
  }
  it("plan only preapproves the six native reads", () => {
    for (const provider of ["claude", "Antigravity", "codex"])
      assert.deepEqual(granted({ provider, modeId: "plan" })?.toolPolicy?.preapproved.map(x => x.tool),
        ["knowledge_tree", "knowledge_compile", "knowledge_get", "knowledge_search", "knowledge_backlinks", "knowledge_to_check"]);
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

it("what is approved beforehand is what the hold would allow", () => {
  for (const tool of SILENT_TOOLS) {
    const answer = holdAnswer({ id: "r", provider: "claude", name: tool, kind: "tool", mcp: { server: "paseo", tool } });
    assert.equal(answer?.behavior, "allow", tool);
  }
  for (const tool of ["update_agent", "create_terminal", "send_terminal_keys", "start_workspace_script", "inbox_copy", "notion_write", "notion_upload_files"]) {
    assert.ok(!SILENT_TOOLS.includes(tool), tool);
  }
});
