export type ClientKind =
  | "claude-desktop"
  | "cursor"
  | "vscode"
  | "windsurf"
  | "codex";

export type TransportKind = "stdio" | "http" | "sse";

export interface StdioServerConfig {
  type?: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
  envFile?: string;
  cwd?: string;
  disabled?: boolean;
  enabled?: boolean;
  tools?: string[];
  startup_timeout_sec?: number;
  tool_timeout_sec?: number;
}

export interface RemoteServerConfig {
  type?: "http" | "sse" | "streamable-http";
  url?: string;
  serverUrl?: string;
  headers?: Record<string, string>;
  http_headers?: Record<string, string>;
  env_http_headers?: Record<string, string>;
  bearer_token_env_var?: string;
  oauthClientId?: string;
  auth?: {
    CLIENT_ID: string;
    CLIENT_SECRET?: string;
  };
  oauth?: {
    client_id: string;
    client_secret?: string;
    callback_port?: number;
  };
  disabled?: boolean;
  enabled?: boolean;
  tools?: string[];
}

export type ServerConfig = StdioServerConfig | RemoteServerConfig;

export interface VsCodeInputConfig {
  id: string;
  type: "promptString";
  description?: string;
  password?: boolean;
}

export interface ClaudeDesktopConfig {
  mcpServers: Record<string, ServerConfig>;
}

export interface CursorConfig {
  mcpServers: Record<string, ServerConfig>;
}

export interface VsCodeConfig {
  mcpServers?: Record<string, ServerConfig>;
  servers?: Record<string, ServerConfig>;
  inputs?: VsCodeInputConfig[];
}

export interface WindsurfConfig {
  mcpServers: Record<string, ServerConfig>;
}

export interface CodexConfig {
  mcp_servers: Record<string, ServerConfig>;
}

export type AnyMcpConfig =
  | ClaudeDesktopConfig
  | CursorConfig
  | VsCodeConfig
  | WindsurfConfig
  | CodexConfig;

export interface NormalizedStdioServer {
  name: string;
  transport: "stdio";
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
  disabled: boolean;
}

export interface NormalizedRemoteServer {
  name: string;
  transport: "http" | "sse";
  url: string;
  headers: Record<string, string>;
  envHeaders: Record<string, string>;
  bearerTokenEnvVar?: string;
  disabled: boolean;
}

export type NormalizedServer = NormalizedStdioServer | NormalizedRemoteServer;

export interface NormalizedMcpConfig {
  detectedClient: ClientKind;
  wrapperKey: "mcpServers" | "servers" | "mcp_servers";
  servers: NormalizedServer[];
}

export interface ValidationIssue {
  path: string;
  message: string;
  code: string;
}

export interface ValidationResult<T = AnyMcpConfig> {
  ok: boolean;
  data?: T;
  detectedClient?: ClientKind;
  issues: ValidationIssue[];
}

export interface SecretFinding {
  path: string;
  server: string;
  field: string;
  reason: string;
}
