#!/usr/bin/env node
import readline from "node:readline";
import { existsSync } from "node:fs";
import {
  buildEntry,
  cursorConfigPath,
  installDesktop,
  installJsonConfig,
  pickEmail,
  printCodeInstructions,
  resolvePaths,
  type ResolvedPaths,
} from "./install.js";

/**
 * Interactive, client-agnostic MCP setup. Unlike the old login-flow prompt
 * (Claude-only, removed in v1.1.0), this standalone command wires the
 * server into any number of AI clients in one run and pins each one's
 * governance identity (SN_CLIENT_NAME) in its config — the anchor that
 * per-AI frontmatter rules (ai-<name>: ...) match against.
 */

type Wiring = "claude-desktop" | "claude-code" | "cursor" | "manual";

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
  { label: "Lumo (Proton)", defaultName: "lumo", wiring: "manual" },
  { label: "Cursor", defaultName: "cursor", wiring: "cursor" },
  { label: "Other (enter a name)", defaultName: "", wiring: "manual" },
];

async function wire(
  choice: ClientChoice,
  clientName: string,
  email: string,
  paths: ResolvedPaths,
): Promise<void> {
  if (choice.wiring === "claude-desktop") {
    const { configPath, backup } = await installDesktop({
      email,
      paths,
      clientName,
    });
    process.stdout.write(`  Updated Claude Desktop config at ${configPath}\n`);
    if (backup) process.stdout.write(`  (previous config backed up to ${backup})\n`);
    process.stdout.write("  Quit Claude Desktop fully and relaunch to pick up the change.\n");
    return;
  }
  if (choice.wiring === "cursor") {
    const { configPath, backup } = await installJsonConfig({
      configPath: cursorConfigPath(),
      entry: buildEntry(paths, email, clientName),
    });
    process.stdout.write(`  Updated Cursor config at ${configPath}\n`);
    if (backup) process.stdout.write(`  (previous config backed up to ${backup})\n`);
    process.stdout.write("  Restart Cursor to pick up the change.\n");
    return;
  }
  if (choice.wiring === "claude-code") {
    await printCodeInstructions(paths, email, clientName);
    return;
  }
  // manual: print a ready-to-paste snippet
  process.stdout.write(
    `  Add this to ${choice.label}'s MCP server config:\n\n`,
  );
  process.stdout.write(
    JSON.stringify(
      { mcpServers: { "mcp-standardnotes": buildEntry(paths, email, clientName) } },
      null,
      2,
    ) + "\n\n",
  );
}

async function main(): Promise<void> {
  const paths = resolvePaths();
  if (!existsSync(paths.server)) {
    throw new Error(
      `Server entrypoint not found at ${paths.server}. Run \`npm run build\` first.`,
    );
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
    const email = await pickEmail();

    process.stdout.write("\nWhich AI clients should use this MCP server?\n");
    process.stdout.write("(enter numbers separated by commas, e.g. 1,3)\n");
    CHOICES.forEach((c, i) =>
      process.stdout.write(`  [${i + 1}] ${c.label}\n`),
    );
    const picks = (await ask("Numbers: "))
      .split(",")
      .map((s) => Number(s.trim()) - 1)
      .filter((n) => Number.isInteger(n));
    const selected: ClientChoice[] = [];
    for (const n of picks) {
      const c = CHOICES[n];
      if (!c) throw new Error(`Invalid selection: ${n + 1}`);
      if (!selected.includes(c)) selected.push(c);
    }
    if (selected.length === 0) throw new Error("No clients selected.");

    process.stdout.write(
      "\nGovernance identity (SN_CLIENT_NAME): notes can carry per-AI rules like\n" +
        "`ai-claude: no-access` — the name entered here is what those rules match.\n" +
        "It is written into each client's config, so the AI cannot change it.\n\n",
    );

    const wired: Array<{ label: string; name: string }> = [];
    for (const choice of selected) {
      process.stdout.write(`${choice.label}:\n`);
      const answer = await ask(
        `  Identity name${choice.defaultName ? ` [${choice.defaultName}]` : ""}: `,
      );
      const clientName = answer || choice.defaultName;
      if (clientName === "") {
        throw new Error(`An identity name is required for ${choice.label}.`);
      }
      if (!/^[a-z0-9-]+$/i.test(clientName)) {
        throw new Error(
          "Identity must be letters, digits, and dashes only (it becomes a frontmatter key suffix).",
        );
      }
      await wire(choice, clientName, email, paths);
      wired.push({ label: choice.label, name: clientName });
    }

    process.stdout.write("\nDone. Governance identities:\n");
    for (const w of wired) {
      process.stdout.write(
        `  ${w.label} → "${w.name}" (matches frontmatter ai-${w.name}: ...)\n`,
      );
    }
    process.stdout.write(
      "\nTip for sensitive notes — default-deny is fail-safe:\n" +
        "  ai: no-access            (hidden from every AI)\n" +
        `  ai-${wired[0]?.name ?? "kimi"}: ok   (…except this one)\n` +
        "With that pattern, a mistyped identity keeps the note hidden instead\n" +
        "of exposing it. Verify any time via the sn://status resource, which\n" +
        "reports the active client identity.\n",
    );
  } finally {
    rl.close();
  }
}

const isMain = (() => {
  try {
    return (
      import.meta.url === new URL(`file://${process.argv[1]}`).href ||
      process.argv[1]?.endsWith("setup.ts") === true ||
      process.argv[1]?.endsWith("setup.js") === true
    );
  } catch {
    return true;
  }
})();
if (isMain) {
  main().catch((err) => {
    process.stderr.write(
      `${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
