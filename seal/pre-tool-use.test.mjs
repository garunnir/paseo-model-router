// The script as the providers start it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { bootWrite } from "./boot-drive.mjs";

const SCRIPT = fileURLToPath(new URL("./pre-tool-use.mjs", import.meta.url));

const BASE = fileURLToPath(new URL("../.tmp", import.meta.url));
mkdirSync(BASE, { recursive: true });
const dir = mkdtempSync(path.join(BASE, "hook-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** What it answers: null = nothing against the call. */
function ask(provider, input, mark = "1", more = {}) {
  const { MODEL_ROUTER_SEAL: _, PAS_QUESTION_SCOPE: __, ...inherited } = process.env;
  const env = { ...inherited, ...more };
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [SCRIPT, provider], { env: mark === null ? env : { ...env, MODEL_ROUTER_SEAL: mark } }, (err, stdout, stderr) => {
      if (err || stderr) return reject(err ?? new Error(stderr));
      const answer = stdout.trim() ? JSON.parse(stdout) : null;
      if (provider === "antigravity") return resolve(answer.decision === "deny" ? answer.reason : (assert.deepEqual(answer, {}), null));
      if (!answer) return resolve(null);
      assert.deepEqual([answer.hookSpecificOutput.hookEventName, answer.hookSpecificOutput.permissionDecision], ["PreToolUse", "deny"]);
      resolve(answer.hookSpecificOutput.permissionDecisionReason);
    });
    child.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
  });
}
const call = (tool_name) => ({ tool_name, tool_input: { command: "git show main:a.md" } });
const agy = (name, args = {}) => ({ toolCall: { name, args } });
const agyMcp = (ServerName, ToolName) => agy("call_mcp_tool", { ServerName, ToolName });

describe("boot drive writes without a seal or PAS scope", { concurrency: 6 }, () => {
  const c = "C:\\temp-test\\foo.txt";
  const z = "Z:\\Work\\foo.txt";
  const junction = path.join(homedir(), ".paseo");
  const onZ = /^c:/i.test(junction) && existsSync(junction) && /^z:/i.test(realpathSync.native(junction));
  const input = (tool_name, tool_input) => ({ tool_name, tool_input });
  const denies = async (provider, payload) => assert.match(await ask(provider, payload, null), /C:.*boot drive.*Z:/);
  for (const [name, key] of [["Write", "file_path"], ["Edit", "file_path"], ["NotebookEdit", "notebook_path"],
    ["write_file", "path"], ["edit_file", "file_path"]]) {
    it(name, () => denies("claude", input(name, { [key]: c })));
  }
  for (const name of ["write_to_file", "replace_file_content", "multi_replace_file_content"]) {
    it(name, () => denies("antigravity", agy(name, { TargetFile: c })));
  }
  for (const name of ["write_file", "edit_file"]) {
    it(name + " as agy 1.6.6 sends it", async () => {
      await denies("antigravity", { cwd: "Z:\\Work", ...agy(name, { Path: c, Content: "x" }) });
      assert.equal(await ask("antigravity", { cwd: "Z:\\Work", ...agy(name, { Path: z, Target: c, Replacement: c }) }, null), null);
    });
  }
  for (const header of ["Add File", "Update File", "Delete File", "Move to"]) {
    it(header, () => denies("codex", input("apply_patch", { command: "*** Begin Patch\r\n*** Update File: " + z + "\r\n*** " + header + ": " + c + "\r\n*** End Patch" })));
  }
  it("uses the call cwd and checks only patch headers", async () => {
    await denies("codex", { cwd: "C:\\temp-test", ...input("apply_patch", { input: "*** Add File: foo.txt" }) });
    assert.equal(await ask("codex", input("apply_patch", "*** Add File: " + z + "\n+*** Move to: " + c), null), null);
  });
  it("allows new descendants of a real junction to Z", { skip: !onZ }, async () => {
    assert.equal(await ask("claude", input("Write", { file_path: junction + "\\new\\child" }), null), null);
  });
  it("allows only descendants of temp folders", async () => {
    const env = { TEMP: "C:\\scratch", TMP: "C:\\other" };
    for (const file_path of [z, "C:\\scratch\\a", "c:/OTHER/a", "%TEMP%\\foo", tmpdir() + "\\foo"])
      assert.equal(await ask("claude", input("Edit", { file_path }), null, env), null);
    assert.match(await ask("claude", input("Write", { file_path: "C:\\scratch2\\a" }), null, env), /boot-drive/);
  });
  for (const command of [
    'powershell -Command "mkdir C:/test"', "New-Item -ItemType Directory C:/test", "Out-File -Encoding UTF8 C:/test",
    'echo x >"C:\\test folder\\x"', "echo x >>" + c, "x | Out-File -FilePath " + c, "Set-Content -Path " + c + " x",
    "Add-Content " + c + " x", "x | tee " + c, "New-Item -ItemType File -Path " + c, "mkdir C:/test", "md /c/test",
    "Copy-Item -Destination " + c + " -Path " + z, "cp " + z + " " + c, "copy " + z + " " + c + " /Y",
    "robocopy Z:\\Work C:\\test *.txt", "Move-Item " + z + " " + c, "mv " + z + " " + c, "move " + z + " " + c,
    "Invoke-WebRequest url -OutFile " + c, "curl -o " + c + " url", "git clone repo C:\\test",
    "git worktree add -b topic C:\\test main", "Expand-Archive a.zip -DestinationPath C:\\test", "tar -xf a.tar -C C:\\test",
  ]) it(command, () => denies("claude", input("PowerShell", { command })));
  for (const name of ["Bash", "shell", "shell_command", "local_shell", "exec_command"]) {
    it(name, () => denies("codex", input(name, name === "exec_command" ? { cmd: "mkdir " + c } : { command: ["pwsh", "-Command", "mkdir " + c] })));
  }
  it("run_command", () => denies("antigravity", agy("run_command", { CommandLine: "mkdir " + c })));
  for (const command of ["cat " + c, "Get-Content " + c + " | Out-File " + z, "cp " + c + " " + z,
    "C:\\Windows\\System32\\where.exe node", '& "C:\\Program Files\\tool.exe" ' + c, 'echo "x > ' + c + '"', "git clone C:\\repo Z:\\copy"])
    it(command, async () => assert.equal(await ask("claude", input("Bash", { command }), null), null));
  const at = (command, cwd = "Z:\\Work") => ({ cwd, ...input("Bash", { command }) });
  const env = { TEMP: "Z:\\Temp", TMP: "Z:\\Temp", LOCALAPPDATA: "C:\\local" };
  for (const command of ["cd C:/temp-test && echo x > foo", "Set-Location C:\\temp-test; mkdir foo", "git -C C:\\repo worktree add ../foo",
    'cat > "$LOCALAPPDATA/a" <<E\nhi\nE', "mkdir $env:LOCALAPPDATA\\a", "if (!(Test-Path C:\\x)) { New-Item C:\\x }", "if [ ! -d C:/x ]; then mkdir C:/x; fi",
    "$null = New-Item C:\\x", "curl -sSLo C:\\x url", "Copy-Item Z:\\a C:\\b -ErrorAction Stop", "cp a \\\n C:/x", "cat > Z:/a <<E\nhi\nE\nmkdir C:/x",
    "apply_patch <<'E'\n*** Begin Patch\n*** Add File: C:\\x\n+a\n*** End Patch\nE",
  ]) it(`refuses ${JSON.stringify(command)}`, async () => assert.match(await ask("claude", at(command), null, env), /boot-drive/));
  for (const [command, cwd] of [["cd Z:/Work && mkdir foo", "C:\\temp-test"], ["cd - && mkdir foo"], ["cd $there && mkdir foo", "C:\\temp-test"], ["Set-Content $path x"],
    ["cat > Z:/a.md <<'E'\nmkdir C:\\x\nE"], ["echo x > /tmp/a", "C:\\temp-test"], ["ls 2>/dev/stderr", "C:\\temp-test"], ["ls 2>&1 | tail -5", "C:\\temp-test"],
  ]) it(`allows ${JSON.stringify(command)}`, async () => assert.equal(await ask("claude", at(command, cwd), null, env), null));
  // Several targets, options with a value before the target, runs that only list, and what follows the target.
  for (const command of [
    "echo x | tee Z:/Work/a.txt C:/temp-test/b.txt",
    "echo x | tee -a C:/t/b Z:/a",
    "git clone --config core.autocrlf=false https://example.org/repo.git C:/temp-test/repo",
    "git clone -c a=b -j 4 --filter blob:none url C:/x",
    "git clone --config user.name=\"A B\" url C:/x",
    "git clone --separate-git-dir C:/g url Z:/x",
    "git worktree add --lock --reason why C:/x main",
    "robocopy Z:\\Work C:\\temp-test /E",
    "robocopy /E Z:\\Work C:\\temp-test",
    "robocopy Z:\\Work C:\\temp-test /LOG:Z:\\l",
    "robocopy Z:\\Work Z:\\b /L /LOG:C:\\t\\l.txt",
    "robocopy Z:/Work C:/t //E",
    "xcopy Z:\\a C:\\b /Y",
    "cp Z:/a C:/x 2>&1",
    "cp Z:/a C:/x 2>/dev/null",
    "git clone url C:/x 2>&1 | tail -3",
    "ls 2>C:/err",
    "curl -o Z:/a u1 -o C:/b u2",
    "wget --output-document=C:/x url",
    "cp --target-directory=C:/x Z:/a",
    "echo x > C:/\"a b\"/c",
    "cmd //c \"mkdir C:\\x\"",
  ]) it(`refuses ${JSON.stringify(command)}`, async () => assert.match(await ask("claude", at(command), null, env), /boot-drive/));
  for (const command of [
    "echo x | tee Z:/a Z:/b",
    "git clone --reference C:/ref -c a=b url Z:/x",
    "git clone --template C:/t url",
    "robocopy Z:\\Work C:\\temp-test /L",
    "robocopy /l /E Z:\\Work C:\\temp-test",
    "robocopy C:\\src Z:\\b /MIR",
    "xcopy Z:\\a C:\\b /L",
    "cp C:/a Z:/x 2>&1",
    "ls C:/ 2>Z:/err",
    "New-Item C:\\x -WhatIf",
  ]) it(`allows ${JSON.stringify(command)}`, async () => assert.equal(await ask("claude", at(command), null, env), null));
  describe("pushd without a folder stays in PowerShell and changes places in Bash", () => {
    const home = "C:/temp-test";
    const cToZ = `cd ${home}; pushd Z:/Work; pushd; 'x' > foo.txt`;
    const zToC = `cd Z:/Work; pushd ${home}; pushd; 'x' > foo.txt`;
    const powerShell = { claude: (command) => input("PowerShell", { command }), codex: (command) => input("Bash", { command }), antigravity: (CommandLine) => agy("run_command", { CommandLine }) };
    for (const [provider, call] of Object.entries(powerShell)) it(`${provider}, PowerShell`, async () => {
      assert.match(await ask(provider, call(zToC), null), /boot-drive/);
      assert.equal(await ask(provider, call(cToZ), null), null);
    });
    it("claude, Bash", async () => {
      assert.match(await ask("claude", at(cToZ), null), /boot-drive/);
      assert.equal(await ask("claude", at(zToC), null), null);
    });
    it("goes by the shell a command starts", async () => {
      assert.match(await ask("claude", at(`powershell -Command "${zToC}"`), null), /boot-drive/);
      assert.equal(await ask("claude", at(`powershell -Command "${cToZ}"`), null), null);
      assert.match(await ask("codex", input("Bash", { command: ["bash", "-lc", cToZ] }), null), /boot-drive/);
      assert.equal(await ask("codex", input("Bash", { command: ["bash", "-lc", zToC] }), null), null);
    });
  });
  for (const name of ["Read", "read_file", "Grep", "Glob"])
    it(name, async () => assert.equal(await ask("claude", input(name, { file_path: c }), null), null));
});

describe("every way a command names where it writes", () => {
  // "@" is the destination: on C: refused, on Z: allowed.
  const SPELLINGS = [
    "git clone --separate-git-dir=@ url Z:/w", "git clone --separate-git-dir @ url Z:/w", "git clone url @", "git clone --depth=1 url @", "git clone -bmain url @",
    "git --no-pager clone url @", "git --git-dir Z:/g worktree add @", "git worktree add -bnew @ main",
    "curl.exe -o@ url", "curl -o @ url", "curl -sSLo@ url", "curl --output @ url", "curl --output=@ url", "curl -o Z:/a u -o@ v", "curl -O --output-dir @ url",
    "curl -D@ url", "curl -c @ url", "curl --dump-header @ url", "wget -O@ url", "wget -qO @ url", "wget --output-document=@ url", "wget -P@ url", "wget --directory-prefix=@ url",
    "iwr url -OutFile @", "iwr url -OutFile:@", "Invoke-WebRequest url -OutF @",
    "cp -t@ Z:/a", "cp -rt @ Z:/a", "cp -T Z:/a @", "mv --target-directory=@ Z:/a", "cp --target-directory @ Z:/a",
    "Copy-Item -Destination:@ -Path Z:/a", "Copy-Item -Dest @ -Path Z:/a", "Move-Item -Path Z:/a -Destination @ -Force",
    "tar -xf a.tar -C@", "tar -xf a.tar -C @", "tar xzf a.tar -C @", "tar -xf a.tar --directory=@", "tar -xf a.tar --directory @",
    "tar -czf @ dir", "tar czf @ dir", "tar -cf@ dir", "tar -c --file=@ dir",
    "Out-File -FilePath:@", "x | tee -FilePath:@", "tee --append Z:/a @", "Set-Content -Path:@ x", "Set-Content -LiteralPath @ x", "Set-Content -Path Z:/a,@ x", "New-Item -Path Z:/a, @",
    "mkdir -Path:@", "mkdir -p Z:/a @", "Expand-Archive a.zip -DestinationPath:@", "Expand-Archive a.zip -Dest @", "robocopy Z:/a Z:/b /LOG+:@",
  ];
  // Reads of C:, whatever the spelling.
  const READS = ["git clone --reference=C:/r url Z:/w", "git clone --template=C:/t --recurse-submodules=C:/x url Z:/w", "curl -HoC:/x url", "curl -TC:/x url", "curl -o- url", "curl -D - url", "wget -qO- url",
    "tar -C C:/src -czf Z:/a.tar .", "tar -CC:/src -cf - .", "tar -tf C:/a.tar", "tar -xfC:/a.tar -C Z:/x", "cp -tZ:/x C:/a", "cp -T C:/a Z:/b", "Copy-Item -Path:C:/a -Destination:Z:/b", "git -C C:/r --no-pager log"];
  const writes = (command, cwd = "Z:\\Work") => bootWrite({ cwd, tool_name: "Bash", tool_input: { command } });
  for (const spelling of SPELLINGS) it(spelling, () => {
    assert.equal(writes(spelling.replaceAll("@", "C:/temp-test/x")), true, "on C:");
    assert.equal(writes(spelling.replaceAll("@", "Z:/Work/x")), false, "on Z:");
  });
  for (const command of READS) it(`only reads C: ${command}`, () => assert.equal(writes(command), false));
  // "%" is the destination: on C: refused, on Z: allowed.
  const TARGETS = [
    "Out-File -InputObject hello %", "Out-File % -InputObject hello", "Out-File -InputO hello %", "Out-File -Encoding utf8 -Width 80 %", "Set-Content -Value hello %", "Set-Content -Value (Get-Content Z:/a | sort) %",
    "Add-Content -Stream s -Value hello %", "Tee-Object -InputObject hello %", "New-Item -Value hello -ItemType File %", "New-Item -ErrorAction Stop %", "Copy-Item % -Path Z:/a", "Copy-Item -Path Z:/a %", "Copy-Item Z:/a % -Credential me",
    "Move-Item -LiteralPath Z:/a %", "Expand-Archive -Path a.zip %", "Expand-Archive a.zip %",
    "cp Z:/a % # backup", "cp Z:/a % #", "mkdir % # it's new", "ls # note \\\nmkdir %", "<# old > Z:/n #> mkdir %", "# first\nmkdir %", "ls;# x\nmkdir %", "echo a#b > %", "echo '# x' > %",
    "cp Z:/a % *> Z:/log", "cp Z:/a % &> Z:/log", "echo x >| %", "cp Z:/a 2>&1 %", "tee % < Z:/in", "echo $(mkdir %)", "if mkdir %; then ls; fi", "cp Z:/a \\\n  %",
  ];
  // Touch C: only to read it, or only name it.
  const HARMLESS = [
    "Out-File -InputObject C:/text Z:/Work/foo.txt", "Out-File Z:/x -InputObject C:/text", "Set-Content -Value C:/text Z:/x", "Set-Content Z:/x C:/text", "New-Item -Value C:/text Z:/x", "New-Item Z:/x -Target C:/a -ItemType Junction", "Copy-Item Z:/b -Path C:/a", "Copy-Item -LiteralPath C:/a Z:/b",
    "Expand-Archive -Path C:/a.zip Z:/b", "cat Z:/Work/a.txt # > C:/temp-test/b.txt", "cp C:/a Z:/b # C:/c", "ls # mkdir C:/x; cp a C:/y", "<# mkdir C:/x\n> C:/y #> ls", "ls Z:/ # it's > C:/x",
    "tee Z:/a < C:/in", "cp Z:/a Z:/b < C:/in", "touch -r C:/ref Z:/x", "Set-Content Z:/x @'\nit's > C:/x\nmkdir C:/y\n'@", "cat <<< C:/x",
  ];
  for (const command of TARGETS) it(command, () => {
    assert.equal(writes(command.replaceAll("%", "C:/temp-test/x")), true, "on C:");
    assert.equal(writes(command.replaceAll("%", "Z:/Work/x")), false, "on Z:");
  });
  for (const command of HARMLESS) it(`leaves alone ${command}`, () => assert.equal(writes(command), false));
  it("tells shell syntax from commands", () => {
    for (const command of ["cp -pa Z:/a C:/x", "mkdir -pv C:/x", "(cd C:/x && mkdir foo)", "X=$(mkdir C:/x)", 'echo "$(mkdir C:/x)"', "[void](New-Item C:\\x)", "case $x in a) mkdir C:/x;; esac", "cd Z:\\a\\\nmkdir C:\\x"])
      assert.equal(writes(command), true, command);
    for (const command of ["(cd C:/x && ls); mkdir foo", 'echo "text (mkdir C:/x)"', "echo '$(mkdir C:/x)'", "git commit -m \"$(cat <<'E'\nit's > C:/x (a\nE\n)\"", "curl https://a.b/c#d -o Z:/x"])
      assert.equal(writes(command), false, command);
  });
  for (const [refused, command] of [
    [true, "echo \"say \\\"hi\\\"\" > C:/x"],
    [true, "echo \"a \\\" b\" && mkdir C:/x"],
    [true, "bash -c \"mkdir \\\"C:/a b\\\"\""],
    [true, "powershell -Command \"New-Item \\\"C:\\x\\\"\""],
    [true, "Copy-Item Z:\\a \"C:\\dir\\\""],
    [true, "Copy-Item \"Z:\\a\\\" \"C:\\dir\\\" -Force"],
    [true, "echo \"a `\" b\" > C:/x"],
    [true, "cp \"Z:\\a b\\\" C:/x"],
    [true, "Copy-Item \".\\dir\\\" C:\\x"],
    [false, "echo \"say \\\"hi\\\" > C:/x\""],
    [false, "git commit -m \"use \\\"cp a C:/x\\\"; mkdir C:/y\""],
    [false, "node -e \"console.log(\\\"a\\\"); // > C:/x\""],
    [false, "echo \"a `\" > C:/x\""],
    [false, "Copy-Item \"C:\\dir\\\" \"Z:\\b\\\""],
    [false, "grep \"\\\"C:/x\\\" > C:/y\" Z:/a"],
    [true, "sed -i s/a/b/ C:/x"],
    [true, "sed -i.bak 's/a/b/' Z:/a C:/x"],
    [true, "sed -i -e s/a/b/ -e s/c/d/ C:/x"],
    [true, "sed -E --in-place=.b --expression=s/a/b/ C:/x"],
    [true, "sed -ni p C:/x"],
    [true, "cd C:/t && sed -i s/a/b/ x"],
    [false, "sed s/a/b/ C:/x"],
    [false, "sed -n '1,5p' C:/x > Z:/o"],
    [false, "sed -i 's#C:/a#C:/b#' Z:/x"],
    [false, "sed -i -e C:/a -e s/a/b/ Z:/x"],
    [false, "sed -i -f C:/s.sed Z:/x"],
  ]) it(`${refused ? "refuses" : "allows"} ${command}`, () => assert.equal(writes(command), refused));
  it("answers in time to text that never closes", () => {
    const start = performance.now();
    for (const text of ['"', '"\\', '("\\"', '"C:\\', 'a"b\\" ', "(", "$(a '", '"$(', '"$(a" ', '"$(")" ']) writes(text.repeat(20_000));
    assert.ok(performance.now() - start < 3000);
  });
  // Values stuck to a short option, apart from it, or after a name cut short.
  for (const command of [
    "sed -i -e's/a/b/' %",
    "sed -i -fscript.sed %",
    "sed -i -es/a/b/ -e s/c/d/ %",
    "sed -ne's/a/b/p' -i %",
    "sed -i -nf s.sed %",
    "sed -i --expression='s/a/b/' %",
    "sed -i --file=s.sed %",
    "sed -i --expr=s/a/b/ %",
    "sed --in-pl s/a/b/ %",
    "sed -ie s/a/b/ %",
    "sed -Ei.bak s/a/b/ %",
    "sed -l 5 -i s/a/b/ %",
    "sed -i --line-length 5 s/a/b/ %",
    "sed -i -b s/a/b/ %",
    "sed -i -- s/a/b/ %",
    "sed -i s/a/b/ % -s",
    "sed -i % -e s/a/b/",
    "sed -i -e s/a/b/ Z:/a %",
    "cp Z:/a % -S .bak",
    "cp -bS .bak Z:/a %",
    "cp Z:/a % --suffix .bak",
    "mv -S.bak Z:/a %",
    "cp --target-dir=% Z:/a",
    "mkdir -m 755 %",
    "mkdir -pm755 %",
    "mkdir --mode 755 %",
    "touch -d 2020-01-01 %",
    "touch -dnow %",
    "touch -t 202001010000 %",
    "touch -r C:/ref %",
    "touch --date=now %",
    "tar -xf a.tar --dir=%",
  ]) it(command, () => {
    assert.equal(writes(command.replaceAll("%", "C:/temp-test/x")), true, "on C:");
    assert.equal(writes(command.replaceAll("%", "Z:/Work/x")), false, "on Z:");
  });
  for (const command of [
    "sed -e's/a/b/' C:/x",
    "sed -i -e's#C:/a#C:/b#' Z:/x",
    "sed -i -fC:/s.sed Z:/x",
    "sed -i --file C:/s.sed Z:/x",
    "sed -nf C:/s.sed C:/x",
    "touch -rC:/ref Z:/x",
    "touch --reference C:/ref Z:/x",
    "curl --cookie C:/jar -o Z:/x url",
    "cp C:/a Z:/b -S .bak",
  ]) it(`only reads C: ${command}`, () => assert.equal(writes(command), false));
  for (const command of [
    "mkdir -m 755 Z:/x",
    "cp C:/a Z:/b -S .bak",
    "touch -d now Z:/x",
    "sed -i -es/a/b/ Z:/x",
    "sed -i s/a/b/ Z:/x",
  ]) it(`run on C:, writes to Z: ${command}`, () => assert.equal(writes(command, "C:\\t"), false));
  // Paths that look like switches, text in quotes that looks like syntax, and blocks that begin without a space.
  for (const command of [
    "cp -r /etc <to>",
    "cp /etc /usr <to>",
    "cp -r /c <to>",
    "mv /tmp <to>",
    "cp -a /z <to>",
    "robocopy /etc <to>",
    "copy Z:\\a <to> /Y",
    "copy /Y Z:\\a <to>",
    "xcopy Z:\\a <to> /E /I /EXCLUDE:Z:\\l",
    "xcopy //E //Y Z:/a <to>",
    "move /-Y Z:\\a <to>",
    "robocopy Z:\\a <to> /MIR /R:1 /W:1 /MT:8 /XD x",
    "robocopy Z:\\a Z:\\b /SAVE:<to>",
    "Set-Content -Path <to> -Value '-WhatIf'",
    "Set-Content <to> '-WhatIf'",
    "Set-Content -Value \"-WhatIf\" -Path <to>",
    "Add-Content <to> -Value '-wi'",
    "New-Item <to> -Value '-WhatIf'",
    "'-WhatIf' | Out-File <to>",
    "Out-File <to> -InputObject '-WhatIf'",
    "Set-Content <to> -Value a, '-WhatIf'",
    "Set-Content <to> x -WhatIf:$false",
    "Set-Content -Value '-Path' <to>",
    "Set-Content -Value '-Path' -LiteralPath <to>",
    "Set-Content -Value 'a,' <to>",
    "Out-File -InputObject 'a,' <to>",
    "touch <to> -WhatIf",
    "curl -o <to> -H -WhatIf url",
    "powershell -Command \"Set-Content <to> '-WhatIf'\"",
    "foreach($f in $x){Copy-Item $f <to>}",
    "if(!(Test-Path Z:/q)){mkdir <to>}",
    "ls | %{cp $_ <to>}",
    "try{New-Item <to>}catch{}",
    "foreach ($f in $x) {Copy-Item $f <to>}",
  ]) it(command, () => {
    assert.equal(writes(command.replaceAll("<to>", "C:/temp-test/x")), true, "on C:");
    assert.equal(writes(command.replaceAll("<to>", "Z:/Work/x")), false, "on Z:");
  });
  for (const command of [
    "Set-Content -Path C:/x -Value a -WhatIf",
    "New-Item C:/x -WhatIf:$true",
    "Copy-Item Z:/a C:/x -WhatIf",
    "mkdir C:/x -wi",
    "xcopy Z:\\a C:\\b /L",
    "robocopy Z:\\a C:\\b /L",
    "cp /etc/hosts Z:/x",
    "cp -r /usr Z:/x",
    "mkdir -p {a,b}",
    "git show HEAD@{1}",
    "cat /etc/hosts /usr/x",
    "Set-Content Z:/x 'mkdir C:/y, '",
  ]) it(`writes nothing to C: ${command}`, () => assert.equal(writes(command), false));
  // Parameters by alias and cut short, folders that are left and returned to, and programs that run another.
  for (const command of [
    "Set-Content -PSPath <to> -Value x",
    "Add-Content -PSPath:<to> x",
    "Out-File -PSPath <to> -InputObject x",
    "x | Tee-Object -PSPath <to>",
    "Set-Content -PSP <to> x",
    "Set-Content -Li <to> -Va x",
    "Set-Content -Pat <to> x",
    "Out-File -Fi <to>",
    "New-Item -F <to>",
    "New-Item -Pat <to> -It File",
    "New-Item -Type File -Pat <to>",
    "Copy-Item -PSPath Z:/a <to>",
    "Copy-Item -De <to> Z:/a",
    "Copy-Item Z:/a <to> -R -Fo",
    "Move-Item -PSPath Z:/a -Destination <to>",
    "Expand-Archive -PSPath a.zip <to>",
    "sc -PSPath <to> x",
    "mv -iv Z:/a <to>",
    "cp -Recurse Z:/a <to> -ea 0",
    "md -Force <to>",
    "Set-Location <to>; Push-Location Q:/w; Pop-Location; 'x' > foo.txt",
    "Push-Location <to>; 'x' > foo.txt",
    "pushd <to> && pushd Q:/w && popd && mkdir foo",
    "Push-Location -PSPath <to>; mkdir foo",
    "Set-Location -PSPath <to>; mkdir foo",
    "cd <to>; Push-Location Q:/w -StackName a; Push-Location Q:/v; Pop-Location -StackName a; mkdir foo",
    "cd <to> && cd Q:/w && cd - && touch foo",
    "pushd <to> && pushd Q:/w && pushd && mkdir foo",
    "cd <to>; Push-Location; cd Q:/w; Pop-Location; mkdir foo",
    "cd /d <to> && mkdir foo",
    "find Z:/a -name x -exec cp {} <to> \\;",
    "find Z:/a -type f -exec cp -t <to> {} +",
    "ls | xargs -I{} cp {} <to>",
    "ls | xargs -n 1 cp -t <to>",
    "timeout 60 curl -o <to> url",
    "timeout -k 5 60 git clone url <to>",
    "powershell -NoProfile mkdir <to>",
    "powershell -NoProfile -ExecutionPolicy Bypass \"mkdir <to>\"",
    "bash -ec 'mkdir <to>'",
    "cmd /k \"mkdir <to>\"",
  ]) it(command, () => {
    assert.equal(writes(command.replaceAll("<to>", "C:/temp-test/x")), true, "on C:");
    assert.equal(writes(command.replaceAll("<to>", "Z:/Work/x")), false, "on Z:");
  });
  for (const command of [
    "Set-Content -Value C:/text -PSPath Z:/x",
    "Copy-Item -PSPath C:/a Z:/x",
    "Push-Location C:/w; Pop-Location; mkdir foo",
    "pushd C:/w && popd && mkdir foo",
    "Pop-Location; mkdir foo",
    "find C:/a -name x -exec cp {} Z:/x \\;",
    "find C:/a -exec grep x {} +",
    "ls C:/ | xargs -I{} cp C:/{} Z:/x",
    "powershell -File C:/x.ps1",
    "timeout 5 ls C:/x",
    "Set-Location; mkdir foo",
    "cd C:/a; Get-Item x; Set-Location Z:/Work; mkdir foo",
  ]) it(`leaves C: as it is: ${command}`, () => assert.equal(writes(command), false));
  it("knows home and a bare drive", { skip: !/^c:/i.test(homedir()) }, () => {
    for (const command of ["cd && mkdir foo", "cd; touch x", "C:; mkdir foo"]) assert.equal(writes(command), true, command);
  });
  // Codex may give a command as a list, which no shell splits again.
  const runs = (command) => bootWrite({ cwd: "Z:\\Work", tool_name: "shell", tool_input: { command } });
  for (const command of [
    ["robocopy.exe", "Z:/Work/My Files", "<to>", "/E"],
    ["robocopy.exe", "Z:/Work/My Files", "Z:/My Out", "/E", "/LOG:<to>"],
    ["cp", "-r", "Z:/Work/a b", "<to>"],
    ["git", "clone", "url", "<to>"],
    ["pwsh", "-Command", "mkdir '<to>'"],
    ["powershell.exe", "-NoProfile", "-Command", "Copy-Item", "Z:/a", "<to>"],
    ["bash", "-lc", "cp 'Z:/a b' <to>"],
    ["cmd.exe", "/c", "mkdir <to>"],
    ["mkdir <to>"],
    ["C:\\Windows\\System32\\tar.exe", "-xf", "a b.tar", "-C", "<to>"],
  ]) it(`list ${JSON.stringify(command)}`, () => {
    assert.equal(runs(command.map((word) => word.replace("<to>", "C:/temp-test/x"))), true, "on C:");
    assert.equal(runs(command.map((word) => word.replace("<to>", "Z:/Work/x"))), false, "on Z:");
  });
  for (const command of [
    ["robocopy.exe", "C:/Work/My Files", "Z:/x", "/E"],
    ["echo", ">", "C:/x"],
    ["node", "-e", "a; mkdir C:/x"],
    ["robocopy.exe", "Z:/My Files", "C:/x", "/L"],
  ]) it(`list that writes nothing to C: ${JSON.stringify(command)}`, () => assert.equal(runs(command), false));
  // Quotes in parentheses, and commands in quotes.
  for (const command of [
    "(mkdir \"<to>\")",
    "(cd \"<to>\" && mkdir foo)",
    "( cd Q:/a; cp \"Z:/a b\" \"<to>\" ) > Z:/log",
    "x=\"$(cp Z:/a \"<to>\")\"",
    "echo \"a $(mkdir \"<to>\") b\"",
    "echo \"$(echo \"$(mkdir \"<to>\")\")\"",
    "$(cp \"Z:/a\" \"<to>\")",
    "if (Test-Path \"Z:/q r\") { New-Item \"<to>\" }",
    "(echo \"a \\\" b\" > <to>)",
    "echo \"$(echo \")\" )\" > <to>",
    "echo \"$(echo ')')\"; mkdir <to>",
    "echo \"x $(date) y\" > \"<to>\"",
    "foreach ($f in \"a\",\"b\") { Copy-Item \"$f\" \"<to>\" }",
    "& { mkdir \"<to>\" }",
    "git commit -m \"$(printf \"a (b\")\" && mkdir <to>",
  ]) it(command, () => {
    assert.equal(writes(command.replaceAll("<to>", "C:/temp-test/x")), true, "on C:");
    assert.equal(writes(command.replaceAll("<to>", "Z:/Work/x")), false, "on Z:");
  });
  for (const command of [
    "(cd \"$D\" && mkdir foo)",
    "(\ncd \"$D\"\necho x > base\n)",
    "echo \"$(ls \"C:/x y\")\" > Z:/o",
    "echo \"(mkdir C:/x)\"",
    "echo '$(mkdir \"C:/x\")'",
    "echo \"a (\" > Z:/x; ls C:/",
    "x=\"$(cat \"C:/a b\")\"; mkdir foo",
    "git commit -m \"it's > C:/x (a\"",
    "# \"$(mkdir C:/x)\"\nls",
  ]) it(`writes nothing to C: ${JSON.stringify(command)}`, () => assert.equal(writes(command), false));
  it("curl -O writes where it runs", () => {
    assert.deepEqual([writes("curl -LO url", "C:\\t"), writes("curl -LO url"), writes("curl -o- url", "C:\\t")], [true, false, false]);
  });
});

const REFUSED = [
  ...["Bash", "PowerShell", "Monitor", "mcp__paseo__create_terminal", "mcp__paseo__send_terminal_keys", "mcp__paseo__start_workspace_script", "mcp__paseo__update_agent", "mcp__paseo__browser_evaluate"].map((name) => ["claude", call(name), name]),
  ...["mcp__chrome-devtools__evaluate_script", "mcp__blender__execute_blender_code", "mcp__unity-mcp__script_eval", "mcp__unityMCP__x", "mcp__ai-game-developer__x"].map((name) => ["claude", call(name), name]),
  ...["Bash", "shell", "exec_command", "shell_command", "local_shell", "write_stdin", "mcp__unity_mcp__script_eval", "mcp__node_repl__js", "mcp__cua_repl__x"].map((name) => ["codex", call(name), name]),
  ...["Edit", "Write", "NotebookEdit"].map((name) => ["claude", call(name), name]),
  ["codex", call("apply_patch"), "apply_patch"],
  ...["run_command", "run_workflow", "write_to_file", "replace_file_content", "edit_file"].map((name) => ["antigravity", agy(name), name]),
  ...[["paseo", "create_terminal"], ["paseo_0a1b2c3d", "create_terminal"], ["blender_91e21b0c", "execute_blender_code"], ["chrome-devtools", "evaluate_script"]].map(([server, tool]) => ["antigravity", agyMcp(server, tool), tool]),
];
const PASSED = [
  ...["Read", "Grep", "mcp__paseo__pick_model", "mcp__paseo__list_terminals", "mcp__paseo__browser_snapshot", "mcp__chrome-devtools__list_pages", "mcp__other__create_terminal"].map((name) => ["claude", call(name)]),
  ["codex", call("mcp__paseo__read_file")],
  ["antigravity", agy("view_file")],
  ["antigravity", agyMcp("paseo", "create_agent")],
];
const UNREADABLE = [["claude", "{ broken"], ["claude", ""], ["codex", {}], ["antigravity", {}], ["antigravity", agy("call_mcp_tool")], ["antigravity", agyMcp("paseo")],
  ...["mcp__", "mcp__paseo", "mcp__paseo__", "mcp____create_terminal", "mcp__ __x"].map((name) => ["claude", call(name)]),
  ...[["", "x"], ["paseo", ""], [" ", "x"], [1, "x"], ["paseo", null], [["paseo"], "create_terminal"]].map(([server, tool]) => ["antigravity", agyMcp(server, tool)])];

describe("the hook of the seal", { concurrency: 8 }, () => {
  for (const [provider, input, name] of REFUSED) {
    it(`${provider} refuses ${name}`, async () => assert.ok((await ask(provider, input)).startsWith(`[orche-seal: ${name.replace(/^mcp__.+?__/, "")}] `)));
  }
  for (const [provider, input] of PASSED) it(`${provider} lets ${JSON.stringify(input).slice(0, 80)} pass`, async () => assert.equal(await ask(provider, input), null));
  for (const [provider, input] of UNREADABLE) {
    it(`${provider} refuses what it cannot read: ${JSON.stringify(input)}`, async () => assert.match(await ask(provider, input), /unreadable call/));
  }
  it("writes down what it judged where it is told to, and answers the same when it cannot", async () => {
    const log = path.join(dir, "hook.jsonl");
    for (const [name, mark] of [["Bash", "1"], ["Read", "1"], ["Bash", null]]) await ask("claude", call(name), mark, { MODEL_ROUTER_SEAL_LOG: log });
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line).refused), ["Bash", null]);
    assert.match(await ask("claude", call("Bash"), "1", { MODEL_ROUTER_SEAL_LOG: dir }), /orche-seal: Bash/);
  });
  it("says nothing in a session without the mark, whatever the call", async () => {
    for (const mark of [null, "", "0"]) {
      assert.deepEqual(await Promise.all([REFUSED[0], REFUSED.at(-1), ...UNREADABLE.slice(0, 4)].map(([provider, input]) => ask(provider, input, mark))), Array(6).fill(null));
    }
  });
});

describe("the wait for the user's answer", { concurrency: 8 }, () => {
  const file = path.join(dir, "pas.db");
  const db = new DatabaseSync(file);
  after(() => db.close());
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE pas_cards (id TEXT, number INTEGER, status TEXT, assignee_agent_id TEXT);
    CREATE TABLE pas_card_questions (card_id TEXT, answer TEXT, withdrawn_at INTEGER);
    INSERT INTO pas_cards VALUES ('a', 1, 'blocked', 'asks'), ('b', 2, 'running', 'works'), ('c', 3, 'on_hold', 'moved'), ('d', 4, 'running', 'moved'), ('e', 5, 'cancelled', 'over'), ('f', 6, 'blocked', 'answered');
    INSERT INTO pas_card_questions VALUES ('a', 'yes', NULL), ('a', NULL, NULL), ('c', NULL, NULL), ('e', NULL, NULL), ('f', 'yes', NULL);`);
  const scope = (...ids) => ({ PAS_QUESTION_SCOPE: JSON.stringify({ db: file, ids, reads: "^(pas_work$|(get|list|read)_)", why: "wait" }) });
  const held = (provider, input, ...ids) => ask(provider, input, null, scope(...ids));

  for (const [provider, input] of [
    ...["Bash", "PowerShell", "Edit", "Write", "NotebookEdit", "mcp__paseo__create_agent", "mcp__other__send"].map((name) => ["claude", call(name)]),
    ...["Bash", "exec_command", "apply_patch", "mcp__paseo__send_agent_prompt"].map((name) => ["codex", call(name)]),
    ...["run_command", "write_to_file", "replace_file_content", "multi_replace_file_content", "write_file", "edit_file"].map((name) => ["antigravity", agy(name)]), ["antigravity", agyMcp("paseo", "create_agent")],
  ]) it(`${provider} holds ${JSON.stringify(input).slice(0, 80)} back`, async () => {
    assert.match(await held(provider, input, "asks"), /^\[pas-question: \w+\] wait$/);
    assert.match(await held(provider, input, "child", "asks"), /^\[pas-question/);
    assert.equal(await held(provider, input, "works"), null);
  });
  for (const [provider, input] of [["claude", call("Read")], ["claude", call("Grep")], ["claude", call("mcp__paseo__pas_work")], ["codex", call("mcp__paseo__read_file")], ["antigravity", agy("view_file")], ["antigravity", agyMcp("paseo", "pas_work")]])
    it(`${provider} lets ${JSON.stringify(input).slice(0, 80)} pass`, async () => assert.equal(await held(provider, input, "asks"), null));
  it("goes by the card a session is at", async () => {
    for (const id of ["moved", "over", "answered", "unknown"]) assert.equal(await held("claude", call("Bash"), id), null, id);
  });
  it("refuses what it cannot tell, and the seal comes first", async () => {
    assert.match(await ask("claude", call("Bash"), null, { PAS_QUESTION_SCOPE: JSON.stringify({ db: path.join(dir, "none.db"), ids: ["asks"], reads: "^x", why: "wait" }) }), /unreadable/);
    assert.match(await ask("claude", call("Bash"), "1", scope("asks")), /^\[orche-seal/);
  });
});
