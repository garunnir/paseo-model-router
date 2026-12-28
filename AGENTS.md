# Model Router

Paseo plugin that decides which agent profile gets work. What it does for the user: `OVERVIEW.md` (keep file paths out of it).

## Where things are

Paseo bundles `index.client.tsx` + `client/` and `index.server.ts` + `server/` apart; both may import `shared/`, never each other.

- `shared/`: settings schema (`policy.ts`), quota windows and pools, the verdict on a profile, what a model has cost (`spend.ts`), every RPC (`contracts.ts`); `staff/` = who an employee is
- `index.server.ts`: only starts `server/plugin.ts`, which is the plugin, and `server/background-jobs.ts`. `server/outside.ts`: the folders, programs, environment and the one way to start a process, with no default; `server/real.ts` alone names the real ones and only the plugin entry, `cli.ts` (its body: `cli-answer.ts`) and `try-mode.ts` import it. A test calls `testOutside` (`server/test-folder.ts`); `outside.test.ts` is the gate
- `shared/session-category.ts`: what a session's work is and who it answers to, read from its metadata and labels; nothing else reads those keys. Also whether a chat is at rest, for a change of category
- `prompts/`: the texts sessions are given, `{prompts}` in them = that folder's full path; `server/session-parts.ts`: what a session is given, in order
- `server/pending-switch.ts`: the models chats are being moved to, which Paseo tells the open hook nowhere
- `server/routing/`: the core, pure functions, asked for a category (dev, art, writing, orche) and a role in it. `profile-rows.ts` judges the profiles, `select-models.ts` chooses, `reroute.ts` says whether a session must leave its model
- `server/usage/`: Paseo's usage reports to "% left per pool"; `opencode-spend.ts` = what OpenCode has counted as the cost of its models, shown on the staff screens and read by nothing else
- `server/hooks/`: what is done to sessions: opening, creation, the move after a turn, the hold on workspace orchestrators, the tools `pick_model`, `work_page`, `remember_instruction` and `forget_instruction`
- `shared/memory.ts`, `server/memory/`, `client/memory/`: the standing memory. `memory-store.ts` is the only writer of its file and `apply-change.ts` says what each change does; an unreadable file throws and is never taken for an empty one; `latest-typed.ts` alone says whether the latest turn came from a message typed by the user, and an unknown message ID is no proof
- `server/work/` manages one optional page per workspace. Only `work-pages.ts` writes pages or grace marks. The limit is 6,000 UTF-8 bytes. Creation takes no revision. Replacement and explicit end require the current revision from the caller. Never track which revision a session received. `pageWorkspace` in `shared/session-category.ts` selects every interactive `orche` with a workspace, regardless of audience. `work-prompt.ts` gives them the page at open. Recheck the live record on each tool call. The CLI previews tools without reading a page. `server/paseo/workspace-snapshot.ts` reads Paseo?s `projects/workspaces.v2.json` and watches for repins. `page-cleanup.ts` sweeps every 15 minutes. Seven days start at the first observed unpin, even when archived. Repinning cancels the mark. Activity does not extend it. Never expire a page on a pinned, unknown or failed result.
- `hold.ts` = the modes a held chat may be in, asked by routing too, and the answer to each thing it asks. A new Paseo or plugin tool that runs commands, writes a deliverable (files or remote) or can change an agent's labels is `refused` in its `PASEO_TOOLS`; `silent` there = approved at creation for every session not created read-only (`hooks/silent-tools.ts`), so never a tool with which one could do more than hand out, follow and stop work. Check the live category, workspace, page existence and mode at each event. Only `setModeByRule` in `hooks/hold-orchestrator.ts` changes the mode, using facts read after its last wait. Only the chat that explicitly ended the page while held can return to its profile mode, in that turn and workspace. Check read-only labels before deletion and again at turn end. Keep the workspace ID on the turn and never save a mode. Changing category or automatic cleanup never raises a mode.
- `server/paseo/`: everything that talks to Paseo or reads its files
- `server/picker/`, `server/staff/`: models shown in Paseo's pickers; naming an employee, monthly counts
- `client/settings/`, `client/staff/`: the settings and roster screens and the staff button; `client/web/`: Paseo's own page by its test IDs, nothing else touches the DOM

Flow: hook, tool or CLI -> `paseo/` reads profiles, policy and usage -> `routing/` answers -> the hook acts.

## Three rules the code relies on

1. Whether a profile may work is decided once, in `evaluateProfiles`. Read `row.verdict`; do not test the switch, the block list or the floor again.
2. An unreadable policy is `null`, never the defaults: those block Codex and know nothing of what the user switched off. Say what happens then at each read. Only `session-parts.ts` uses them, for what to inject. A policy read before a wait (the usage, the state of a chat) is an old one after it: what decides and acts in the daemon (the two hooks, the send to an employee, `pick_model`) decides from a read after its last wait; the CLI only answers, another process acts on that later. A saved policy is whole (`SavedRouterSettingsSchema`): give no key of it a default; the defaults are for the empty document Paseo passes when nothing is saved.
3. The preview on a screen is a copy of what the server computed from the saved policy, Paseo's config and the usage. It says which policy (`policyRevision`); never infer that from when it was asked for. `client/preview-rows.ts` alone says what a screen may do with it: a screen that acts (saves rules, picks a profile, checks a name against the profiles) reads `useProfileRows().current`, or refuses without `shown`; `shown` is otherwise for display. Its test replays the orders of events that went wrong: before changing how the preview is read, add the order you fear there.

## Used from outside: do not move or rename

- `server/cli.ts`, its options and its JSON output: the session queue in Project_Pictureless runs it from this folder, and `Tools/paseo-livecheck` there (`--injection`, shape: `server/injection.ts`)
- `rules/<model id>.md` and `prompts/*.md`: named in the standing Paseo prompt and in `prompts/` itself; a session is told the full path of `prompts/dev.md`
- the shape of `policy.json` (`entries.dev[]`, `blockedProviders`): `Tools/paseo-livecheck` in Project_Pictureless reads the file
- `<PASEO_HOME>/plugin-data/model-router/memory.json`: the user's standing memory, `version` 1. It outlives the plugin; a new shape needs a migration, not a reset
- `<PASEO_HOME>/plugin-data/model-router/work-pages/` holds the workspace pages and their unpin marks. Neither tool accepts a page name. Keep the old ignored folder protected during live migration.
- tools `pick_model` (the first in the list), `work_page`, `remember_instruction` and `forget_instruction` and their input; settings ids `policy`, `roster`; RPC names (`memory.list`, `memory.change`, `memory.changed` among them); timeline row kind `memory` version 1, kept in old chats; metadata keys and labels `model-router.*`; label `sq.run`; env `MODEL_ROUTER_DISALLOWED_TOOLS`

## Working here

- `Z:\Work\Project\paseo-model-router` is live. The daemon loads it on `paseo plugin reload model-router`, but the queue runs `server/cli.ts` straight from disk: do larger work in a git worktree. A reload reopens every open chat before its next prompt. After the reload of a change to the hold or to what mode a chat gets, run `npm run try-mode`: it tries the modes on real chats (costs quota, three sequential scenarios) and deletes them.
- Check: `npm test` and `npm run typecheck`. Client tests cover pure functions only; look at the screens in Paseo.
- Topic branch, then `merge: <topic> - <result>`, then `git push origin main`: the private GitHub repository is the only copy outside this disk (user 2026-12-23, push with every merge).
