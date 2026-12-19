#!/usr/bin/env node
import readline from "node:readline";
import { logger } from "../security/logger.js";
import { createClientFromLogin } from "../sn/client.js";
import { parseConfigFlag } from "./install.js";
import { isMainModule } from "./isMain.js";

const CTRL_C = "\u0003";
const DEL = "";

function promptVisible(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function promptSilent(question: string): Promise<string> {
  if (typeof process.stdin.setRawMode !== "function") {
    // Piped/redirected stdin: no terminal, so nothing echoes the input.
    return promptVisible(question);
  }
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    const wasRaw = stdin.isRaw === true;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let input = "";
    const cleanup = (): void => {
      stdin.setRawMode(wasRaw);
      stdin.pause();
      stdin.removeListener("data", onData);
    };
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === CTRL_C) {
          cleanup();
          process.stdout.write("\n");
          reject(new Error("aborted"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(input);
          return;
        }
        if (ch === DEL || ch === "\b") {
          if (input.length > 0) {
            input = input.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        input += ch;
        process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

function prompt(question: string, silent = false): Promise<string> {
  return silent ? promptSilent(question) : promptVisible(question);
}

/**
 * Interactive login: prompts for credentials (email reused from SN_EMAIL
 * when set), derives keys, and stores the session in the OS keychain.
 * Returns the account email. Throws on failure after logging the cause
 * chain; callers decide how to exit.
 */
export async function runLogin(): Promise<string> {
  const serverUrl =
    process.env.SN_SERVER_URL ?? "https://api.standardnotes.com";
  const envEmail = process.env.SN_EMAIL;
  const email = envEmail ?? (await prompt("Email: "));
  if (!email) throw new Error("email is required");

  let password = await prompt("Password: ", true);
  if (!password) throw new Error("password is required");

  try {
    await createClientFromLogin(
      { serverUrl, email },
      password,
      async () => prompt("Two-factor code (6 digits): "),
    );
    password = "";
    logger.info("Login OK, session stored in keychain", { email, serverUrl });
    process.stdout.write("Login successful. Session saved in OS keychain.\n");
    return email;
  } catch (err) {
    // Drop the password from memory even though nothing reads it again.
    // eslint-disable-next-line no-useless-assignment
    password = "";
    const causes: string[] = [];
    let cur: unknown = err;
    while (cur instanceof Error) {
      causes.push(cur.message);
      cur = (cur as Error & { cause?: unknown }).cause;
    }
    logger.error("Login failed", {
      message: causes[0] ?? String(err),
      causes: causes.slice(1),
    });
    throw new Error("Login failed");
  }
}

// Don't auto-run when imported (e.g. from setup.ts).
// Run directly, login continues into the guided setup (name each AI client,
// write or print its MCP settings), so a new install needs this one command.
// Skipped with --no-setup or when stdin isn't a terminal (scripts).
if (isMainModule(import.meta.url)) {
  (async () => {
    // --config <path> picks the Claude Desktop config file outright (login
    // continues into setup, which writes it).
    const { configPath } = parseConfigFlag(process.argv.slice(2));
    if (configPath !== undefined) process.env.SN_CLAUDE_CONFIG = configPath;
    if (process.argv.includes("--web")) {
      // The same login + setup in the browser (a stored session skips the
      // sign-in page).
      const { runWebSetup } = await import("./webSetup.js");
      const outcome = await runWebSetup();
      if (outcome.closedBy === "timeout") process.exitCode = 1;
      return;
    }
    const email = await runLogin();
    if (process.argv.includes("--no-setup") || process.stdin.isTTY !== true) {
      process.stdout.write(
        "Run `standardnotes-mcp-setup` to connect your AI clients.\n",
      );
      return;
    }
    process.stdout.write("\nNext: connect your AI clients.\n");
    const { runSetup } = await import("./setup.js");
    await runSetup({ email });
  })().catch((err) => {
    // "Login failed" was already logged with its cause chain above.
    if (err instanceof Error && err.message !== "Login failed") {
      process.stderr.write(`${err.message}\n`);
    }
    process.exit(1);
  });
}
