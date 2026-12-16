import * as v from "valibot";
import { detectClientFormat, isAllowedMcpUrl, isValidServerName } from "./core.js";
import type { ClientKind, ValidationIssue, ValidationResult } from "./types.js";

const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const mcpUrlSchema = v.pipe(
  v.string("URL must be a string."),
  v.nonEmpty("URL must not be empty."),
  v.check(isAllowedMcpUrl, "URL must be a valid http:// or https:// URL.")
);

export const serverNameSchema = v.pipe(
  v.string("Server name must be a string."),
  v.nonEmpty("Server name must not be empty."),
  v.check(isValidServerName, "Invalid MCP server name.")
);

export const envRecordSchema = v.record(
  v.pipe(
    v.string(),
    v.regex(ENV_VAR_NAME_RE, "Invalid environment variable name.")
  ),
  v.string("Environment variable value must be a string.")
);

export const headerRecordSchema = v.record(
  v.pipe(v.string(), v.nonEmpty("Header name must not be empty.")),
  v.string("Header value must be a string.")
);

export const stdioServerSchema = v.strictObject({
  type: v.optional(v.literal("stdio")),
  command: v.pipe(
    v.string('"command" must be a string.'),
    v.trim(),
    v.nonEmpty('"command" must be a non-empty string.')
  ),
  args: v.optional(v.array(v.string())),
  env: v.optional(envRecordSchema),
  envFile: v.optional(v.pipe(v.string(), v.nonEmpty())),
  cwd: v.optional(v.pipe(v.string(), v.trim(), v.nonEmpty())),
  disabled: v.optional(v.boolean()),
  enabled: v.optional(v.boolean()),
  tools: v.optional(v.array(v.pipe(v.string(), v.nonEmpty()))),
  startup_timeout_sec: v.optional(v.pipe(v.number(), v.gtValue(0))),
  tool_timeout_sec: v.optional(v.pipe(v.number(), v.gtValue(0))),
});

const remoteServerBaseSchema = v.strictObject({
  type: v.optional(v.picklist(["http", "sse", "streamable-http"])),
  url: v.optional(mcpUrlSchema),
  serverUrl: v.optional(mcpUrlSchema),
  headers: v.optional(headerRecordSchema),
  http_headers: v.optional(headerRecordSchema),
  env_http_headers: v.optional(headerRecordSchema),
  bearer_token_env_var: v.optional(
    v.pipe(v.string(), v.regex(ENV_VAR_NAME_RE, '"bearer_token_env_var" must be a valid env var name.'))
  ),
  oauthClientId: v.optional(v.pipe(v.string(), v.nonEmpty())),
  auth: v.optional(
    v.object({
      CLIENT_ID: v.pipe(v.string(), v.nonEmpty()),
      CLIENT_SECRET: v.optional(v.pipe(v.string(), v.nonEmpty())),
    })
  ),
  oauth: v.optional(
    v.object({
      client_id: v.pipe(v.string(), v.nonEmpty()),
      client_secret: v.optional(v.pipe(v.string(), v.nonEmpty())),
      callback_port: v.optional(v.pipe(v.number(), v.integer(), v.gtValue(0))),
    })
  ),
  disabled: v.optional(v.boolean()),
  enabled: v.optional(v.boolean()),
  tools: v.optional(v.array(v.pipe(v.string(), v.nonEmpty()))),
});

export const remoteServerSchema = v.pipe(
  remoteServerBaseSchema,
  v.check(
    (s) => Boolean(s.url) !== Boolean(s.serverUrl),
    'Remote server must specify exactly one of "url" or "serverUrl".'
  )
);

const nonWindsurfRemoteServerSchema = v.pipe(
  remoteServerSchema,
  v.check(
    (s) => s.serverUrl === undefined,
    '"serverUrl" is Windsurf-specific; use "url" for this client.'
  )
);

export const mcpServerSchema = v.union([stdioServerSchema, remoteServerSchema]);

const serverMapSchema = v.pipe(
  v.record(serverNameSchema, mcpServerSchema),
  v.check((m) => Object.keys(m).length > 0, "At least one MCP server must be configured.")
);

const standardServerMapSchema = v.pipe(
  v.record(serverNameSchema, v.union([stdioServerSchema, nonWindsurfRemoteServerSchema])),
  v.check((m) => Object.keys(m).length > 0, "At least one MCP server must be configured.")
);

export const claudeDesktopConfigSchema = v.object({
  mcpServers: standardServerMapSchema,
});

export const cursorConfigSchema = v.object({
  mcpServers: standardServerMapSchema,
});

export const vscodeInputSchema = v.object({
  id: v.pipe(v.string(), v.nonEmpty()),
  type: v.literal("promptString"),
  description: v.optional(v.string()),
  password: v.optional(v.boolean()),
});

export const vscodeConfigSchema = v.pipe(
  v.object({
    mcpServers: v.optional(standardServerMapSchema),
    servers: v.optional(standardServerMapSchema),
    inputs: v.optional(v.array(vscodeInputSchema)),
  }),
  v.check(
    (cfg) => cfg.mcpServers !== undefined || cfg.servers !== undefined,
    'VS Code config requires "mcpServers" or legacy "servers".'
  )
);

export const windsurfConfigSchema = v.object({
  mcpServers: serverMapSchema,
});

export const codexConfigSchema = v.object({
  mcp_servers: standardServerMapSchema,
});

export const mcpConfigSchema = v.union([
  codexConfigSchema,
  windsurfConfigSchema,
  vscodeConfigSchema,
  cursorConfigSchema,
  claudeDesktopConfigSchema,
]);

export function getValibotSchemaForClient(client?: ClientKind) {
  switch (client) {
    case "claude-desktop":
      return claudeDesktopConfigSchema;
    case "cursor":
      return cursorConfigSchema;
    case "vscode":
      return vscodeConfigSchema;
    case "windsurf":
      return windsurfConfigSchema;
    case "codex":
      return codexConfigSchema;
    default:
      return mcpConfigSchema;
  }
}

export function validateWithValibot(input: unknown, client?: ClientKind): ValidationResult {
  const schema = getValibotSchemaForClient(client);
  const parsed = v.safeParse(schema, input);
  const detectedClient = client ?? detectClientFormat(input) ?? undefined;

  if (parsed.success) {
    return {
      ok: true,
      data: parsed.output as ValidationResult["data"],
      detectedClient,
      issues: [],
    };
  }

  const issues: ValidationIssue[] = parsed.issues.map((issue) => ({
    path: issue.path ? issue.path.map((p) => String(p.key)).join(".") : "$",
    message: issue.message,
    code: issue.type,
  }));

  return { ok: false, detectedClient, issues };
}
