import { type DelegateRole, DelegateRoleSchema } from "../shared/policy.ts";
import { PASEO_HOME, readConfigFile } from "./paseo/config-file.ts";
import { loadSettings } from "./paseo/policy-file.ts";
import { selectModels } from "./routing/select-models.ts";
import { fetchUsageViaCli } from "./usage/usage-via-cli.ts";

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
    home: PASEO_HOME,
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
  const { profiles, disabledProviders } = readConfigFile(args.home) ?? { profiles: [], disabledProviders: [] };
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
