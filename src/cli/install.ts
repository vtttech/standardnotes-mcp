#!/usr/bin/env node
import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { storedAccounts } from "../sn/session.js";
import { isMainModule } from "./isMain.js";
import { claudeCodeAddArgs, shellQuote } from "./clients.js";

/** Config key for this server in MCP client configs (renamed in 3.0.0). */
export const SERVER_KEY = "standardnotes-mcp";
const LEGACY_SERVER_KEY = "mcp-standardnotes";

type Target = "desktop" | "code";

export interface InstallEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface ResolvedPaths {
  /** Absolute path to the Node.js binary that will run the server. */
  node: string;
  /** Absolute path to dist/index.js (the MCP server entrypoint). */
  server: string;
}

/** Returns absolute paths for node + the server entrypoint. */
export function resolvePaths(): ResolvedPaths {
  const here = dirname(fileURLToPath(import.meta.url));
  // The server entrypoint is always the BUILT artifact (dist/index.js) —
  // even when this CLI runs from src/ via tsx (`npm run setup`).
  const runningFromSrc = here.replace(/\\/g, "/").endsWith("src/cli");
  const server = runningFromSrc
    ? resolve(here, "..", "..", "dist", "index.js")
    : resolve(here, "..", "index.js");
  return { node: process.execPath, server };
}

export function desktopConfigPath(): string {
  const p = platform();
  if (p === "darwin") {
    return join(
      homedir(),
      "Library",
      "Application Support",
      "Claude",
      "claude_desktop_config.json",
    );
  }
  if (p === "win32") {
    const appdata = process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
    return join(appdata, "Claude", "claude_desktop_config.json");
  }
  throw new Error(
    `Claude Desktop is not available on ${p}. Use \`standardnotes-mcp-install code\` for Claude Code instead.`,
  );
}

async function readJsonOrEmpty(path: string): Promise<Record<string, unknown>> {
  if (!existsSync(path)) return {};
  const raw = await readFile(path, "utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `Existing config at ${path} is not valid JSON; refusing to overwrite. (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
  }
}

async function backupOnce(path: string): Promise<string | null> {
  if (!existsSync(path)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = `${path}.bak-${stamp}`;
  await copyFile(path, backup);
  return backup;
}

/** Emails that have a stored keychain session (empty when none). */
export async function storedSessionEmails(): Promise<string[]> {
  return storedAccounts();
}

export async function pickEmail(): Promise<string> {
  if (process.env.SN_EMAIL) return process.env.SN_EMAIL;
  const accounts = await storedAccounts();
  if (accounts.length === 1 && accounts[0]) return accounts[0];
  if (accounts.length === 0) {
    throw new Error(
      "No stored Standard Notes session found. Run `standardnotes-mcp-login` first.",
    );
  }
  // Multiple accounts — prompt
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
  process.stdout.write("Multiple sessions found. Pick which email to use:\n");
  accounts.forEach((a, i) => process.stdout.write(`  [${i + 1}] ${a}\n`));
  const answer = await new Promise<string>((res) =>
    rl.question("Number: ", (a) => {
      rl.close();
      res(a.trim());
    }),
  );
  const idx = Number(answer) - 1;
  const choice = accounts[idx];
  if (!choice) throw new Error(`Invalid selection: ${answer}`);
  return choice;
}

/**
 * Env keys setup owns. On re-install these come only from the new entry
 * (SN_READ_TAGS is removed when the new scope is the whole vault); every
 * other key already in the client's config, such as a hand-added
 * SN_DENY_TAGS or SN_READ_ONLY, is kept.
 */
export const MANAGED_ENV_KEYS = ["SN_EMAIL", "SN_CLIENT_NAME", "SN_READ_TAGS"] as const;

export function buildEntry(
  paths: ResolvedPaths,
  email: string,
  clientName?: string,
  readTags?: string[],
): InstallEntry {
  const env: Record<string, string> = { SN_EMAIL: email };
  if (clientName !== undefined && clientName !== "") {
    env.SN_CLIENT_NAME = clientName;
  }
  if (readTags !== undefined && readTags.length > 0) {
    env.SN_READ_TAGS = readTags.join(",");
  }
  return {
    command: paths.node,
    args: [paths.server],
    env,
  };
}

/** Config file location for Cursor (mcpServers-style JSON). */
export function cursorConfigPath(): string {
  return join(homedir(), ".cursor", "mcp.json");
}

function envOf(entry: unknown): Record<string, string> {
  if (typeof entry !== "object" || entry === null) return {};
  const env = (entry as { env?: unknown }).env;
  if (typeof env !== "object" || env === null) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

/**
 * The env of this server's existing entry in an mcpServers-style config
 * (current key, else the pre-3.0.0 one), or null when there is none or the
 * file can't be read. Used to offer the current folder scope as the default.
 */
export async function existingServerEnv(
  configPath: string,
): Promise<Record<string, string> | null> {
  try {
    const config = await readJsonOrEmpty(configPath);
    const servers = config.mcpServers as Record<string, unknown> | undefined;
    if (!servers) return null;
    const entry = servers[SERVER_KEY] ?? servers[LEGACY_SERVER_KEY];
    return entry === undefined ? null : envOf(entry);
  } catch {
    return null;
  }
}

/** Merge a server entry into any mcpServers-style JSON config file. */
export async function installJsonConfig(opts: {
  configPath: string;
  entry: InstallEntry;
  serverKey?: string;
}): Promise<{ configPath: string; backup: string | null }> {
  await mkdir(dirname(opts.configPath), { recursive: true });
  const backup = await backupOnce(opts.configPath);
  const config = await readJsonOrEmpty(opts.configPath);
  const servers =
    (config.mcpServers as Record<string, unknown> | undefined) ?? {};
  const key = opts.serverKey ?? SERVER_KEY;
  // Keep env settings setup doesn't manage (SN_DENY_TAGS, SN_READ_ONLY, ...)
  // from the existing entry, so re-running setup never silently drops them.
  const previousEnv = {
    ...(!opts.serverKey ? envOf(servers[LEGACY_SERVER_KEY]) : {}),
    ...envOf(servers[key]),
  };
  for (const k of MANAGED_ENV_KEYS) delete previousEnv[k];
  // Replace the pre-3.0.0 key rather than leaving a duplicate server.
  if (!opts.serverKey) delete servers[LEGACY_SERVER_KEY];
  servers[key] = { ...opts.entry, env: { ...previousEnv, ...opts.entry.env } };
  config.mcpServers = servers;
  await writeFile(
    opts.configPath,
    JSON.stringify(config, null, 2) + "\n",
    "utf8",
  );
  return { configPath: opts.configPath, backup };
}

export async function installDesktop(opts: {
  email: string;
  paths: ResolvedPaths;
  clientName?: string;
  readTags?: string[];
  configPath?: string;
}): Promise<{ configPath: string; backup: string | null }> {
  return installJsonConfig({
    configPath: opts.configPath ?? desktopConfigPath(),
    entry: buildEntry(opts.paths, opts.email, opts.clientName, opts.readTags),
  });
}

export async function printCodeInstructions(
  paths: ResolvedPaths,
  email: string,
  clientName?: string,
  readTags?: string[],
): Promise<void> {
  const args = claudeCodeAddArgs(paths, buildEntry(paths, email, clientName, readTags).env);
  process.stdout.write(
    "For Claude Code, run this command (it uses the `claude` CLI):\n\n",
  );
  process.stdout.write(`  claude ${args.map(shellQuote).join(" ")}\n\n`);
  process.stdout.write(
    "If you don't have the `claude` CLI installed, add the same JSON entry manually to ~/.claude.json under `mcpServers`.\n",
  );
}

function parseTargets(argv: string[]): Target[] {
  const targets: Target[] = [];
  for (const a of argv) {
    if (a === "desktop" || a === "code") {
      if (!targets.includes(a)) targets.push(a);
    } else {
      throw new Error(
        `Unknown argument: "${a}". Usage: standardnotes-mcp-install [desktop] [code]`,
      );
    }
  }
  if (targets.length === 0) targets.push("desktop");
  return targets;
}

async function main(): Promise<void> {
  const targets = parseTargets(process.argv.slice(2));
  const paths = resolvePaths();
  if (!existsSync(paths.server)) {
    throw new Error(
      `Could not find the MCP server entrypoint at ${paths.server}. ` +
        `Reinstall the package: \`npm install -g standardnotes-mcp\`.`,
    );
  }
  const email = await pickEmail();

  for (const t of targets) {
    if (t === "desktop") {
      try {
        const { configPath, backup } = await installDesktop({ email, paths });
        process.stdout.write(
          `Updated Claude Desktop config at ${configPath}\n`,
        );
        if (backup) {
          process.stdout.write(`(previous config backed up to ${backup})\n`);
        }
        process.stdout.write(
          "Quit Claude Desktop fully (⌘Q on macOS) and relaunch to pick up the change.\n",
        );
      } catch (err) {
        process.stderr.write(
          `Desktop install failed: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        process.exitCode = 1;
      }
    } else if (t === "code") {
      await printCodeInstructions(paths, email);
    }
  }
}

// Don't auto-run when imported (e.g. from login.ts or tests).
if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(
      `${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}

