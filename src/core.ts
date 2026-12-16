import type {
  AnyMcpConfig,
  ClientKind,
  NormalizedMcpConfig,
  NormalizedServer,
  SecretFinding,
  ValidationIssue,
  ValidationResult,
} from "./types.js";

const VALID_SERVER_NAME_RE = /^[A-Za-z0-9._:@/-]{1,128}$/;
const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_PLACEHOLDER_RE = /^\$\{[A-Za-z_][A-Za-z0-9_.:-]*\}$|^\$[A-Za-z_][A-Za-z0-9_]*$/;

const SENSITIVE_KEY_RE =
  /(api[_-]?key|secret|token|password|passwd|auth|bearer|credential|private[_-]?key)/i;

const KNOWN_SECRET_PREFIXES: Array<{ name: string; re: RegExp }> = [
  { name: "OpenAI key", re: /^sk-[A-Za-z0-9_-]{20,}$/ },
  { name: "Anthropic key", re: /^sk-ant-[A-Za-z0-9_-]{20,}$/ },
  { name: "GitHub PAT", re: /^(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}$/ },
  { name: "GitHub fine-grained PAT", re: /^github_pat_[A-Za-z0-9_]{20,}$/ },
  { name: "Slack token", re: /^xox[baprs]-[A-Za-z0-9-]{16,}$/ },
  { name: "AWS access key", re: /^AKIA[0-9A-Z]{16}$/ },
  { name: "Google API key", re: /^AIza[0-9A-Za-z_-]{30,}$/ },
];

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isAllowedMcpUrl(raw: string): boolean {
  if (typeof raw !== "string" || raw.trim().length === 0) return false;
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

export function isValidServerName(name: string): boolean {
  return typeof name === "string" && name.trim().length > 0 && VALID_SERVER_NAME_RE.test(name);
}

export function detectClientFormat(input: unknown): ClientKind | null {
  if (!isPlainObject(input)) return null;

  if (isPlainObject(input.mcp_servers)) {
    return "codex";
  }

  if (isPlainObject(input.servers)) {
    return "vscode";
  }

  if (isPlainObject(input.mcpServers)) {
    const entries = Object.values(input.mcpServers).filter(isPlainObject);
    for (const entry of entries) {
      if (typeof entry.serverUrl === "string") return "windsurf";
    }
    for (const entry of entries) {
      if (Array.isArray(entry.tools) || typeof entry.oauthClientId === "string") {
        return "vscode";
      }
    }
    for (const entry of entries) {
      if (isPlainObject(entry.auth) || typeof entry.envFile === "string") {
        return "cursor";
      }
    }
    for (const entry of entries) {
      if (typeof entry.url === "string") return "cursor";
    }
    return "claude-desktop";
  }

  return null;
}

function validateStringRecord(
  obj: unknown,
  path: string,
  issues: ValidationIssue[],
  checkEnvNames = false
): void {
  if (!isPlainObject(obj)) {
    issues.push({ path, message: "Must be a string-to-string object.", code: "invalid_type" });
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k.trim().length === 0) {
      issues.push({ path: `${path}.${k}`, message: "Key must be non-empty.", code: "empty_key" });
    } else if (checkEnvNames && !ENV_VAR_NAME_RE.test(k)) {
      issues.push({
        path: `${path}.${k}`,
        message: `Invalid environment variable name "${k}".`,
        code: "invalid_env_name",
      });
    }
    if (typeof v !== "string") {
      issues.push({
        path: `${path}.${k}`,
        message: "Value must be a string.",
        code: "invalid_type",
      });
    }
  }
}

function validateServerEntry(
  name: string,
  entry: unknown,
  wrapperKey: string,
  client: ClientKind | undefined,
  issues: ValidationIssue[]
): void {
  const basePath = `${wrapperKey}.${name}`;
  if (!isValidServerName(name)) {
    issues.push({
      path: basePath,
      message: `Server name "${name}" must be 1-128 characters matching ${VALID_SERVER_NAME_RE.source}.`,
      code: "invalid_server_name",
    });
  }

  if (!isPlainObject(entry)) {
    issues.push({ path: basePath, message: "Server entry must be an object.", code: "invalid_type" });
    return;
  }

  const hasCommand = "command" in entry && entry.command !== undefined;
  const hasUrl = "url" in entry && entry.url !== undefined;
  const hasServerUrl = "serverUrl" in entry && entry.serverUrl !== undefined;

  if (!hasCommand && !hasUrl && !hasServerUrl) {
    issues.push({
      path: basePath,
      message: 'Server entry must specify either "command" (stdio) or "url"/"serverUrl" (remote HTTP/SSE).',
      code: "missing_transport",
    });
    return;
  }

  if (hasCommand && (hasUrl || hasServerUrl)) {
    issues.push({
      path: basePath,
      message: 'Server entry cannot combine stdio "command" with remote "url"/"serverUrl".',
      code: "ambiguous_transport",
    });
  }

  if (hasUrl && hasServerUrl) {
    issues.push({
      path: basePath,
      message: 'Specify either "url" or "serverUrl", not both.',
      code: "duplicate_url",
    });
  }

  if ("type" in entry && entry.type !== undefined) {
    const allowedTypes = new Set(["stdio", "http", "sse", "streamable-http"]);
    if (typeof entry.type !== "string" || !allowedTypes.has(entry.type)) {
      issues.push({
        path: `${basePath}.type`,
        message: 'Transport "type" must be one of "stdio", "http", "sse", or "streamable-http".',
        code: "invalid_transport_type",
      });
    } else if (entry.type === "stdio" && !hasCommand) {
      issues.push({
        path: `${basePath}.command`,
        message: 'Transport type "stdio" requires a non-empty "command".',
        code: "missing_command",
      });
    } else if (entry.type !== "stdio" && !hasUrl && !hasServerUrl) {
      issues.push({
        path: `${basePath}.url`,
        message: `Transport type "${entry.type}" requires a valid HTTP(S) "url" or "serverUrl".`,
        code: "missing_url",
      });
    }
  }

  if (hasCommand) {
    if (typeof entry.command !== "string" || entry.command.trim().length === 0) {
      issues.push({
        path: `${basePath}.command`,
        message: '"command" must be a non-empty string.',
        code: "invalid_command",
      });
    }
    if ("args" in entry && entry.args !== undefined) {
      if (!Array.isArray(entry.args) || !entry.args.every((a) => typeof a === "string")) {
        issues.push({
          path: `${basePath}.args`,
          message: '"args" must be an array of strings.',
          code: "invalid_args",
        });
      }
    }
    if ("env" in entry && entry.env !== undefined) {
      validateStringRecord(entry.env, `${basePath}.env`, issues, true);
    }
    if ("cwd" in entry && entry.cwd !== undefined) {
      if (typeof entry.cwd !== "string" || entry.cwd.trim().length === 0) {
        issues.push({
          path: `${basePath}.cwd`,
          message: '"cwd" must be a non-empty string.',
          code: "invalid_cwd",
        });
      }
    }
    if ("startup_timeout_sec" in entry && entry.startup_timeout_sec !== undefined) {
      if (
        typeof entry.startup_timeout_sec !== "number" ||
        !Number.isFinite(entry.startup_timeout_sec) ||
        entry.startup_timeout_sec <= 0
      ) {
        issues.push({
          path: `${basePath}.startup_timeout_sec`,
          message: '"startup_timeout_sec" must be a positive number.',
          code: "invalid_timeout",
        });
      }
    }
    if ("tool_timeout_sec" in entry && entry.tool_timeout_sec !== undefined) {
      if (
        typeof entry.tool_timeout_sec !== "number" ||
        !Number.isFinite(entry.tool_timeout_sec) ||
        entry.tool_timeout_sec <= 0
      ) {
        issues.push({
          path: `${basePath}.tool_timeout_sec`,
          message: '"tool_timeout_sec" must be a positive number.',
          code: "invalid_timeout",
        });
      }
    }
  }

  const rawUrl = hasUrl ? entry.url : hasServerUrl ? entry.serverUrl : undefined;
  const urlField = hasUrl ? "url" : "serverUrl";
  if (rawUrl !== undefined) {
    if (typeof rawUrl !== "string" || !isAllowedMcpUrl(rawUrl)) {
      issues.push({
        path: `${basePath}.${urlField}`,
        message: `"${urlField}" must be a valid http:// or https:// URL.`,
        code: "invalid_url",
      });
    }
    if (hasServerUrl && client && client !== "windsurf") {
      issues.push({
        path: `${basePath}.serverUrl`,
        message: `"serverUrl" is Windsurf-specific; ${client} expects "url".`,
        code: "client_field_mismatch",
      });
    }
    if ("headers" in entry && entry.headers !== undefined) {
      validateStringRecord(entry.headers, `${basePath}.headers`, issues, false);
    }
    if ("http_headers" in entry && entry.http_headers !== undefined) {
      validateStringRecord(entry.http_headers, `${basePath}.http_headers`, issues, false);
    }
    if ("env_http_headers" in entry && entry.env_http_headers !== undefined) {
      validateStringRecord(entry.env_http_headers, `${basePath}.env_http_headers`, issues, false);
    }
    if ("bearer_token_env_var" in entry && entry.bearer_token_env_var !== undefined) {
      if (
        typeof entry.bearer_token_env_var !== "string" ||
        !ENV_VAR_NAME_RE.test(entry.bearer_token_env_var)
      ) {
        issues.push({
          path: `${basePath}.bearer_token_env_var`,
          message: '"bearer_token_env_var" must be a valid environment variable name.',
          code: "invalid_env_name",
        });
      }
    }
  }

  if ("disabled" in entry && entry.disabled !== undefined && typeof entry.disabled !== "boolean") {
    issues.push({ path: `${basePath}.disabled`, message: '"disabled" must be a boolean.', code: "invalid_type" });
  }
  if ("enabled" in entry && entry.enabled !== undefined && typeof entry.enabled !== "boolean") {
    issues.push({ path: `${basePath}.enabled`, message: '"enabled" must be a boolean.', code: "invalid_type" });
  }
  if ("tools" in entry && entry.tools !== undefined) {
    if (!Array.isArray(entry.tools) || !entry.tools.every((t) => typeof t === "string" && t.length > 0)) {
      issues.push({ path: `${basePath}.tools`, message: '"tools" must be an array of non-empty strings.', code: "invalid_tools" });
    }
  }
}

export function validateMcpConfig(
  input: unknown,
  client?: ClientKind
): ValidationResult<AnyMcpConfig> {
  const issues: ValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: "$", message: "MCP configuration root must be a JSON object.", code: "invalid_root" }],
    };
  }

  let wrapperKey: "mcpServers" | "servers" | "mcp_servers" | null = null;
  if (client === "codex") {
    if (isPlainObject(input.mcp_servers)) wrapperKey = "mcp_servers";
    else {
      issues.push({
        path: "mcp_servers",
        message: 'Codex CLI config requires a top-level "mcp_servers" object.',
        code: "missing_wrapper",
      });
    }
  } else if (client === "vscode") {
    if (isPlainObject(input.mcpServers)) wrapperKey = "mcpServers";
    else if (isPlainObject(input.servers)) wrapperKey = "servers";
    else {
      issues.push({
        path: "mcpServers",
        message: 'VS Code config requires a top-level "mcpServers" (or legacy "servers") object.',
        code: "missing_wrapper",
      });
    }
  } else if (client) {
    if (isPlainObject(input.mcpServers)) wrapperKey = "mcpServers";
    else {
      issues.push({
        path: "mcpServers",
        message: `${client} config requires a top-level "mcpServers" object.`,
        code: "missing_wrapper",
      });
    }
  } else {
    if (isPlainObject(input.mcp_servers)) wrapperKey = "mcp_servers";
    else if (isPlainObject(input.mcpServers)) wrapperKey = "mcpServers";
    else if (isPlainObject(input.servers)) wrapperKey = "servers";
    else {
      issues.push({
        path: "$",
        message: 'Config must contain a top-level "mcpServers", "servers", or "mcp_servers" object.',
        code: "missing_wrapper",
      });
    }
  }

  if (wrapperKey) {
    const map = input[wrapperKey] as Record<string, unknown>;
    const entries = Object.entries(map);
    if (entries.length === 0) {
      issues.push({
        path: wrapperKey,
        message: `"${wrapperKey}" must define at least one MCP server.`,
        code: "empty_servers",
      });
    }
    for (const [name, entry] of entries) {
      validateServerEntry(name, entry, wrapperKey, client, issues);
    }
  }

  const detectedClient = client ?? detectClientFormat(input) ?? undefined;

  if (issues.length > 0) {
    return { ok: false, detectedClient, issues };
  }
  return { ok: true, data: input as unknown as AnyMcpConfig, detectedClient, issues: [] };
}

export function normalizeMcpConfig(input: unknown, client?: ClientKind): NormalizedMcpConfig {
  const result = validateMcpConfig(input, client);
  if (!result.ok || !result.data) {
    const details = result.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    throw new Error(`Invalid MCP config: ${details}`);
  }

  const root = input as Record<string, unknown>;
  const wrapperKey: "mcpServers" | "servers" | "mcp_servers" = isPlainObject(root.mcp_servers)
    ? "mcp_servers"
    : isPlainObject(root.mcpServers)
      ? "mcpServers"
      : "servers";

  const map = root[wrapperKey] as Record<string, Record<string, unknown>>;
  const servers: NormalizedServer[] = [];

  for (const [name, entry] of Object.entries(map)) {
    const disabled =
      typeof entry.disabled === "boolean"
        ? entry.disabled
        : typeof entry.enabled === "boolean"
          ? !entry.enabled
          : false;

    if (typeof entry.command === "string") {
      servers.push({
        name,
        transport: "stdio",
        command: entry.command,
        args: Array.isArray(entry.args) ? (entry.args as string[]) : [],
        env: isPlainObject(entry.env) ? (entry.env as Record<string, string>) : {},
        ...(typeof entry.cwd === "string" ? { cwd: entry.cwd } : {}),
        disabled,
      });
    } else {
      const url = (typeof entry.url === "string" ? entry.url : entry.serverUrl) as string;
      const transport: "http" | "sse" = entry.type === "sse" ? "sse" : "http";
      const headers: Record<string, string> = {
        ...(isPlainObject(entry.headers) ? (entry.headers as Record<string, string>) : {}),
        ...(isPlainObject(entry.http_headers) ? (entry.http_headers as Record<string, string>) : {}),
      };
      const envHeaders = isPlainObject(entry.env_http_headers)
        ? (entry.env_http_headers as Record<string, string>)
        : {};
      servers.push({
        name,
        transport,
        url,
        headers,
        envHeaders,
        ...(typeof entry.bearer_token_env_var === "string"
          ? { bearerTokenEnvVar: entry.bearer_token_env_var }
          : {}),
        disabled,
      });
    }
  }

  return {
    detectedClient: result.detectedClient ?? "claude-desktop",
    wrapperKey,
    servers,
  };
}

function looksLikePlaceholder(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  if (ENV_PLACEHOLDER_RE.test(trimmed)) return true;
  if (/^Bearer\s+\$\{[^}]+\}$/i.test(trimmed)) return true;
  if (/^<[^>]+>$/.test(trimmed)) return true;
  if (/^(YOUR|REPLACE|EXAMPLE|DUMMY|TEST)[_-]/i.test(trimmed)) return true;
  return false;
}

export function findHardcodedSecrets(input: unknown): SecretFinding[] {
  const findings: SecretFinding[] = [];
  if (!isPlainObject(input)) return findings;

  const wrapperKey = isPlainObject(input.mcp_servers)
    ? "mcp_servers"
    : isPlainObject(input.mcpServers)
      ? "mcpServers"
      : isPlainObject(input.servers)
        ? "servers"
        : null;

  if (!wrapperKey) return findings;
  const map = input[wrapperKey] as Record<string, unknown>;

  for (const [server, rawEntry] of Object.entries(map)) {
    if (!isPlainObject(rawEntry)) continue;
    for (const bagName of ["env", "headers", "http_headers"] as const) {
      const bag = rawEntry[bagName];
      if (!isPlainObject(bag)) continue;
      for (const [key, val] of Object.entries(bag)) {
        if (typeof val !== "string" || looksLikePlaceholder(val)) continue;
        const tokenPart = val.replace(/^Bearer\s+/i, "").trim();
        let matchedPrefix: string | null = null;
        for (const p of KNOWN_SECRET_PREFIXES) {
          if (p.re.test(tokenPart)) {
            matchedPrefix = p.name;
            break;
          }
        }
        if (matchedPrefix) {
          findings.push({
            path: `${wrapperKey}.${server}.${bagName}.${key}`,
            server,
            field: `${bagName}.${key}`,
            reason: `Looks like a hardcoded ${matchedPrefix}; move to an environment variable reference.`,
          });
        } else if (SENSITIVE_KEY_RE.test(key) && tokenPart.length >= 16) {
          findings.push({
            path: `${wrapperKey}.${server}.${bagName}.${key}`,
            server,
            field: `${bagName}.${key}`,
            reason: `Sensitive key "${key}" holds a literal value instead of an env placeholder.`,
          });
        }
      }
    }
  }
  return findings;
}
