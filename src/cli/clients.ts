import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import type { ResolvedPaths } from "./install.js";

/**
 * Finding which AI apps are installed, and adding the server to Claude Code
 * through its own CLI. Probes are injectable so the logic is testable.
 */

export interface Probes {
  /** Whether a path exists. */
  exists(path: string): boolean;
  /** Whether a command is on the PATH. */
  hasCommand(name: string): boolean;
  /** Claude Desktop's config file path, or null on unsupported platforms. */
  desktopConfigPath(): string | null;
}

export type Detectable = "claude-desktop" | "claude-code" | "cursor";

/** How a client gets its settings: a written JSON file, a CLI, a form, or a pasted snippet. */
export type Wiring = "claude-desktop" | "claude-code" | "cursor" | "lumo" | "manual";

export interface ClientChoice {
  label: string;
  defaultName: string;
  wiring: Wiring;
}

/** The AI apps setup offers, in display order. Shared by the terminal and the web wizard. */
export const CLIENT_CHOICES: ClientChoice[] = [
  { label: "Claude (Desktop app)", defaultName: "claude", wiring: "claude-desktop" },
  { label: "Claude Code (CLI)", defaultName: "claude", wiring: "claude-code" },
  { label: "ChatGPT", defaultName: "chatgpt", wiring: "manual" },
  { label: "Kimi Code (CLI)", defaultName: "kimi", wiring: "manual" },
  { label: "Lumo (Proton)", defaultName: "lumo", wiring: "lumo" },
  { label: "Cursor", defaultName: "cursor", wiring: "cursor" },
  { label: "Other (enter a name)", defaultName: "", wiring: "manual" },
];

/**
 * Apps that look installed. Claude Desktop and Cursor create their config
 * folder on first run; Claude Code is detected by its `claude` command.
 * Lumo, ChatGPT and others store their MCP settings somewhere this tool
 * doesn't write to, so they're never detected (the user picks them).
 */
export function detectInstalled(p: Probes): Set<Detectable> {
  const found = new Set<Detectable>();
  const desktop = p.desktopConfigPath();
  if (desktop !== null && p.exists(dirname(desktop))) found.add("claude-desktop");
  if (p.hasCommand("claude")) found.add("claude-code");
  if (p.exists(join(homedir(), ".cursor"))) found.add("cursor");
  return found;
}

export function commandOnPath(name: string): boolean {
  const finder = process.platform === "win32" ? "where" : "which";
  try {
    return spawnSync(finder, [name], { stdio: "ignore" }).status === 0;
  } catch {
    return false;
  }
}

export const realProbes = (desktopConfigPath: () => string): Probes => ({
  exists: existsSync,
  hasCommand: commandOnPath,
  desktopConfigPath: () => {
    try {
      return desktopConfigPath();
    } catch {
      return null;
    }
  },
});

/**
 * Lumo's Add MCP server form, field by field: each label on its own line and
 * each value flush left beneath it, so copying a value never picks up an
 * indent. Fields appear in the form's order.
 */
export function lumoFormText(entry: {
  command: string;
  args: string[];
  env: Record<string, string>;
}): string {
  const field = (label: string, value: string): string => `${label}\n${value}\n\n`;
  return (
    "In Lumo, open MCP settings and choose Add MCP server. Fill in each field\n" +
    "with the value under its name (copy the whole line):\n\n" +
    field("ID", "standardnotes-mcp") +
    field("Display name", "Standard Notes") +
    field("Description (optional)", "Search, read and edit notes in my Standard Notes vault.") +
    field("Transport", "Local (command)") +
    field("Command", entry.command) +
    field("Args (one per line)", entry.args.join("\n")) +
    field(
      "Environment (one per line)",
      Object.entries(entry.env)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n"),
    ) +
    "Secret environment\n(leave empty: your session is in the OS keychain)\n\n" +
    'Click Add server, then ask Lumo "how many notes are in my vault?" to check it works.\n'
  );
}

export type Selection =
  | { kind: "picked"; indexes: number[] }
  | { kind: "error"; message: string };

/**
 * What the user typed at the app list → 0-based indexes. Enter accepts the
 * apps found on this computer (none found: skip); "0" or "none" skips.
 */
export function parseSelection(raw: string, count: number, detected: number[]): Selection {
  const t = raw.trim().toLowerCase();
  if (t === "") return { kind: "picked", indexes: [...detected] };
  if (t === "0" || t === "none") return { kind: "picked", indexes: [] };
  const parts = t.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const indexes: number[] = [];
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 1 || n > count) {
      return { kind: "error", message: `Pick numbers from 1 to ${count}.` };
    }
    if (!indexes.includes(n - 1)) indexes.push(n - 1);
  }
  return { kind: "picked", indexes };
}

/**
 * Arguments for `claude mcp add`: options, then the server name, then `--` and
 * the command to run. `--scope user` makes the server available in every
 * project, not just the current folder.
 *
 * The name must come BEFORE the --env flags: `claude mcp add` reads every value
 * after --env as another KEY=VALUE, so a name placed after them was taken for an
 * environment variable and the server was never added ("required option
 * --env missing value" / a junk env entry).
 */
export function claudeCodeAddArgs(
  paths: ResolvedPaths,
  env: Record<string, string>,
): string[] {
  const envArgs = Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
  return [
    "mcp",
    "add",
    "--scope",
    "user",
    "standardnotes-mcp",
    ...envArgs,
    "--",
    paths.node,
    paths.server,
  ];
}

/** Quote one argument for display, or for cmd.exe on Windows. */
export function shellQuote(arg: string): string {
  return /^[A-Za-z0-9_\-.,/:=@]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`;
}

/**
 * Runs `claude` with these arguments. On Windows the CLI is usually a .cmd
 * shim, which only starts through the shell, so arguments are quoted.
 */
export function runClaude(args: string[]): { ok: boolean; output: string } {
  const win = process.platform === "win32";
  const res = win
    ? spawnSync(["claude", ...args.map(shellQuote)].join(" "), {
        shell: true,
        encoding: "utf8",
      })
    : spawnSync("claude", args, { encoding: "utf8" });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`.trim();
  return { ok: res.status === 0, output };
}
