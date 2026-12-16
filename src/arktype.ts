import { type } from "arktype";
import { detectClientFormat, isAllowedMcpUrl, isValidServerName } from "./core.js";
import type { ClientKind, ValidationIssue, ValidationResult } from "./types.js";

const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const mcpUrlType = type("string").narrow(
  (s, ctx) => isAllowedMcpUrl(s) || ctx.mustBe("a valid http:// or https:// URL")
);

export const envRecordType = type("Record<string, string>").narrow((env, ctx) => {
  for (const key of Object.keys(env)) {
    if (!ENV_VAR_NAME_RE.test(key)) {
      return ctx.mustBe(`valid environment variable names (invalid key "${key}")`);
    }
  }
  return true;
});

export const headerRecordType = type("Record<string, string>").narrow((headers, ctx) => {
  for (const key of Object.keys(headers)) {
    if (key.trim().length === 0) {
      return ctx.mustBe("non-empty header names");
    }
  }
  return true;
});

export const stdioServerType = type({
  "+": "reject",
  "type?": "'stdio'",
  command: type("string").narrow(
    (s, ctx) => s.trim().length > 0 || ctx.mustBe("a non-empty command string")
  ),
  "args?": "string[]",
  "env?": envRecordType,
  "envFile?": "string > 0",
  "cwd?": type("string").narrow(
    (s, ctx) => s.trim().length > 0 || ctx.mustBe("a non-empty cwd string")
  ),
  "disabled?": "boolean",
  "enabled?": "boolean",
  "tools?": "(string > 0)[]",
  "startup_timeout_sec?": "number > 0",
  "tool_timeout_sec?": "number > 0",
});

export const remoteServerType = type({
  "+": "reject",
  "type?": "'http' | 'sse' | 'streamable-http'",
  "url?": mcpUrlType,
  "serverUrl?": mcpUrlType,
  "headers?": headerRecordType,
  "http_headers?": headerRecordType,
  "env_http_headers?": headerRecordType,
  "bearer_token_env_var?": type("string").narrow(
    (s, ctx) => ENV_VAR_NAME_RE.test(s) || ctx.mustBe("a valid environment variable name")
  ),
  "oauthClientId?": "string > 0",
  "auth?": {
    CLIENT_ID: "string > 0",
    "CLIENT_SECRET?": "string > 0",
  },
  "oauth?": {
    client_id: "string > 0",
    "client_secret?": "string > 0",
    "callback_port?": "number.integer > 0",
  },
  "disabled?": "boolean",
  "enabled?": "boolean",
  "tools?": "(string > 0)[]",
}).narrow((s, ctx) => {
  const hasUrl = s.url !== undefined;
  const hasServerUrl = s.serverUrl !== undefined;
  if (!hasUrl && !hasServerUrl) {
    return ctx.mustBe('an object with "url" or "serverUrl"');
  }
  if (hasUrl && hasServerUrl) {
    return ctx.mustBe('an object with only one of "url" or "serverUrl"');
  }
  return true;
});

const nonWindsurfRemoteServerType = remoteServerType.narrow(
  (s, ctx) =>
    s.serverUrl === undefined ||
    ctx.mustBe('a remote server using "url" ("serverUrl" is Windsurf-specific)')
);

export const mcpServerType = stdioServerType.or(remoteServerType);
const standardMcpServerType = stdioServerType.or(nonWindsurfRemoteServerType);

function narrowServerMap(
  map: Record<string, unknown>,
  ctx: { mustBe: (expected: string) => boolean }
): boolean {
  const keys = Object.keys(map);
  if (keys.length === 0) {
    return ctx.mustBe("a non-empty map of MCP servers");
  }
  for (const key of keys) {
    if (!isValidServerName(key)) {
      return ctx.mustBe(`valid MCP server names (invalid name "${key}")`);
    }
  }
  return true;
}

const serverMapType = type.Record("string", mcpServerType).narrow(narrowServerMap);
const standardServerMapType = type.Record("string", standardMcpServerType).narrow(narrowServerMap);

export const claudeDesktopConfigType = type({
  mcpServers: standardServerMapType,
});

export const cursorConfigType = type({
  mcpServers: standardServerMapType,
});

export const vscodeInputType = type({
  id: "string > 0",
  type: "'promptString'",
  "description?": "string",
  "password?": "boolean",
});

export const vscodeConfigType = type({
  "mcpServers?": standardServerMapType,
  "servers?": standardServerMapType,
  "inputs?": vscodeInputType.array(),
}).narrow(
  (cfg, ctx) =>
    cfg.mcpServers !== undefined ||
    cfg.servers !== undefined ||
    ctx.mustBe('a VS Code config with "mcpServers" or "servers"')
);

export const windsurfConfigType = type({
  mcpServers: serverMapType,
});

export const codexConfigType = type({
  mcp_servers: standardServerMapType,
});

export const mcpConfigType = codexConfigType
  .or(windsurfConfigType)
  .or(vscodeConfigType)
  .or(cursorConfigType)
  .or(claudeDesktopConfigType);

export function getArkTypeForClient(client?: ClientKind) {
  switch (client) {
    case "claude-desktop":
      return claudeDesktopConfigType;
    case "cursor":
      return cursorConfigType;
    case "vscode":
      return vscodeConfigType;
    case "windsurf":
      return windsurfConfigType;
    case "codex":
      return codexConfigType;
    default:
      return mcpConfigType;
  }
}

export function validateWithArkType(input: unknown, client?: ClientKind): ValidationResult {
  const validator = getArkTypeForClient(client);
  const out = validator(input);
  const detectedClient = client ?? detectClientFormat(input) ?? undefined;

  if (out instanceof type.errors) {
    const issues: ValidationIssue[] = Array.from(out, (err) => ({
      path: err.path.length > 0 ? Array.from(err.path, String).join(".") : "$",
      message: err.message,
      code: String(err.code),
    }));
    return { ok: false, detectedClient, issues };
  }

  return {
    ok: true,
    data: out as ValidationResult["data"],
    detectedClient,
    issues: [],
  };
}
