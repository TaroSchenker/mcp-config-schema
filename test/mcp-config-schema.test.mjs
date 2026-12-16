import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  detectClientFormat,
  findHardcodedSecrets,
  isAllowedMcpUrl,
  normalizeMcpConfig,
  validateMcpConfig,
} from "../dist/core.js";
import { validateWithZod } from "../dist/zod.js";
import { validateWithValibot } from "../dist/valibot.js";
import { validateWithArkType } from "../dist/arktype.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(__dirname, "..", "dist", "cli.js");

const VALID_FIXTURES = {
  "claude-desktop": {
    mcpServers: {
      postgres: {
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-postgres"],
        env: { DATABASE_URL: "${DATABASE_URL}" },
      },
    },
  },
  cursor: {
    mcpServers: {
      slack: {
        url: "https://mcp.slack.com/mcp",
        headers: { Authorization: "Bearer ${SLACK_TOKEN}" },
        auth: { CLIENT_ID: "cursor-client-123" },
      },
    },
  },
  vscode: {
    mcpServers: {
      obsidian: {
        type: "http",
        url: "http://127.0.0.1:27123/mcp",
        headers: { Authorization: "Bearer ${OBSIDIAN_API_KEY}" },
        tools: ["*"],
      },
    },
  },
  "vscode-legacy": {
    servers: {
      github: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        env: { GITHUB_TOKEN: "${input:github_token}" },
      },
    },
    inputs: [
      {
        id: "github_token",
        type: "promptString",
        description: "GitHub token",
        password: true,
      },
    ],
  },
  windsurf: {
    mcpServers: {
      remoteDocs: {
        serverUrl: "https://docs.example.com/mcp",
        headers: { "X-Api-Key": "${DOCS_KEY}" },
      },
    },
  },
  codex: {
    mcp_servers: {
      zotero: {
        command: "uvx",
        args: ["zotero-mcp"],
        env: { ZOTERO_LOCAL: "true" },
        startup_timeout_sec: 30,
      },
      remoteApi: {
        url: "https://api.example.com/mcp",
        bearer_token_env_var: "EXAMPLE_TOKEN",
        env_http_headers: { "X-Workspace": "WORKSPACE_ID" },
      },
    },
  },
};

const ADAPTERS = [
  ["core", validateMcpConfig],
  ["zod", validateWithZod],
  ["valibot", validateWithValibot],
  ["arktype", validateWithArkType],
];

for (const [adapterName, validateFn] of ADAPTERS) {
  test(`[${adapterName}] accepts valid configs for all 5 MCP clients`, () => {
    for (const [label, fixture] of Object.entries(VALID_FIXTURES)) {
      const client = label === "vscode-legacy" ? "vscode" : label;
      const autoRes = validateFn(fixture);
      assert.equal(autoRes.ok, true, `${adapterName} auto failed for ${label}: ${JSON.stringify(autoRes.issues)}`);

      const explicitRes = validateFn(fixture, client);
      assert.equal(
        explicitRes.ok,
        true,
        `${adapterName} explicit(${client}) failed for ${label}: ${JSON.stringify(explicitRes.issues)}`
      );
    }
  });

  test(`[${adapterName}] rejects malformed & adversarial configs`, () => {
    const badCases = [
      ["null root", null, undefined],
      ["array root", [], undefined],
      ["missing wrapper", { foo: {} }, undefined],
      ["empty server map", { mcpServers: {} }, undefined],
      ["empty server name", { mcpServers: { "": { command: "npx" } } }, undefined],
      ["spaces in server name", { mcpServers: { "bad name": { command: "npx" } } }, undefined],
      ["missing command and url", { mcpServers: { broken: { args: ["-y"] } } }, undefined],
      ["empty command", { mcpServers: { broken: { command: "   " } } }, undefined],
      ["mixed command and url", { mcpServers: { both: { command: "npx", url: "https://example.com/mcp" } } }, undefined],
      ["duplicate url and serverUrl", { mcpServers: { dup: { url: "https://a.example/mcp", serverUrl: "https://b.example/mcp" } } }, undefined],
      ["javascript URL scheme", { mcpServers: { xss: { url: "javascript:alert(1)" } } }, undefined],
      ["file URL scheme", { mcpServers: { local: { url: "file:///etc/passwd" } } }, undefined],
      ["ftp URL scheme", { mcpServers: { ftp: { url: "ftp://example.com/mcp" } } }, undefined],
      ["malformed URL", { mcpServers: { bad: { url: "not-a-url" } } }, undefined],
      ["bad env value type", { mcpServers: { srv: { command: "node", env: { PORT: 3000 } } } }, undefined],
      ["bad env key name", { mcpServers: { srv: { command: "node", env: { "123-BAD": "x" } } } }, undefined],
      ["bad args element type", { mcpServers: { srv: { command: "node", args: [123] } } }, undefined],
      ["windsurf serverUrl rejected for cursor", VALID_FIXTURES.windsurf, "cursor"],
      ["codex wrapper rejected for claude-desktop", VALID_FIXTURES.codex, "claude-desktop"],
      ["claude wrapper rejected for codex", VALID_FIXTURES["claude-desktop"], "codex"],
    ];

    for (const [desc, payload, client] of badCases) {
      const res = validateFn(payload, client);
      assert.equal(res.ok, false, `${adapterName} unexpectedly accepted: ${desc}`);
      assert.ok(res.issues.length > 0, `${adapterName} returned no issues for: ${desc}`);
    }
  });
}

test("detectClientFormat identifies all 5 client formats", () => {
  assert.equal(detectClientFormat(VALID_FIXTURES["claude-desktop"]), "claude-desktop");
  assert.equal(detectClientFormat(VALID_FIXTURES.cursor), "cursor");
  assert.equal(detectClientFormat(VALID_FIXTURES.vscode), "vscode");
  assert.equal(detectClientFormat(VALID_FIXTURES["vscode-legacy"]), "vscode");
  assert.equal(detectClientFormat(VALID_FIXTURES.windsurf), "windsurf");
  assert.equal(detectClientFormat(VALID_FIXTURES.codex), "codex");
  assert.equal(detectClientFormat({}), null);
});

test("normalizeMcpConfig produces unified server descriptors", () => {
  const normCodex = normalizeMcpConfig(VALID_FIXTURES.codex);
  assert.equal(normCodex.detectedClient, "codex");
  assert.equal(normCodex.wrapperKey, "mcp_servers");
  assert.equal(normCodex.servers.length, 2);
  assert.equal(normCodex.servers[0].transport, "stdio");
  assert.equal(normCodex.servers[1].transport, "http");
  assert.equal(normCodex.servers[1].bearerTokenEnvVar, "EXAMPLE_TOKEN");

  const normWindsurf = normalizeMcpConfig(VALID_FIXTURES.windsurf);
  assert.equal(normWindsurf.detectedClient, "windsurf");
  assert.equal(normWindsurf.servers[0].transport, "http");
  assert.equal(normWindsurf.servers[0].url, "https://docs.example.com/mcp");
});

test("findHardcodedSecrets catches literal secrets while ignoring placeholders", () => {
  assert.deepEqual(findHardcodedSecrets(VALID_FIXTURES["claude-desktop"]), []);
  assert.deepEqual(findHardcodedSecrets(VALID_FIXTURES.cursor), []);

  const leaky = {
    mcpServers: {
      demo: {
        command: "npx",
        args: ["-y", "demo-mcp"],
        env: {
          OPENAI_API_KEY: "sk-proj-abcdefghijklmnopqrstuvwxyz123456",
          SAFE_REF: "${MY_TOKEN}",
        },
      },
      remote: {
        url: "https://api.example.com/mcp",
        headers: {
          Authorization: "Bearer ghp_1234567890abcdefghij1234567890",
        },
      },
    },
  };
  const findings = findHardcodedSecrets(leaky);
  assert.equal(findings.length, 2);
  assert.equal(findings[0].path, "mcpServers.demo.env.OPENAI_API_KEY");
  assert.equal(findings[1].path, "mcpServers.remote.headers.Authorization");
});

test("isAllowedMcpUrl only accepts http and https URLs", () => {
  assert.equal(isAllowedMcpUrl("https://mcpez.com/api/mcp"), true);
  assert.equal(isAllowedMcpUrl("http://127.0.0.1:8080/mcp"), true);
  assert.equal(isAllowedMcpUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedMcpUrl("file:///etc/hosts"), false);
  assert.equal(isAllowedMcpUrl(""), false);
});

test("CLI validates valid and invalid configs across all 4 adapters", () => {
  const validJson = JSON.stringify(VALID_FIXTURES.vscode);
  for (const adapter of ["core", "zod", "valibot", "arktype"]) {
    const out = execFileSync(
      process.execPath,
      [CLI_PATH, "check", "-", "--adapter", adapter, "--normalize", "--check-secrets", "--json"],
      { input: validJson, encoding: "utf8" }
    );
    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true, `CLI failed for adapter=${adapter}`);
    assert.equal(parsed.adapter, adapter);
    assert.equal(parsed.detectedClient, "vscode");
    assert.equal(parsed.normalized.servers.length, 1);
  }

  let failedCode = 0;
  try {
    execFileSync(
      process.execPath,
      [CLI_PATH, "check", "-", "--adapter", "zod", "--json"],
      { input: JSON.stringify({ mcpServers: { bad: { url: "ftp://example.com" } } }), encoding: "utf8" }
    );
  } catch (err) {
    failedCode = err.status;
  }
  assert.equal(failedCode, 1);
});
