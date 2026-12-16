# mcp-config-schema

TypeScript schemas, zero-dependency core validator, client-format detector, normalizer, and CLI for Model Context Protocol (MCP) client configuration files across **Claude Desktop**, **Cursor**, **VS Code**, **Windsurf**, and **Codex CLI**.

Built and maintained by [MCPez](https://mcpez.com/), which publishes hand-written MCP setup guides and an interactive [MCP config generator](https://mcpez.com/config-generator/).

## Supported Clients & Config Shapes

| Client | Config File(s) | Wrapper Key | Transport Fields |
| --- | --- | --- | --- |
| **Claude Desktop** | `claude_desktop_config.json` | `mcpServers` | `command`/`args`/`env` (stdio), `url`/`headers` (remote) |
| **Cursor** | `~/.cursor/mcp.json`, `.cursor/mcp.json` | `mcpServers` | `command`/`args`/`env`/`envFile`, `url`/`headers`/`auth` |
| **VS Code** | `~/.copilot/mcp-config.json`, `.mcp.json`, legacy `.vscode/mcp.json` | `mcpServers` or `servers` | `type`, `command`/`args`/`env`, `url`/`headers`, `tools`, `oauthClientId`, `inputs` |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` | `mcpServers` | `command`/`args`/`env`, `serverUrl` or `url` + `headers` |
| **Codex CLI** | `~/.codex/config.toml` (parsed object) | `mcp_servers` | `command`/`args`/`env`/`startup_timeout_sec`, `url`/`bearer_token_env_var`/`env_http_headers`/`oauth` |

## Subpath Exports

Pick the validator library already in your project, or use the zero-dependency core:

- `mcp-config-schema` / `mcp-config-schema/core` — zero-dependency structural validator, `detectClientFormat`, `normalizeMcpConfig`, and `findHardcodedSecrets`
- `mcp-config-schema/zod` — native **Zod 4** schemas (`zod >= 4.0.0`)
- `mcp-config-schema/valibot` — native **Valibot** schemas (`valibot >= 1.0.0`)
- `mcp-config-schema/arktype` — native **ArkType** schemas (`arktype >= 2.1.0` and `3.x`)

## Installation (from GitHub)

```bash
npm install github:TaroSchenker/mcp-config-schema
```

Or clone and build locally:

```bash
git clone https://github.com/TaroSchenker/mcp-config-schema.git
cd mcp-config-schema
npm install
npm test
```

## Usage

### Zero-Dependency Core

```ts
import {
  detectClientFormat,
  normalizeMcpConfig,
  validateMcpConfig,
  findHardcodedSecrets,
} from "mcp-config-schema/core";

const raw = {
  mcpServers: {
    postgres: {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-postgres"],
      env: { DATABASE_URL: "${DATABASE_URL}" },
    },
  },
};

const result = validateMcpConfig(raw);
if (result.ok) {
  console.log(detectClientFormat(raw)); // "claude-desktop"
  console.log(normalizeMcpConfig(raw));
  console.log(findHardcodedSecrets(raw)); // []
}
```

### Zod 4 Adapter

```ts
import { claudeDesktopConfigSchema, validateWithZod } from "mcp-config-schema/zod";

const parsed = claudeDesktopConfigSchema.safeParse(raw);
const unified = validateWithZod(raw, "vscode");
```

### Valibot Adapter

```ts
import * as v from "valibot";
import { cursorConfigSchema, validateWithValibot } from "mcp-config-schema/valibot";

const parsed = v.safeParse(cursorConfigSchema, raw);
const unified = validateWithValibot(raw, "cursor");
```

### ArkType Adapter

```ts
import { windsurfConfigType, validateWithArkType } from "mcp-config-schema/arktype";

const out = windsurfConfigType(raw);
const unified = validateWithArkType(raw, "windsurf");
```

### CLI

```bash
node dist/cli.js check ./mcp.json --adapter zod --check-secrets --normalize
node dist/cli.js check ./mcp.json --client vscode --adapter valibot --json
```

## Related Resources

- [MCPez — Hand-written MCP server setup guides](https://mcpez.com/)
- [MCPez Config Generator](https://mcpez.com/config-generator/)

## License

MIT
