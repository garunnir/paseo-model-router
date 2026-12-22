import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DISALLOWED_TOOLS_ENV, withDisallowedTools } from "./disallowed-tools.ts";

const env = { [DISALLOWED_TOOLS_ENV]: "Workflow,Agent(web-fetch)" };

describe("withDisallowedTools", () => {
  it("adds the named tools and keeps the request's other options and tools", () => {
    const out = withDisallowedTools({
      config: { provider: "claude", providerOptions: { fast_mode: false, disallowedTools: ["Bash", "Workflow"] } },
      env,
    });
    assert.deepEqual(out?.config.providerOptions, {
      fast_mode: false,
      disallowedTools: ["Bash", "Workflow", "Agent(web-fetch)"],
    });
  });
  it("leaves sessions that name no tools, and other providers, alone", () => {
    assert.equal(withDisallowedTools({ config: { provider: "claude" }, env: {} }), undefined);
    assert.equal(withDisallowedTools({ config: { provider: "claude" } }), undefined);
    assert.equal(withDisallowedTools({ config: { provider: "antigravity" }, env }), undefined);
  });
});
