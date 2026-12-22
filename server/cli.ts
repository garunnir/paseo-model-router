import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_ROUTER_SETTINGS,
  DelegateRoleSchema,
  migrateRouterSettingsV1,
  RouterSettingsSchema,
  type DelegateRole,
  type RouterProfile,
  type RouterSettings,
} from "../shared/types.ts";
import { selectModels } from "./router.ts";
import { normalizeUsageReports } from "./usage-matcher.ts";

interface CliArgs {
  role: DelegateRole;
  count: number;
  refresh: boolean;
  unattended: boolean;
  readOnly: boolean;
  json: boolean;
  home: string;
  callerProvider: string | null;
  callerModel: string | null;
  excludeProviders: string[];
  excludeModels: string[];
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    role: "primary",
    count: 1,
    refresh: false,
    unattended: false,
    readOnly: false,
    json: true,
    home: process.env.PASEO_HOME || path.join(os.homedir(), ".paseo"),
    callerProvider: null,
    callerModel: null,
    excludeProviders: [],
    excludeModels: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--role" && argv[i + 1]) {
      const parsed = DelegateRoleSchema.safeParse(argv[++i]);
      if (parsed.success) args.role = parsed.data;
    } else if (a === "--count" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1) args.count = Math.min(5, Math.floor(n));
    } else if (a === "--refresh") {
      args.refresh = true;
    } else if (a === "--unattended") {
      args.unattended = true;
    } else if (a === "--read-only") {
      args.readOnly = true;
    } else if (a === "--json") {
      args.json = true;
    } else if (a === "--home" && argv[i + 1]) {
      args.home = argv[++i];
    } else if (a === "--caller-provider" && argv[i + 1]) {
      args.callerProvider = argv[++i];
    } else if (a === "--caller-model" && argv[i + 1]) {
      args.callerModel = argv[++i];
    } else if (a === "--exclude-provider" && argv[i + 1]) {
      args.excludeProviders.push(argv[++i]);
    } else if (a === "--exclude-model" && argv[i + 1]) {
      args.excludeModels.push(argv[++i]);
    }
  }
  return args;
}

function findPaseoBin(): string {
  if (process.env.PASEO_BIN && process.env.PASEO_BIN.trim().length > 0) {
    return process.env.PASEO_BIN.trim();
  }
  if (process.platform === "win32") {
    const known = "Z:\\Work\\paseo\\resources\\bin\\paseo.cmd";
    if (fs.existsSync(known)) return known;
  }
  return "paseo";
}

function readJsonFile(filePath: string): unknown | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/** `settings: null` = a policy file is there but cannot be read: the defaults must not stand in for it. */
function loadSettings(paseoHome: string): { settings: RouterSettings | null; source: string } {
  const candidates = [
    path.join(paseoHome, "plugin-settings", "model-router", "policy.json"),
    path.join(paseoHome, "plugin-settings", "paseo-model-router", "policy.json"),
  ];
  for (const file of candidates) {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      return { settings: null, source: file };
    }
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      const wrapped = "values" in obj || "version" in obj;
      const values = wrapped ? obj.values : raw;
      const version = wrapped ? obj.version : 1;
      if ((version !== 1 && version !== 2) || !values || typeof values !== "object" || Array.isArray(values)) {
        return { settings: null, source: file };
      }
      const parsed = RouterSettingsSchema.safeParse(
        version < 2 ? migrateRouterSettingsV1(values) : values,
      );
      if (parsed.success) {
        return { settings: parsed.data, source: file };
      }
    }
    return { settings: null, source: file };
  }
  return { settings: DEFAULT_ROUTER_SETTINGS, source: "defaults" };
}

function loadConfig(paseoHome: string): {
  profiles: RouterProfile[];
  disabledProviders: Set<string>;
} {
  const configPath = path.join(paseoHome, "config.json");
  const raw = readJsonFile(configPath);
  const profiles: RouterProfile[] = [];
  const disabledProviders = new Set<string>();

  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const daemon = obj.daemon && typeof obj.daemon === "object" ? (obj.daemon as Record<string, unknown>) : null;
    const rawProfiles = Array.isArray(daemon?.agentProfiles) ? daemon.agentProfiles : [];
    for (const p of rawProfiles) {
      if (!p || typeof p !== "object") continue;
      const rec = p as Record<string, unknown>;
      if (typeof rec.id !== "string" || typeof rec.provider !== "string") continue;
      profiles.push({
        id: rec.id,
        name: typeof rec.name === "string" ? rec.name : rec.id,
        provider: rec.provider,
        model: typeof rec.model === "string" ? rec.model : null,
        modeId: typeof rec.modeId === "string" ? rec.modeId : null,
        thinkingOptionId: typeof rec.thinkingOptionId === "string" ? rec.thinkingOptionId : null,
        options:
          rec.options && typeof rec.options === "object" && !Array.isArray(rec.options)
            ? (rec.options as Record<string, unknown>)
            : undefined,
        notes: typeof rec.notes === "string" ? rec.notes : null,
      });
    }

    const agents = obj.agents && typeof obj.agents === "object" ? (obj.agents as Record<string, unknown>) : null;
    const providers =
      agents?.providers && typeof agents.providers === "object"
        ? (agents.providers as Record<string, unknown>)
        : null;
    if (providers) {
      for (const [provId, cfg] of Object.entries(providers)) {
        if (cfg && typeof cfg === "object" && (cfg as Record<string, unknown>).enabled === false) {
          disabledProviders.add(provId.toLowerCase());
        }
      }
    }
  }

  return { profiles, disabledProviders };
}

function fetchUsageViaCli(paseoHome: string, refresh: boolean): {
  usage: ReturnType<typeof normalizeUsageReports>;
  warnings: string[];
} {
  const warnings: string[] = [];
  const bin = findPaseoBin();
  const runUsage = (withRefresh: boolean, timeoutMs: number): unknown | null => {
    const cliArgs = ["usage", "--json", "--home", paseoHome];
    if (withRefresh) cliArgs.push("--refresh");
    const env: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (!/^PASEO_/i.test(k)) env[k] = v;
    }
    const isCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    const stdout = isCmd
      ? execFileSync("cmd.exe", ["/d", "/s", "/c", bin, ...cliArgs], {
          encoding: "utf8",
          timeout: timeoutMs,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        })
      : execFileSync(bin, cliArgs, {
          encoding: "utf8",
          timeout: timeoutMs,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
    return JSON.parse(stdout);
  };

  if (refresh) {
    try {
      const raw = runUsage(true, 15_000);
      return { usage: normalizeUsageReports(raw), warnings };
    } catch {
      warnings.push("paseo usage --refresh failed or timed out; fell back to cached usage.");
    }
  }

  try {
    const raw = runUsage(false, 8_000);
    return { usage: normalizeUsageReports(raw), warnings };
  } catch (err) {
    warnings.push(`paseo usage failed: ${err instanceof Error ? err.message : String(err)}`);
    return { usage: [], warnings };
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { settings, source } = loadSettings(args.home);
  if (!settings) {
    // The defaults know neither the OFF switches nor which profile is orchestrator only.
    const warning = `Model Router policy at ${source} could not be read; nobody is picked.`;
    process.stdout.write(
      JSON.stringify({ ok: false, fetchedAt: new Date().toISOString(), settingsSource: source, role: args.role, pick: null, picks: [], skipped: [], warnings: [warning] }) + "\n",
    );
    process.exitCode = 1;
    return;
  }
  const { profiles, disabledProviders } = loadConfig(args.home);
  const { usage, warnings: usageWarnings } = fetchUsageViaCli(args.home, args.refresh);

  const decision = selectModels({
    profiles,
    disabledProviders,
    usage,
    settings,
    role: args.role,
    count: args.count,
    callerProvider: args.callerProvider,
    callerModel: args.callerModel,
    excludeProviders: args.excludeProviders,
    excludeModels: args.excludeModels,
    unattended: args.unattended,
    readOnly: args.readOnly,
  });

  const payload = {
    ok: decision.picks.length > 0,
    fetchedAt: new Date().toISOString(),
    settingsSource: source,
    role: decision.role,
    pick: decision.picks[0] ?? null,
    picks: decision.picks,
    skipped: decision.skipped,
    warnings: [...usageWarnings, ...decision.warnings],
  };

  process.stdout.write(JSON.stringify(payload) + "\n");
  if (!payload.ok) process.exitCode = 1;
}

main();
