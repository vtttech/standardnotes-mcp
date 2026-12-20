#!/usr/bin/env node
import readline from "node:readline";
import { logger } from "../security/logger.js";
import { createClientFromLogin } from "../sn/client.js";
import { parseConfigFlag } from "./install.js";
import { isMainModule } from "./isMain.js";

const CTRL_C = "\u0003";
const BACKSPACE = "\b";

function ask(question: string): Promise<string> {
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

/** Read a password without echoing it; falls back to plain text when piped. */
function askSecret(question: string): Promise<string> {
  const stdin = process.stdin;
  if (typeof stdin.setRawMode !== "function") return ask(question);

  return new Promise((resolve, reject) => {
    process.stdout.write(question);
    const wasRaw = stdin.isRaw === true;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let entered = "";
    const finish = (): void => {
      stdin.setRawMode(wasRaw);
      stdin.pause();
      stdin.removeListener("data", onData);
    };
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === CTRL_C) {
          finish();
          process.stdout.write("\n");
          reject(new Error("aborted"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          finish();
          process.stdout.write("\n");
          resolve(entered);
          return;
        }
        if (ch === BACKSPACE || ch === "\u007f") {
          if (entered.length > 0) {
            entered = entered.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        entered += ch;
        process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

function prompt(question: string, silent = false): Promise<string> {
  return silent ? askSecret(question) : ask(question);
}

/**
 * Interactive login: prompts for credentials (email reused from SN_EMAIL when
 * set), derives keys, and stores the session in the OS keychain. Returns the
 * account email. Throws on failure after logging the cause chain; callers
 * decide how to exit.
 */
export async function runLogin(): Promise<string> {
  const serverUrl = process.env.SN_SERVER_URL ?? "https://api.standardnotes.com";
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
    let current: unknown = err;
    while (current instanceof Error) {
      causes.push(current.message);
      current = (current as Error & { cause?: unknown }).cause;
    }
    logger.error("Login failed", { message: causes[0] ?? String(err), causes: causes.slice(1) });
    throw new Error("Login failed");
  }
}

// Don't auto-run when imported (e.g. from setup.ts).
if (isMainModule(import.meta.url)) {
  (async () => {
    // --config <path> picks the Claude Desktop config file outright.
    const { configPath } = parseConfigFlag(process.argv.slice(2));
    if (configPath !== undefined) process.env.SN_CLAUDE_CONFIG = configPath;
    if (process.argv.includes("--web")) {
      const { runWebSetup } = await import("./webSetup.js");
      // Same flags as `standardnotes-mcp-setup --web`.
      const argv = process.argv.slice(2);
      const portIdx = argv.indexOf("--port");
      const port = portIdx >= 0 ? Number(argv[portIdx + 1]) : undefined;
      const outcome = await runWebSetup({
        ...(port !== undefined && Number.isFinite(port) ? { port } : {}),
        ...(argv.includes("--no-open") ? { openBrowser: () => undefined } : {}),
      });
      if (outcome.closedBy === "timeout") process.exitCode = 1;
      return;
    }
    const email = await runLogin();
    if (process.argv.includes("--no-setup") || process.stdin.isTTY !== true) {
      process.stdout.write("Run `standardnotes-mcp-setup` to connect your AI clients.\n");
      return;
    }
    process.stdout.write("\nNext: connect your AI clients.\n");
    const { runSetup } = await import("./setup.js");
    await runSetup({ email });
  })().catch((err) => {
    if (err instanceof Error && err.message !== "Login failed") {
      process.stderr.write(`${err.message}\n`);
    }
    process.exit(1);
  });
}