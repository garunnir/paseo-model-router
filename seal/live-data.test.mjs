// The guard of the live databases and of Atom's Git backup. It only reads what a call says: nothing here touches those files.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { liveWrite } from "./live-data.mjs";

const HOME = path.join(homedir(), ".paseo").replaceAll("\\", "/");
const REPO = "Z:/Work/backups/paseo-atom-git";
const DATABASES = [`${HOME}/plugin-data/atom/knowledge.db`, `${HOME}/plugin-data/pas/pas.db`, `${HOME}/paseo.db`, "Z:/Work/tools/usage-ledger/ledger.db"];
const PAS = DATABASES[1];
const COPY = "Z:/Temp/try/pas.db";
const file = (tool_name, tool_input) => ({ cwd: "Z:\\Work", tool_name, tool_input });
const bash = (command, cwd = "Z:\\Work") => ({ cwd, tool_name: "Bash", tool_input: { command } });
const refuses = (command, cwd) => liveWrite(bash(command, cwd), "claude");

describe("live data and file tools", () => {
  for (const db of DATABASES) for (const end of ["", "-wal", "-shm", "-journal"]) it(db + end, () => {
    for (const target of [db + end, (db + end).replaceAll("/", "\\"), (db + end).toUpperCase()]) {
      assert.equal(liveWrite(file("Write", { file_path: target }), "claude"), true);
      assert.equal(liveWrite(file("Edit", { file_path: target }), "claude"), true);
      assert.equal(liveWrite(file("apply_patch", { command: `*** Begin Patch\n*** Delete File: ${target}\n*** End Patch` }), "codex"), true);
      assert.equal(liveWrite({ toolCall: { name: "write_to_file", args: { TargetFile: target } } }, "antigravity"), true);
    }
  });
  it("the backup repository, and nothing beside it", () => {
    for (const name of ["knowledge.sql", ".git/HEAD", "new/file"]) assert.equal(liveWrite(file("Write", { file_path: `${REPO}/${name}` }), "claude"), true);
    for (const file_path of [COPY, `${REPO}-copy/knowledge.sql`, `${HOME}/plugin-data/pas/other.json`, "Z:/Work/tools/usage-ledger/record.py", "pas.db", "Z:/Work/Project/x/knowledge.db"])
      assert.equal(liveWrite(file("Write", { file_path }), "claude"), false, file_path);
  });
});

// "<db>" is the database: the live one is refused, a copy is not.
const WRITES = [
  "echo x > <db>", "echo x >> <db>-wal", "cp Z:/Temp/new.db <db>", "cp Z:/Temp/new.db <db>-wal", "mv <db> Z:/Temp/old.db", "mv Z:/Temp/new.db <db>", "rm <db>", "rm -f <db>-wal <db>-shm", "rm <db>*", "unlink <db>", "truncate -s 0 <db>", "dd if=/dev/zero of=<db>", "sed -i s/a/b/ <db>", "touch <db>",
  "del <db>", "Remove-Item <db>", "Remove-Item -Path <db> -Force", "Remove-Item -LiteralPath:<db>", "Remove-Item Z:/a, <db>", "Set-Content <db> x", "'x' | Out-File <db>", "Clear-Content <db>", "Move-Item <db> Z:/Temp/x", "Copy-Item Z:/Temp/new.db <db> -Force", "Rename-Item <db> old.db", "Get-ChildItem <db>* | Remove-Item", "ls <db>* | xargs rm",
  "sqlite3 <db> \"delete from pas_cards\"", "sqlite3 <db> 'UPDATE pas_cards SET status = 1'", "sqlite3 -cmd '.timeout 5' <db> 'insert into t values (1)'", "sqlite3 <db> 'pragma journal_mode=delete'", "sqlite3 <db> '.restore Z:/Temp/x.db'", "sqlite3 <db> < Z:/q.sql", "echo 'drop table t' | sqlite3 <db>", "sqlite3 file:<db> 'vacuum'", "sqlite3 Z:/Temp/new.db '.backup <db>'", "sqlite3 Z:/Temp/new.db \"attach '<db>' as l; delete from l.t\"",
  "DB=<db>; rm $DB", "DB=\"<db>\" && sqlite3 \"$DB\" 'delete from t'", "$db = '<db>'; Remove-Item $db", "powershell -Command \"Remove-Item '<db>'\"", "bash -c 'rm <db>'",
  "python -c \"import sqlite3; c = sqlite3.connect('<db>'); c.execute('delete from t'); c.commit()\"", "python - <<'E'\nimport sqlite3\ndb = r'<db>'\nc = sqlite3.connect(db, timeout=5)\nc.execute(\"update t set a = 1\")\nE", "python -c \"import os; os.remove('<db>')\"", "python -c \"open('<db>', 'wb').write(b'')\"", "python -c \"from pathlib import Path; Path('<db>').unlink()\"", "python -c \"import shutil; shutil.copy('Z:/Temp/a.db', '<db>')\"", "python - <<E\nimport os\nfor f in ['<db>', '<db>-wal']:\n  os.remove(f)\nE",
  "node -e \"new (require('node:sqlite').DatabaseSync)('<db>').exec('delete from t')\"", "node --input-type=module <<'E'\nimport { DatabaseSync } from 'node:sqlite';\nconst db = new DatabaseSync('<db>');\ndb.exec(`INSERT INTO t VALUES (1)`);\nE", "node -e \"require('fs').writeFileSync('<db>', '')\"", "node -e \"const f = '<db>'; require('fs').unlinkSync(f)\"", "node -e \"fs.copyFileSync('Z:/Temp/a.db', '<db>')\"", "@'\nimport os\nos.remove(r'<db>')\n'@ | python -", "[IO.File]::Delete('<db>')", "python -c \"import os; os.replace('Z:/Temp/a.db', '<db>')\"",
];
const READS = [
  "ls -la <db>*", "cat <db> | wc -c", "cp <db> Z:/Temp/try/", "cp <db> <db>-wal Z:/Temp/try/", "Copy-Item <db> Z:/Temp/try/x.db", "robocopy Z:/x Z:/Temp/y pas.db", "sha256sum <db>", "rm Z:/Temp/x # <db>", "Get-Item <db> | Select-Object Length", "Remove-Item <db> -WhatIf",
  "sqlite3 -readonly <db> 'select 1'", "sqlite3 <db> 'select * from t'", "sqlite3 <db> .schema", "sqlite3 'file:<db>?mode=ro' 'select 1'", "sqlite3 <db> '.backup Z:/Temp/x.db'", "sqlite3 <db> \"vacuum into 'Z:/Temp/x.db'\"", "echo 'select 1' | sqlite3 -readonly <db>",
  "python -c \"import sqlite3; print(sqlite3.connect('file:<db>?mode=ro', uri=True).execute('select 1').fetchall())\"", "python -c \"import sqlite3; print(sqlite3.connect('<db>').execute('select 1').fetchall())\"", "python -c \"print(len(open('<db>', 'rb').read()))\"",
  "node -e \"const db = new DatabaseSync('<db>', { readOnly: true }); console.log(db.prepare('select 1').get())\"", "node Z:/x/report.mjs <db>", "git commit -m 'rm <db> is refused; delete from t'", "grep -rn 'delete from' Z:/x --include=<db>",
  "python - <<'E'\ns = open('Z:/x/a.ts').read().replace('b', '<db>')\nopen('Z:/x/a.ts', 'w').write(s)\nE",
  // A copy is made and changed in one go.
  "python - <<'E'\nimport shutil, sqlite3\nshutil.copy('<db>', 'Z:/Temp/try/c.db')\nc = sqlite3.connect('Z:/Temp/try/c.db')\nc.execute('delete from t')\nc.commit()\nE", "node -e \"const live = '<db>'; fs.copyFileSync(live, 'Z:/Temp/c.db'); new DatabaseSync('Z:/Temp/c.db').exec('drop table t')\"", "cp <db> Z:/Temp/c.db && sqlite3 Z:/Temp/c.db 'delete from t' && rm Z:/Temp/c.db",
];

describe("live data and commands", () => {
  for (const command of WRITES) it(`refuses ${JSON.stringify(command)}`, () => {
    const here = (db) => command.replaceAll("<db>", db);
    for (const db of DATABASES) assert.equal(refuses(here(db)), true, db);
    assert.equal(refuses(here(COPY)), false, "a copy");
  });
  for (const command of READS) it(`allows ${JSON.stringify(command)}`, () => {
    for (const db of DATABASES) assert.equal(refuses(command.replaceAll("<db>", db)), false, db);
  });
  it("goes by the folder a command runs in, variables and home", () => {
    const folder = path.posix.dirname(PAS);
    for (const command of [`cd ${folder} && rm pas.db-wal`, `cd ${folder}; python -c "import os; os.remove('pas.db')"`, `pushd ${folder}; Remove-Item *.db`, "rm ~/.paseo/paseo.db", "rm $HOME/.paseo/paseo.db", "Remove-Item $env:USERPROFILE\\.paseo\\paseo.db",
      `cp Z:/Temp/try/pas.db ${folder}/`, `cp Z:/Temp/try/* ${folder}`, `robocopy Z:\\Temp\\try ${folder} pas.db`]) assert.equal(refuses(command), true, command);
    assert.equal(refuses("rm pas.db", folder), true);
    assert.equal(refuses("rm pas.db"), false);
  });
  it("counts the folders that hold them when they are deleted or moved, and only then", () => {
    for (const command of [`rm -rf ${HOME}/plugin-data/pas`, `Remove-Item -Recurse ${HOME}`, `rm -rf ${HOME}/plugin-data/*`, `mv ${HOME}/plugin-data/atom Z:/Temp/`, "rm -rf Z:/Work/backups", "rmdir /s /q Z:\\Work\\tools\\usage-ledger", `ls ${path.posix.dirname(PAS)} | Remove-Item`]) assert.equal(refuses(command), true, command);
    for (const command of [`rm -rf ${HOME}/plugin-data/model-router/x`, `mkdir -p ${HOME}/plugin-data/pas`, `cp a.json ${HOME}/plugin-data/pas/`, `rm ${HOME}/plugin-data/pas/*.log`, `Get-ChildItem ${HOME} -Filter *.log | Remove-Item`, "rm -rf Z:/Temp/try", "rm -rf node_modules dist"]) assert.equal(refuses(command), false, command);
  });
  it("lets Git read the backup and no more", () => {
    for (const does of ["log --oneline -5", "show HEAD:knowledge.sql", "diff HEAD~1", "status", "branch -a", "branch", "config --get atom.backup", "remote -v", "stash list", "reflog"]) for (const command of [`git -C ${REPO} ${does}`, `cd ${REPO} && git ${does}`]) assert.equal(refuses(command), false, command);
    for (const does of ["reset --hard HEAD~1", "commit -am x", "add .", "checkout HEAD~1 -- knowledge.sql", "clean -fd", "gc --prune=now", "push origin main", "branch -D main", "branch new", "config user.name x", "rebase main", "stash", "remote add o url", "update-ref -d HEAD", "reflog expire --all"]) {
      for (const command of [`git -C ${REPO} ${does}`, `cd ${REPO} && git ${does}`, `git --git-dir=${REPO}/.git ${does}`]) assert.equal(refuses(command), true, command);
      for (const command of [`git -C Z:/Temp/clone ${does}`, `git ${does}`]) assert.equal(refuses(command), false, command);
    }
    for (const command of [`rm -rf ${REPO}/.git`, `echo x > ${REPO}/knowledge.sql`, `cd ${REPO} && rm knowledge.sql`]) assert.equal(refuses(command), true, command);
    for (const command of [`git clone ${REPO} Z:/Temp/clone`, `cat ${REPO}/knowledge.sql > Z:/Temp/k.sql`]) assert.equal(refuses(command), false, command);
  });
  it("answers in time to long text", () => {
    const start = performance.now();
    for (const text of ["a".repeat(200_000), `python -c "${"f('pas.db', ".repeat(5_000)}"`, `python -c "${"(".repeat(20_000)}pas.db"`, "x=1 ".repeat(20_000), `python -c "p='${PAS}'\n${"p ".repeat(10_000)}"`]) refuses(text);
    assert.ok(performance.now() - start < 3000);
  });
});

describe("the hook, as each provider starts it", { concurrency: 6 }, () => {
  const BASE = fileURLToPath(new URL("../.tmp", import.meta.url));
  mkdirSync(BASE, { recursive: true });
  const dir = mkdtempSync(path.join(BASE, "live-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  // A home whose .paseo is a junction, as the user's own is.
  const [home, target] = [path.join(dir, "home"), path.join(dir, "disk")];
  mkdirSync(home);
  mkdirSync(path.join(target, "plugin-data", "pas"), { recursive: true });
  symlinkSync(target, path.join(home, ".paseo"), "junction");
  const { MODEL_ROUTER_SEAL: _, PAS_QUESTION_SCOPE: __, ...inherited } = process.env;
  const ask = (provider, call, more = {}) => new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [fileURLToPath(new URL("./pre-tool-use.mjs", import.meta.url)), provider], { env: { ...inherited, USERPROFILE: home, HOME: home, ...more } }, (err, stdout, stderr) => {
      if (err || stderr) return reject(err ?? new Error(stderr));
      const answer = stdout.trim() ? JSON.parse(stdout) : {};
      resolve(answer.reason ?? answer.hookSpecificOutput?.permissionDecisionReason ?? null);
    });
    child.stdin.end(JSON.stringify(call));
  });
  const shell = {
    claude: (command) => bash(command), codex: (command) => ({ tool_name: "Bash", tool_input: { command: ["pwsh", "-Command", command] } }), antigravity: (CommandLine) => ({ toolCall: { name: "run_command", args: { CommandLine } } }),
  };
  for (const [provider, call] of Object.entries(shell)) it(provider, async () => {
    for (const root of [path.join(home, ".paseo"), target]) {
      for (const name of ["paseo.db", "plugin-data/pas/pas.db", "plugin-data/pas/pas.db-wal", "plugin-data/atom/knowledge.db-shm"])
        assert.match(await ask(provider, call(`rm ${path.join(root, name)}`)), /^\[live-data\] .*knowledge_\*.*pas_work.*Z:\\Temp/, name);
      assert.equal(await ask(provider, call(`cp ${path.join(root, "paseo.db")} ${path.join(dir, "copy.db")}`)), null);
    }
    assert.equal(await ask(provider, call(`rm ${path.join(dir, "copy.db")}`)), null);
  });
  it("another place for the backup and the ledger", async () => {
    const env = { ATOM_BACKUP_REPO: path.join(dir, "git"), PAS_USAGE_LEDGER: path.join(dir, "l.db") };
    for (const file_path of [path.join(dir, "git", "x"), path.join(dir, "l.db-wal"), `${REPO}/x`]) assert.match(await ask("claude", file("Write", { file_path }), env), /live-data/);
    assert.equal(await ask("claude", file("Write", { file_path: path.join(dir, "git", "x") })), null);
  });
  it("a sealed session of the queue writes its result file and nothing else", async () => {
    const env = { MODEL_ROUTER_SEAL: "1", MODEL_ROUTER_SEAL_RESULT: "run1/a.result.json" };
    const patch = (...files) => ({ cwd: dir, tool_name: "apply_patch", tool_input: { command: files.map((name) => `*** Add File: ${name}\n+x`).join("\n") } });
    for (const [provider, call] of [["claude", file("Write", { file_path: path.join(dir, "run1", "a.result.json") })], ["codex", patch("run1/a.result.json")], ["antigravity", { toolCall: { name: "write_to_file", args: { TargetFile: path.join(dir, "run1", "a.result.json") } } }]]) {
      assert.equal(await ask(provider, call, env), null);
      assert.match(await ask(provider, call, { MODEL_ROUTER_SEAL: "1" }), /orche-seal/);
    }
    for (const [provider, call] of [["claude", file("Write", { file_path: path.join(dir, "run1", "b.result.json") })], ["codex", patch("run1/a.result.json", "x.ts")], ["claude", bash("echo x > run1/a.result.json")]]) assert.match(await ask(provider, call, env), /orche-seal/);
  });
});
