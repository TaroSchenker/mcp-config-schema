import { z } from "zod";
import { detectClientFormat, isAllowedMcpUrl, isValidServerName } from "./core.js";
import type { ClientKind, ValidationIssue, ValidationResult } from "./types.js";

const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const mcpUrlSchema = z
  .url({ message: "Must be a valid http:// or https:// URL." })
  .refine(isAllowedMcpUrl, { message: "URL must use http:// or https://." });

export const serverNameSchema = z
  .string()
  .min(1, "Server name must not be empty.")
  .refine(isValidServerName, { message: "Invalid MCP server name." });

export const envRecordSchema = z
  .record(z.string(), z.string())
  .superRefine((env, ctx) => {
    for (const key of Object.keys(env)) {
      if (!ENV_VAR_NAME_RE.test(key)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Invalid environment variable name "${key}".`,
        });
      }
    }
  });

export const headerRecordSchema = z.record(z.string().min(1), z.string());

export const stdioServerSchema = z
  .object({
    type: z.literal("stdio").optional(),
    command: z.string().trim().min(1, '"command" must be a non-empty string.'),
    args: z.array(z.string()).optional(),
    env: envRecordSchema.optional(),
    envFile: z.string().min(1).optional(),
    cwd: z.string().trim().min(1).optional(),
    disabled: z.boolean().optional(),
    enabled: z.boolean().optional(),
    tools: z.array(z.string().min(1)).optional(),
    startup_timeout_sec: z.number().positive().optional(),
    tool_timeout_sec: z.number().positive().optional(),
  })
  .strict();

export const remoteServerSchema = z
  .object({
    type: z.enum(["http", "sse", "streamable-http"]).optional(),
    url: mcpUrlSchema.optional(),
    serverUrl: mcpUrlSchema.optional(),
    headers: headerRecordSchema.optional(),
    http_headers: headerRecordSchema.optional(),
    env_http_headers: headerRecordSchema.optional(),
    bearer_token_env_var: z
      .string()
      .regex(ENV_VAR_NAME_RE, '"bearer_token_env_var" must be a valid env var name.')
      .optional(),
    oauthClientId: z.string().min(1).optional(),
    auth: z
      .object({
        CLIENT_ID: z.string().min(1),
        CLIENT_SECRET: z.string().min(1).optional(),
      })
      .optional(),
    oauth: z
      .object({
        client_id: z.string().min(1),
        client_secret: z.string().min(1).optional(),
        callback_port: z.number().int().positive().optional(),
      })
      .optional(),
    disabled: z.boolean().optional(),
    enabled: z.boolean().optional(),
    tools: z.array(z.string().min(1)).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const hasUrl = val.url !== undefined;
    const hasServerUrl = val.serverUrl !== undefined;
    if (!hasUrl && !hasServerUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["url"],
        message: 'Remote server must specify "url" or "serverUrl".',
      });
    }
    if (hasUrl && hasServerUrl) {
      ctx.addIssue({
        code: "custom",
        path: ["serverUrl"],
        message: 'Specify either "url" or "serverUrl", not both.',
      });
    }
  });

export const mcpServerSchema = z.union([stdioServerSchema, remoteServerSchema]);

const serverMapSchema = z
  .record(serverNameSchema, mcpServerSchema)
  .refine((m) => Object.keys(m).length > 0, {
    message: "At least one MCP server must be configured.",
  });

const nonWindsurfRemoteServerSchema = remoteServerSchema.refine(
  (s) => s.serverUrl === undefined,
  { message: '"serverUrl" is Windsurf-specific; use "url" for this client.' }
);

const standardServerMapSchema = z
  .record(serverNameSchema, z.union([stdioServerSchema, nonWindsurfRemoteServerSchema]))
  .refine((m) => Object.keys(m).length > 0, {
    message: "At least one MCP server must be configured.",
  });

export const claudeDesktopConfigSchema = z.object({
  mcpServers: standardServerMapSchema,
});

export const cursorConfigSchema = z.object({
  mcpServers: standardServerMapSchema,
});

export const vscodeInputSchema = z.object({
  id: z.string().min(1),
  type: z.literal("promptString"),
  description: z.string().optional(),
  password: z.boolean().optional(),
});

export const vscodeConfigSchema = z
  .object({
    mcpServers: standardServerMapSchema.optional(),
    servers: standardServerMapSchema.optional(),
    inputs: z.array(vscodeInputSchema).optional(),
  })
  .refine((cfg) => cfg.mcpServers !== undefined || cfg.servers !== undefined, {
    message: 'VS Code config requires "mcpServers" or legacy "servers".',
  });

export const windsurfConfigSchema = z.object({
  mcpServers: serverMapSchema,
});

export const codexConfigSchema = z.object({
  mcp_servers: standardServerMapSchema,
});

export const mcpConfigSchema = z.union([
  codexConfigSchema,
  windsurfConfigSchema,
  vscodeConfigSchema,
  cursorConfigSchema,
  claudeDesktopConfigSchema,
]);

export function getZodSchemaForClient(client?: ClientKind) {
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

export function validateWithZod(input: unknown, client?: ClientKind): ValidationResult {
  const schema = getZodSchemaForClient(client);
  const parsed = schema.safeParse(input);
  const detectedClient = client ?? detectClientFormat(input) ?? undefined;

  if (parsed.success) {
    return {
      ok: true,
      data: parsed.data as ValidationResult["data"],
      detectedClient,
      issues: [],
    };
  }

  const issues: ValidationIssue[] = parsed.error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "$",
    message: issue.message,
    code: String(issue.code),
  }));

  return { ok: false, detectedClient, issues };
}
