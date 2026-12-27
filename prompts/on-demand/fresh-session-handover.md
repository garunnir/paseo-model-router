Fresh-session handover: open a new Paseo tab yourself.
1. Choose the workspace:
   - **Same topic (~180k context handover)**: stay in this workspace — skip `create_workspace` and omit `workspaceId` in `create_agent` so the new tab opens alongside this one in the same window without piling up pinned workspaces.
   - **New topic after finishing an item, or separate work**: `create_workspace` (isolation: `local`, same cwd/projectId, Korean title) and pass its `workspaceId` to `create_agent`.
2. Decide the tab's purpose **before** calling `pick_model`:
   - **Decided `dev`, `art` or `writing` work** (coding, debugging, investigation, modelling, writing): open it like a subagent with `pick_model` (category: that work's; role: `primary`) and `create_agent` using the returned provider/model/mode/thinking and `labels` unchanged (`model-router.origin: delegated`), `detached: true` to run on its own (`false` to report back here).
   - **Continued user chat / planning / decisions only**: call `pick_model` (category: `orche`, the only chat the user talks in; role: `primary`) and `create_agent` with `detached: true` and the returned `labels` unchanged (`model-router.origin: root`).
3. Initial prompt, in English: item, state, first action. In a work with a page the orchestrator rewrites it first; name the work and leave out what the page holds. Add "reply in Korean" only when the user reads the new tab directly (`model-router.origin: root`, or `detached: true`); with `detached: false` it replies in English. Then tell the user it is open.
