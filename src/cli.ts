#!/usr/bin/env node
import { readFileSync } from "node:fs";
import {
  findHardcodedSecrets,
  normalizeMcpConfig,
  validateMcpConfig,
} from "./core.js";
import type { ClientKind, ValidationResult } from "./types.js";

const VALID_CLIENTS = new Set<ClientKind>([
  "claude-desktop",
  "cursor",
  "vscode",
  "windsurf",
  "codex",
]);

type AdapterKind = "core" | "zod" | "valibot" | "arktype";

function printHelp(): void {
  console.log(`mcp-config-schema — validate & normalize MCP client configuration files

Usage:
  mcp-config-schema check <file|-> [options]

Options:
  --client <name>    claude-desktop | cursor | vscode | windsurf | codex | auto (default: auto)
  --adapter <name>   core | zod | valibot | arktype (default: core)
  --normalize        Print normalized server list when valid
  --check-secrets    Warn on likely hardcoded tokens in env/headers
  --json             Output machine-readable JSON
  -h, --help         Show this help

Setup guides and interactive generator: https://mcpez.com/config-generator/`);
}

async function runAdapter(
  adapter: AdapterKind,
  input: unknown,
  client?: ClientKind
): Promise<ValidationResult> {
  if (adapter === "core") return validateMcpConfig(input, client);
  if (adapter === "zod") {
    const mod = await import("./zod.js");
    return mod.validateWithZod(input, client);
  }
  if (adapter === "valibot") {
    const mod = await import("./valibot.js");
    return mod.validateWithValibot(input, client);
  }
  const mod = await import("./arktype.js");
  return mod.validateWithArkType(input, client);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    printHelp();
    process.exit(0);
  }

  let command = args[0];
  let idx = 1;
  if (command !== "check") {
    command = "check";
    idx = 0;
  }

  let filePath: string | null = null;
  let client: ClientKind | undefined;
  let adapter: AdapterKind = "core";
  let normalize = false;
  let checkSecrets = false;
  let jsonOut = false;

  for (; idx < args.length; idx++) {
    const arg = args[idx];
    if (arg === "--client") {
      const val = args[++idx];
      if (!val || (val !== "auto" && !VALID_CLIENTS.has(val as ClientKind))) {
        console.error(`Invalid --client value: ${val ?? ""}`);
        process.exit(2);
      }
      client = val === "auto" ? undefined : (val as ClientKind);
    } else if (arg === "--adapter") {
      const val = args[++idx];
      if (val !== "core" && val !== "zod" && val !== "valibot" && val !== "arktype") {
        console.error(`Invalid --adapter value: ${val ?? ""}`);
        process.exit(2);
      }
      adapter = val;
    } else if (arg === "--normalize") {
      normalize = true;
    } else if (arg === "--check-secrets") {
      checkSecrets = true;
    } else if (arg === "--json") {
      jsonOut = true;
    } else if (!filePath) {
      filePath = arg ?? null;
    } else {
      console.error(`Unexpected argument: ${arg}`);
      process.exit(2);
    }
  }

  if (!filePath) {
    console.error("Missing config file path (or '-' for stdin).");
    process.exit(2);
  }

  let raw: string;
  try {
    raw = filePath === "-" ? readFileSync(0, "utf8") : readFileSync(filePath, "utf8");
  } catch (err) {
    console.error(`Failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (jsonOut) {
      console.log(JSON.stringify({ ok: false, issues: [{ path: "$", code: "invalid_json", message }] }, null, 2));
    } else {
      console.error(`Invalid JSON: ${message}`);
    }
    process.exit(1);
  }

  const result = await runAdapter(adapter, parsed, client);
  const secrets = checkSecrets ? findHardcodedSecrets(parsed) : [];
  const normalized = result.ok && normalize ? normalizeMcpConfig(parsed, client) : undefined;

  if (jsonOut) {
    console.log(
      JSON.stringify(
        {
          ok: result.ok,
          adapter,
          detectedClient: result.detectedClient ?? null,
          issues: result.issues,
          ...(checkSecrets ? { secretWarnings: secrets } : {}),
          ...(normalized ? { normalized } : {}),
        },
        null,
        2
      )
    );
  } else if (result.ok) {
    console.log(
      `OK (${adapter}, client: ${result.detectedClient ?? "unknown"}): ${filePath}`
    );
    if (normalized) {
      console.log(JSON.stringify(normalized, null, 2));
    }
    for (const s of secrets) {
      console.warn(`WARN [${s.path}]: ${s.reason}`);
    }
  } else {
    console.error(`INVALID (${adapter}): ${filePath}`);
    for (const issue of result.issues) {
      console.error(`  - [${issue.path}] ${issue.message}`);
    }
    for (const s of secrets) {
      console.warn(`WARN [${s.path}]: ${s.reason}`);
    }
  }

  process.exit(result.ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
});
