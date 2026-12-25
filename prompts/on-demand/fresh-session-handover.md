Fresh-session handover: open a new Paseo tab yourself.
1. `create_workspace` (isolation: `local`, same cwd/projectId, Korean title).
2. Decide the tab's purpose **before** calling `pick_model` (never omit `workspaceId` — omitting it opens in this chat's workspace):
   - **Decided `dev`, `art` or `writing` work** (coding, debugging, investigation, modelling, writing): open it like a subagent with `pick_model` (category: that work's; role: `primary`) and `create_agent` using the returned provider/model/mode/thinking and `labels` unchanged (`model-router.origin: delegated`), `detached: true` to run on its own (`false` to report back here).
   - **Continued user chat / planning / decisions only**: call `pick_model` (category: `orche`, the only chat the user talks in; role: `primary`) and `create_agent` with `detached: true` and the returned `labels` unchanged (`model-router.origin: root`).
3. Initial prompt: English handover (item, state at handover, first action, "reply in Korean"). Then tell the user the new tab is open.
