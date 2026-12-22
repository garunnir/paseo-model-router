// Per-launch tool diet: a launcher names the built-in tools its Claude session never uses in an env var, and the
// agent.create.before hook turns it into the Claude option `disallowedTools`. `paseo run` has no flag for provider options.
// The list itself belongs to the launcher (session-queue: WORKER_DISALLOWED_TOOLS).

export const DISALLOWED_TOOLS_ENV = "MODEL_ROUTER_DISALLOWED_TOOLS";

interface CreateRequestShape {
  config: { provider: string; providerOptions?: Record<string, unknown> };
  env?: Record<string, string>;
}

/** The request with the named tools removed from the session, or undefined when it names none. */
export function withDisallowedTools<T extends CreateRequestShape>(request: T): T | undefined {
  if (request.config.provider !== "claude") return undefined;
  const named = (request.env?.[DISALLOWED_TOOLS_ENV] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  if (named.length === 0) return undefined;
  const own = request.config.providerOptions?.disallowedTools;
  const disallowedTools = [...new Set([...(Array.isArray(own) ? own : []), ...named])];
  return {
    ...request,
    config: { ...request.config, providerOptions: { ...request.config.providerOptions, disallowedTools } },
  };
}
