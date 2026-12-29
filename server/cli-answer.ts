// What the CLI answers (`cli.ts`): whom the router picks, what each kind of session is given, or which
// named works have a page.

import { type Category, CategorySchema, type DelegateRole, DelegateRoleSchema } from "../shared/policy.ts";
import { toAnswer } from "../shared/route.ts";
import { injectionAnswer } from "./injection.ts";
import { outside } from "./outside.ts";
import { readConfigFile } from "./paseo/config-file.ts";
import { loadSettings } from "./paseo/policy-file.ts";
import { selectModels } from "./routing/select-models.ts";
import { fetchUsageViaCli } from "./usage/usage-via-cli.ts";
import { loadUrgent } from "./urgent/urgent-store.ts";
import { namedPages } from "./work/work-pages.ts";

interface CliArgs {
  /** What was asked for that does not exist. */
  unknown: string | null;
  category: Category;
  role: DelegateRole;
  count: number;
  refresh: boolean;
  /** Asks what each kind of session is given, in `cwd`, instead of for a pick. */
  injection: boolean;
  /** Asks for the pages of the named works of the project of `cwd`. */
  workPages: boolean;
  cwd: string;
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
    unknown: null,
    category: "dev",
    role: "primary",
    count: 1,
    refresh: false,
    injection: false,
    workPages: false,
    cwd: process.cwd(),
    unattended: false,
    readOnly: false,
    json: true,
    home: outside().paseoHome,
    callerProvider: null,
    callerModel: null,
    excludeProviders: [],
    excludeModels: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--role") {
      const parsed = DelegateRoleSchema.safeParse(argv[++i]);
      if (parsed.success) args.role = parsed.data;
      else args.unknown = `Unknown role '${argv[i] ?? ""}'. Roles: ${DelegateRoleSchema.options.join(", ")}.`;
    } else if (a === "--category") {
      const parsed = CategorySchema.safeParse(argv[++i]);
      if (parsed.success) args.category = parsed.data;
      else args.unknown = `Unknown category '${argv[i] ?? ""}'. Categories: ${CategorySchema.options.join(", ")}.`;
    } else if (a === "--count" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1) args.count = Math.min(5, Math.floor(n));
    } else if (a === "--refresh") {
      args.refresh = true;
    } else if (a === "--injection") {
      args.injection = true;
    } else if (a === "--work-pages") {
      args.workPages = true;
    } else if (a === "--cwd" && argv[i + 1]) {
      args.cwd = argv[++i];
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

/** What is to be printed, one line of JSON, and the exit code. What the plugin log would say goes to stderr meanwhile. */
export async function cliAnswer(argv: string[]): Promise<{ stdout: string; exitCode: number }> {
  const args = parseArgs(argv);
  const answer = (payload: object, isOk: boolean) => ({ stdout: JSON.stringify(payload) + "\n", exitCode: isOk ? 0 : 1 });
  if (args.injection) return answer(await injectionAnswer(args.home, args.cwd), true);
  if (args.workPages) {
    try {
      return answer({ ok: true, pages: await namedPages(args.cwd, args.home), warnings: [] }, true);
    } catch (err) {
      return answer({ ok: false, pages: [], warnings: [err instanceof Error ? err.message : String(err)] }, false);
    }
  }
  const { settings, source } = loadSettings(args.home);
  if (!settings || args.unknown) {
    // The defaults know neither the OFF switches nor which profile is for the user's chat only.
    const warning = args.unknown ?? `Model Router policy at ${source} could not be read; nobody is picked.`;
    return answer(
      { ok: false, fetchedAt: new Date().toISOString(), settingsSource: source, category: args.category, role: args.role, pick: null, picks: [], warnings: [warning] },
      false,
    );
  }
  const { profiles, disabledProviders } = readConfigFile(args.home) ?? { profiles: [], disabledProviders: [] };
  const { usage, warnings: usageWarnings } = await fetchUsageViaCli(args.home, args.refresh);

  const { picks, warnings, ...asked } = toAnswer(selectModels({
    profiles,
    disabledProviders,
    usage,
    settings,
    category: args.category,
    role: args.role,
    count: args.count,
    callerProvider: args.callerProvider,
    callerModel: args.callerModel,
    excludeProviders: args.excludeProviders,
    excludeModels: args.excludeModels,
    unattended: args.unattended,
    readOnly: args.readOnly,
    // Counts only for a profile this very reading of the usage finds above its floor.
    urgentPool: (await loadUrgent(args.home)).activePoolKey,
  }));

  const payload = {
    ok: picks.length > 0,
    fetchedAt: new Date().toISOString(),
    settingsSource: source,
    ...asked,
    pick: picks[0] ?? null,
    picks,
    warnings: [...usageWarnings, ...warnings],
  };

  return answer(payload, payload.ok);
}
