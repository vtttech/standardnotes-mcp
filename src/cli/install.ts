#!/usr/bin/env node
import { readFile, writeFile, copyFile, mkdir } from "node:fs/promises";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { storedAccounts } from "../sn/session.js";
import { isMainModule } from "./isMain.js";
import { claudeCodeAddArgs, shellQuote } from "./clients.js";

/** The server's key in MCP client configs. */
export const SERVER_KEY = "standardnotes-mcp";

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

/** What stableNodePath needs to know. Injectable so it can be tested. */
export interface NodePathProbe {
  platform?: NodeJS.Platform;
  exists?: (path: string) => boolean;
  realpath?: (path: string) => string;
}

/** Homebrew's stable `node` links: Apple Silicon first, then Intel. */
const HOMEBREW_NODE_LINKS = ["/opt/homebrew/bin/node", "/usr/local/bin/node"] as const;

/**
 * The Node binary to write into client configs.
 *
 * On macOS a Homebrew `node` runs from a versioned Cellar path
 * (/opt/homebrew/Cellar/node/23.11.0/bin/node) that `brew upgrade node`
 * removes, leaving every config written with it pointing at a missing binary.
 * When the running binary is such a path and Homebrew's stable link resolves
 * to the same file, the link is written instead
 * (/opt/homebrew/bin/node, or /usr/local/bin/node on Intel). Anything else,
 * or no matching link, keeps the running binary's own path.
 */
export function stableNodePath(execPath: string, probe: NodePathProbe = {}): string {
  if ((probe.platform ?? process.platform) !== "darwin") return execPath;
  if (!execPath.includes("/Cellar/")) return execPath;
  const exists = probe.exists ?? existsSync;
  const realpath = probe.realpath ?? realpathSync;
  let target: string;
  try {
    target = realpath(execPath);
  } catch {
    return execPath;
  }
  for (const link of HOMEBREW_NODE_LINKS) {
    if (!exists(link)) continue;
    try {
      if (realpath(link) === target) return link;
    } catch {
      // Unreadable link: not the binary we are running. Try the next one.
    }
  }
  return execPath;
}

/** Absolute paths for node + the server entrypoint. */
export function resolvePaths(): ResolvedPaths {
  const here = dirname(fileURLToPath(import.meta.url));
  // The entrypoint is always the built dist/index.js, even when this CLI runs
  // from src/ via tsx (`npm run setup`).
  const fromSrc = here.replace(/\\/g, "/").endsWith("src/cli");
  const server = fromSrc ? resolve(here, "..", "..", "dist", "index.js") : resolve(here, "..", "index.js");
  return { node: stableNodePath(process.execPath), server };
}

/** The config file's name, the same in both Claude Desktop layouts. */
const CLAUDE_CONFIG_FILE = "claude_desktop_config.json";

/** Where Claude Desktop's config is, and how that was decided. */
export interface DesktopConfigLocation {
  path: string;
  /**
   * `override` = --config / SN_CLAUDE_CONFIG; `store` = the Microsoft Store
   * build's data folder; `store-package` = that build's package family, which
   * exists but has no data folder yet; `standard` = the installer's folder.
   */
  source: "override" | "store" | "store-package" | "standard";
  /** The config file exists already (it gets updated, not created). */
  existed: boolean;
  /** Its folder exists. False means install would create it - a guess. */
  folderExists: boolean;
}

/** What locateDesktopConfig needs to know. Injectable so it can be tested. */
export interface DesktopProbe {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  home?: string;
  isDir?: (path: string) => boolean;
  isFile?: (path: string) => boolean;
  subdirs?: (path: string) => string[];
}

const realProbe: Required<DesktopProbe> = {
  platform: platform(),
  env: process.env,
  home: homedir(),
  isDir: (path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  },
  isFile: (path) => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  subdirs: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch {
      return [];
    }
  },
};

/**
 * Claude Desktop's config file, and how it was found.
 *
 * macOS: ~/Library/Application Support/Claude. The Windows installer uses
 * %APPDATA%\Claude. The Microsoft Store (MSIX) build keeps its data in
 * %LOCALAPPDATA%\Claude-Data\<package family> and reads the config from there
 * â€” a write to %APPDATA%\Claude succeeds but is never read. The Store build is
 * checked first, but only when its data folder exists.
 *
 * `--config <path>` (carried in SN_CLAUDE_CONFIG) beats all detection.
 * `folderExists: false` means the location is a guess, so the caller tells the
 * user instead of creating a folder silently.
 */
export function locateDesktopConfig(probe: DesktopProbe = {}): DesktopConfigLocation {
  const p: Required<DesktopProbe> = {
    platform: probe.platform ?? realProbe.platform,
    env: probe.env ?? realProbe.env,
    home: probe.home ?? realProbe.home,
    isDir: probe.isDir ?? realProbe.isDir,
    isFile: probe.isFile ?? realProbe.isFile,
    subdirs: probe.subdirs ?? realProbe.subdirs,
  };
  const override = p.env.SN_CLAUDE_CONFIG?.trim();
  if (override) {
    const path = resolve(override);
    return {
      path,
      source: "override",
      existed: p.isFile(path),
      folderExists: p.isDir(dirname(path)),
    };
  }
  if (p.platform === "darwin") {
    const path = join(p.home, "Library", "Application Support", "Claude", CLAUDE_CONFIG_FILE);
    return { path, source: "standard", existed: p.isFile(path), folderExists: p.isDir(dirname(path)) };
  }
  if (p.platform !== "win32") {
    throw new Error(
      `Claude Desktop is not available on ${p.platform}. Use \`standardnotes-mcp-install code\` for Claude Code instead.`,
    );
  }
  const appData = p.env.APPDATA ?? join(p.home, "AppData", "Roaming");
  const localAppData = p.env.LOCALAPPDATA ?? join(p.home, "AppData", "Local");
  const standardDir = join(appData, "Claude");
  const standard = join(standardDir, CLAUDE_CONFIG_FILE);
  const storeData = join(localAppData, "Claude-Data");

  const storeDirs = p.subdirs(storeData);
  const storeDir =
    storeDirs.find((d) => p.isFile(join(storeData, d, CLAUDE_CONFIG_FILE))) ?? storeDirs[0];
  if (storeDir !== undefined) {
    const path = join(storeData, storeDir, CLAUDE_CONFIG_FILE);
    return { path, source: "store", existed: p.isFile(path), folderExists: true };
  }
  if (p.isFile(standard)) {
    return { path: standard, source: "standard", existed: true, folderExists: true };
  }
  // The Store build is installed (its package folder exists) but never ran, so
  // Claude-Data is empty. Its family folder is the lowercase package name.
  const family = p.subdirs(join(localAppData, "Packages")).find((d) => /^claude_/i.test(d));
  if (family !== undefined) {
    const dir = join(storeData, family.toLowerCase());
    return {
      path: join(dir, CLAUDE_CONFIG_FILE),
      source: "store-package",
      existed: false,
      folderExists: p.isDir(dir),
    };
  }
  return {
    path: standard,
    source: "standard",
    existed: false,
    folderExists: p.isDir(standardDir),
  };
}

export function desktopConfigPath(): string {
  return locateDesktopConfig().path;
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
    throw new Error("No stored Standard Notes session found. Run `standardnotes-mcp-login` first.");
  }
  // Multiple accounts â€” prompt.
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
 * (SN_READ_TAGS is dropped when the new scope is the whole vault); every other
 * key already in the client's config, such as a hand-added SN_DENY_TAGS or
 * SN_READ_ONLY, is kept.
 */
export const MANAGED_ENV_KEYS = ["SN_EMAIL", "SN_CLIENT_NAME", "SN_READ_TAGS"] as const;

export function buildEntry(
  paths: ResolvedPaths,
  email: string,
  clientName?: string,
  readTags?: string[],
  newNoteEditor?: string,
): InstallEntry {
  const env: Record<string, string> = { SN_EMAIL: email };
  if (clientName !== undefined && clientName !== "") env.SN_CLIENT_NAME = clientName;
  if (readTags !== undefined && readTags.length > 0) env.SN_READ_TAGS = readTags.join(",");
  // Left out unless asked for: SN_NEW_NOTE_EDITOR is not a managed key, so an
  // editor already set in the app's config stays as it is.
  if (newNoteEditor !== undefined && newNoteEditor !== "") env.SN_NEW_NOTE_EDITOR = newNoteEditor;
  return { command: paths.node, args: [paths.server], env };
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
    const entry = servers[SERVER_KEY];
    return entry === undefined ? null : envOf(entry);
  } catch {
    return null;
  }
}

/** What an install wrote, and what to warn about. */
export interface InstallResult {
  configPath: string;
  backup: string | null;
  /** The config folder did not exist and this call created it. */
  createdFolder: boolean;
  /** How Claude Desktop's config path was chosen (desktop installs only). */
  source?: DesktopConfigLocation["source"];
}

/** Merge a server entry into any mcpServers-style JSON config file. */
export async function installJsonConfig(opts: {
  configPath: string;
  entry: InstallEntry;
  serverKey?: string;
}): Promise<InstallResult> {
  // A missing folder is worth reporting: for Claude Desktop it means the
  // location was a guess, and the server may never be picked up.
  const folderExisted = existsSync(dirname(opts.configPath));
  await mkdir(dirname(opts.configPath), { recursive: true });
  const backup = await backupOnce(opts.configPath);
  const config = await readJsonOrEmpty(opts.configPath);
  const servers = (config.mcpServers as Record<string, unknown> | undefined) ?? {};
  const key = opts.serverKey ?? SERVER_KEY;
  // Keep env settings setup doesn't manage (SN_DENY_TAGS, SN_READ_ONLY, ...)
  // from the existing entry, so re-running setup never silently drops them.
  const previousEnv = envOf(servers[key]);
  for (const k of MANAGED_ENV_KEYS) delete previousEnv[k];
  servers[key] = { ...opts.entry, env: { ...previousEnv, ...opts.entry.env } };
  config.mcpServers = servers;
  await writeFile(opts.configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
  return { configPath: opts.configPath, backup, createdFolder: !folderExisted };
}

export async function installDesktop(opts: {
  email: string;
  paths: ResolvedPaths;
  clientName?: string;
  readTags?: string[];
  /** SN_NEW_NOTE_EDITOR for new notes when the app's config has none (paid accounts). */
  newNoteEditor?: string;
  configPath?: string;
}): Promise<InstallResult> {
  // With an explicit path there is nothing to detect (and no platform check:
  // a chosen file is written wherever it is).
  const location = opts.configPath === undefined ? locateDesktopConfig() : null;
  const result = await installJsonConfig({
    configPath: opts.configPath ?? (location as DesktopConfigLocation).path,
    entry: buildEntry(opts.paths, opts.email, opts.clientName, opts.readTags, opts.newNoteEditor),
  });
  return { ...result, source: location?.source ?? "override" };
}

/**
 * What to print after writing Claude Desktop's config: the full path (so it
 * can be checked against Settings > Developer > Edit Config), which layout was
 * found, and a warning when the folder had to be created.
 */
export function desktopInstallLines(r: InstallResult): string[] {
  const lines = [`  Updated Claude Desktop config at ${r.configPath}`];
  if (r.source === "store" || r.source === "store-package") {
    lines.push("  (the Microsoft Store build of Claude Desktop keeps its config here)");
  }
  if (r.backup !== null) lines.push(`  (previous config backed up to ${r.backup})`);
  if (r.createdFolder) {
    lines.push(
      "  Note: that folder did not exist, so it was created. If Claude never shows the server,",
      "  open Claude Desktop > Settings > Developer > Edit Config to see which file it reads,",
      '  then re-run with --config "<that file>" (or set SN_CLAUDE_CONFIG to it).',
    );
  }
  lines.push("  Quit Claude Desktop fully and relaunch to pick up the change.");
  return lines;
}

/**
 * `--config <path>` / `--config=<path>`: the Claude Desktop config file to
 * write, for an install this tool can't find on its own. The rest of argv is
 * returned for the caller's own arguments.
 */
export function parseConfigFlag(argv: string[]): { configPath?: string; rest: string[] } {
  const rest: string[] = [];
  let configPath: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--config") {
      const value = argv[i + 1];
      if (value === undefined || value === "") throw new Error("--config needs a path: --config <path>");
      configPath = value;
      i++;
    } else if (arg.startsWith("--config=")) {
      const value = arg.slice("--config=".length);
      if (value === "") throw new Error("--config needs a path: --config=<path>");
      configPath = value;
    } else {
      rest.push(arg);
    }
  }
  return { configPath, rest };
}

export async function printCodeInstructions(
  paths: ResolvedPaths,
  email: string,
  clientName?: string,
  readTags?: string[],
): Promise<void> {
  const args = claudeCodeAddArgs(paths, buildEntry(paths, email, clientName, readTags).env);
  process.stdout.write("For Claude Code, run this command (it uses the `claude` CLI):\n\n");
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
        `Unknown argument: "${a}". Usage: standardnotes-mcp-install [desktop] [code] [--config <path>]`,
      );
    }
  }
  if (targets.length === 0) targets.push("desktop");
  return targets;
}

async function main(): Promise<void> {
  const { configPath: flag, rest } = parseConfigFlag(process.argv.slice(2));
  if (flag !== undefined) process.env.SN_CLAUDE_CONFIG = flag;
  const targets = parseTargets(rest);
  const paths = resolvePaths();
  if (!existsSync(paths.server)) {
    throw new Error(
      `Could not find the MCP server entrypoint at ${paths.server}. ` +
        "Reinstall the package: `npm install -g standardnotes-mcp`.",
    );
  }
  const email = await pickEmail();

  for (const t of targets) {
    if (t === "desktop") {
      try {
        const result = await installDesktop({ email, paths });
        for (const line of desktopInstallLines(result)) process.stdout.write(`${line}\n`);
      } catch (err) {
        process.stderr.write(`Desktop install failed: ${err instanceof Error ? err.message : String(err)}\n`);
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
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
