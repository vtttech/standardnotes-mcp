#!/usr/bin/env node
import readline from "node:readline";
import { existsSync } from "node:fs";
import {
  buildEntry,
  cursorConfigPath,
  desktopConfigPath,
  existingServerEnv,
  installDesktop,
  installJsonConfig,
  pickEmail,
  printCodeInstructions,
  resolvePaths,
  storedSessionEmails,
  type ResolvedPaths,
} from "./install.js";
import { runLogin } from "./login.js";
import { folderHint, parseFolderAnswer } from "./folders.js";
import {
  claudeCodeAddArgs,
  lumoFormText,
  detectInstalled,
  parseSelection,
  realProbes,
  runClaude,
} from "./clients.js";
import { createClientFromSession } from "../sn/client.js";
import { isMainModule } from "./isMain.js";

/**
 * Interactive, client-agnostic MCP setup. Wires the server into any number
 * of AI clients in one run and pins each one's governance identity
 * (SN_CLIENT_NAME) in its config — the anchor that per-AI frontmatter rules
 * (ai-<name>: ...) match against. When no usable keychain session exists it
 * runs the login flow first, so a fresh machine only needs this one command;
 * with a session already stored it goes straight to wiring, making it the
 * tool for changing client configs later.
 */

type Wiring = "claude-desktop" | "claude-code" | "cursor" | "lumo" | "manual";

interface ClientChoice {
  label: string;
  defaultName: string;
  wiring: Wiring;
}

const CHOICES: ClientChoice[] = [
  { label: "Claude (Desktop app)", defaultName: "claude", wiring: "claude-desktop" },
  { label: "Claude Code (CLI)", defaultName: "claude", wiring: "claude-code" },
  { label: "ChatGPT", defaultName: "chatgpt", wiring: "manual" },
  { label: "Kimi Code (CLI)", defaultName: "kimi", wiring: "manual" },
  { label: "Lumo (Proton)", defaultName: "lumo", wiring: "lumo" },
  { label: "Cursor", defaultName: "cursor", wiring: "cursor" },
  { label: "Other (enter a name)", defaultName: "", wiring: "manual" },
];

/** Config file setup writes for this client, when it writes one. */
function configFileFor(choice: ClientChoice): string | null {
  try {
    if (choice.wiring === "claude-desktop") return desktopConfigPath();
    if (choice.wiring === "cursor") return cursorConfigPath();
  } catch {
    // Claude Desktop doesn't exist on this platform.
  }
  return null;
}

/**
 * Folder titles in the vault, for checking what the user types. Reads the
 * vault with the stored session (the same full sync the server does at
 * start). null when that fails; names are then accepted unchecked.
 */
async function loadFolderTitles(email: string): Promise<string[] | null> {
  process.stdout.write("\nReading your tags from Standard Notes...\n");
  try {
    const client = await createClientFromSession({
      serverUrl: process.env.SN_SERVER_URL ?? "https://api.standardnotes.com",
      email,
    });
    return (await client.listTags()).map((t) => t.title);
  } catch (err) {
    process.stdout.write(
      `  Couldn't read your tags (${err instanceof Error ? err.message : String(err)}),\n` +
        "  so tag names you enter won't be checked. Type them exactly as in Standard Notes.\n",
    );
    return null;
  }
}

/**
 * Adds the server to Claude Code with its own CLI, for every project
 * (--scope user). An existing entry with this name is replaced, as setup
 * does for Claude Desktop. Returns false when it couldn't, after saying why;
 * the caller then prints the command to run by hand.
 */
function addToClaudeCode(paths: ResolvedPaths, env: Record<string, string>): boolean {
  const args = claudeCodeAddArgs(paths, env);
  let res = runClaude(args);
  if (!res.ok && /already exists/i.test(res.output)) {
    runClaude(["mcp", "remove", "--scope", "user", "standardnotes-mcp"]);
    res = runClaude(args);
  }
  if (res.ok) {
    process.stdout.write("  Added to Claude Code (all projects). Restart any open Claude Code sessions.\n");
    return true;
  }
  process.stdout.write(
    `  Couldn't add it automatically${res.output ? `: ${res.output}` : ""}\n`,
  );
  return false;
}

async function wire(
  choice: ClientChoice,
  clientName: string,
  email: string,
  paths: ResolvedPaths,
  readTags: string[],
): Promise<void> {
  if (choice.wiring === "claude-desktop") {
    const { configPath, backup } = await installDesktop({
      email,
      paths,
      clientName,
      readTags,
    });
    process.stdout.write(`  Updated Claude Desktop config at ${configPath}\n`);
    if (backup) process.stdout.write(`  (previous config backed up to ${backup})\n`);
    process.stdout.write("  Quit Claude Desktop fully and relaunch to pick up the change.\n");
    return;
  }
  if (choice.wiring === "cursor") {
    const { configPath, backup } = await installJsonConfig({
      configPath: cursorConfigPath(),
      entry: buildEntry(paths, email, clientName, readTags),
    });
    process.stdout.write(`  Updated Cursor config at ${configPath}\n`);
    if (backup) process.stdout.write(`  (previous config backed up to ${backup})\n`);
    process.stdout.write("  Restart Cursor to pick up the change.\n");
    return;
  }
  if (choice.wiring === "claude-code") {
    await printCodeInstructions(paths, email, clientName, readTags);
    return;
  }
  if (choice.wiring === "lumo") {
    // Lumo's settings are a form, not a JSON file: print field by field.
    // Values start at the left edge so a copied value carries no indent.
    process.stdout.write(lumoFormText(buildEntry(paths, email, clientName, readTags)));
    return;
  }
  // manual: print a ready-to-paste snippet
  process.stdout.write(
    `  Add this to ${choice.label}'s MCP server config:\n\n`,
  );
  process.stdout.write(
    JSON.stringify(
      { mcpServers: { "standardnotes-mcp": buildEntry(paths, email, clientName, readTags) } },
      null,
      2,
    ) + "\n\n",
  );
}

/**
 * Runs the guided setup. With `email` (just logged in by
 * standardnotes-mcp-login) it skips the account step and goes straight to
 * connecting AI clients.
 */
export async function runSetup(opts: { email?: string } = {}): Promise<void> {
  const paths = resolvePaths();
  if (!existsSync(paths.server)) {
    throw new Error(
      `Server entrypoint not found at ${paths.server}. ` +
        "In a source checkout run `npm run build` first; otherwise reinstall: `npm install -g standardnotes-mcp`.",
    );
  }
  if (process.stdin.isTTY !== true) {
    process.stdout.write(
      "Note: stdin is not a terminal, so line editing (backspace) may not work.\n" +
        "For a fully interactive run, start `standardnotes-mcp-setup` directly in a terminal.\n\n",
    );
  }
  // Resolve the account before opening the readline UI below: the login
  // flow uses its own stdin handling, so it must run before this
  // interface exists.
  const stored = opts.email !== undefined ? [] : await storedSessionEmails();
  const envEmail = process.env.SN_EMAIL;
  let email: string;
  if (opts.email !== undefined) {
    email = opts.email;
  } else if (
    stored.length === 0 ||
    (envEmail !== undefined && !stored.includes(envEmail))
  ) {
    process.stdout.write(
      stored.length === 0
        ? "No stored Standard Notes session — logging in first.\n\n"
        : `No stored session for ${envEmail} — logging in first.\n\n`,
    );
    email = await runLogin();
    process.stdout.write("\n");
  } else {
    email = await pickEmail();
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: process.stdin.isTTY === true,
  });
  // Queue-based line reader: works for interactive TTYs and piped stdin
  // alike (rl.question drops lines that arrive between questions).
  const queue: string[] = [];
  let waiter: ((line: string) => void) | null = null;
  rl.on("line", (line) => {
    const value = line.trim();
    if (waiter) {
      const w = waiter;
      waiter = null;
      w(value);
    } else {
      queue.push(value);
    }
  });
  rl.on("close", () => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w("");
    }
  });
  const ask = (q: string): Promise<string> => {
    process.stdout.write(q);
    const queued = queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((res) => {
      waiter = res;
    });
  };

  try {
    const found = detectInstalled(realProbes(desktopConfigPath));
    const detected = CHOICES.flatMap((c, i) =>
      c.wiring !== "lumo" && c.wiring !== "manual" && found.has(c.wiring) ? [i] : [],
    );
    process.stdout.write("\nWhich AI apps should use Standard Notes?\n");
    CHOICES.forEach((c, i) =>
      process.stdout.write(
        `  [${i + 1}] ${c.label}${detected.includes(i) ? "   (found on this computer)" : ""}\n`,
      ),
    );
    process.stdout.write(
      detected.length > 0
        ? `Enter numbers separated by commas, or press Enter for the apps found (${detected.map((i) => i + 1).join(", ")}). Type 0 to skip.\n`
        : "Enter numbers separated by commas, e.g. 1,3, or press Enter to skip for now.\n",
    );
    let selected: ClientChoice[] = [];
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const sel = parseSelection(await ask("Apps: "), CHOICES.length, detected);
      if (sel.kind === "error") {
        process.stdout.write(`  ${sel.message}\n`);
        continue;
      }
      selected = sel.indexes.map((i) => CHOICES[i] as ClientChoice);
      break;
    }
    if (selected.length === 0) {
      process.stdout.write(
        "\nNo clients connected. Run `standardnotes-mcp-setup` any time to connect one.\n",
      );
      return;
    }

    const askNameFor = async (): Promise<string> => {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const name = await ask(
          "  Name for this app (letters, digits, dashes): ",
        );
        if (/^[a-z0-9-]+$/i.test(name)) return name;
        process.stdout.write("  Letters, digits, and dashes only — try again.\n");
      }
    };

    // Folder list is read once, on first need (skipping clients costs nothing).
    let folderTitles: string[] | null | undefined;
    const askFolders = async (choice: ClientChoice): Promise<string[]> => {
      if (folderTitles === undefined) folderTitles = await loadFolderTitles(email);
      const configFile = configFileFor(choice);
      const current = configFile !== null ? await existingServerEnv(configFile) : null;
      const currentTags = (current?.SN_READ_TAGS ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t !== "");
      const hasCurrent = currentTags.length > 0;
      process.stdout.write(
        `\nWhich tags should ${choice.label} be able to see?\n` +
          "  Enter tag names separated by commas. It will see only notes with those\n" +
          "  tags (or their child tags); everything else is hidden from it.\n" +
          (hasCurrent
            ? `  Press Enter to keep the current setting (${currentTags.join(", ")}), or type "all" for the whole vault.\n`
            : "  Press Enter to let it see your whole vault.\n") +
          (folderTitles !== null ? `  Your tags: ${folderHint(folderTitles)}\n` : ""),
      );
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const ans = parseFolderAnswer(await ask("Tags: "), folderTitles, hasCurrent);
        if (ans.kind === "keep") return currentTags;
        if (ans.kind === "all") return [];
        if (ans.kind === "folders") return ans.folders;
        process.stdout.write(
          `  No tag named ${ans.names.map((n) => `"${n}"`).join(", ")}. Check the spelling against the list above.\n`,
        );
      }
    };

    const wired: Array<{ label: string; name: string; readTags: string[] }> = [];
    for (const choice of selected) {
      process.stdout.write(`\n── ${choice.label} ──\n`);
      // The app's name (SN_CLIENT_NAME) is what per-note rules like
      // "ai-lumo: no-access" match. Not asked: keep the name already in the
      // app's config, else use the app's default. Only "Other" has none.
      const configFile = configFileFor(choice);
      const currentName =
        configFile !== null ? (await existingServerEnv(configFile))?.SN_CLIENT_NAME : undefined;
      let clientName: string;
      if (currentName !== undefined && /^[a-z0-9-]+$/i.test(currentName)) {
        clientName = currentName;
      } else if (choice.defaultName !== "") {
        clientName = choice.defaultName;
      } else {
        clientName = await askNameFor();
      }
      const readTags = await askFolders(choice);
      if (choice.wiring === "claude-code" && found.has("claude-code")) {
        const yes = (
          await ask("Add it to Claude Code now (runs `claude mcp add`)? [Y/n]: ")
        ).toLowerCase();
        if (yes === "" || yes === "y" || yes === "yes") {
          if (!addToClaudeCode(paths, buildEntry(paths, email, clientName, readTags).env)) {
            await wire(choice, clientName, email, paths, readTags);
          }
          wired.push({ label: choice.label, name: clientName, readTags });
          continue;
        }
      }
      await wire(choice, clientName, email, paths, readTags);
      wired.push({ label: choice.label, name: clientName, readTags });
    }

    process.stdout.write("\nDone.\n");
    for (const w of wired) {
      process.stdout.write(
        `  ${w.label}: sees ${w.readTags.length > 0 ? `only ${w.readTags.join(", ")}` : "the whole vault"}; name "${w.name}"\n`,
      );
    }
    process.stdout.write(
      "\nThe name is what per-note rules match: a note with \"ai-" +
        `${wired[0]?.name ?? "lumo"}: no-access" in its frontmatter is hidden from that app.\n` +
        "To use a different name, change SN_CLIENT_NAME in the app's MCP settings.\n" +
        "More in the README: Per-note rules, and Limiting an AI to tags.\n",
    );
  } finally {
    rl.close();
  }
}

if (isMainModule(import.meta.url)) {
  runSetup().catch((err) => {
    process.stderr.write(
      `${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
