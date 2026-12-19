#!/usr/bin/env node
/**
 * Web setup wizard.
 *
 * The same steps as the terminal `standardnotes-mcp-setup` - sign in when
 * there is no stored session, pick the AI apps, give each a name and a tag
 * scope, write their configs - asked as forms on a page served from 127.0.0.1
 * by this process. No new dependencies and the same functions underneath:
 * createClientFromLogin, detectInstalled, installDesktop, installJsonConfig,
 * runClaude, lumoFormText.
 *
 * Security shape: bound to 127.0.0.1; every URL carries a random one-time
 * token; state changes are POSTs; no-store + a per-page CSP nonce; the
 * password goes from the browser straight to this process and is never logged
 * or stored (the session lands in the OS keychain, as with the CLI).
 */
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import {
  buildEntry,
  cursorConfigPath,
  desktopConfigPath,
  desktopInstallLines,
  existingServerEnv,
  installDesktop,
  installJsonConfig,
  resolvePaths,
  storedSessionEmails,
  type InstallEntry,
  type InstallResult,
  type ResolvedPaths,
} from "./install.js";
import {
  CLIENT_CHOICES,
  claudeCodeAddArgs,
  detectInstalled,
  lumoFormText,
  realProbes,
  runClaude,
  shellQuote,
  type ClientChoice,
  type Detectable,
} from "./clients.js";
import { createClientFromLogin, createClientFromSession } from "../sn/client.js";

const serverUrl = (): string => process.env.SN_SERVER_URL ?? "https://api.standardnotes.com";

/** Everything the wizard touches outside its own process; tests inject fakes. */
export interface WebSetupDeps {
  paths(): ResolvedPaths;
  storedEmails(): Promise<string[]>;
  /** Log in with the password (and MFA code when the account needs one). Stores the keychain session. */
  login(email: string, password: string, mfa: string): Promise<void>;
  /** Folder titles in the vault, or null when they can't be read. */
  listTags(email: string): Promise<string[] | null>;
  detected(): Set<Detectable>;
  desktopConfigPath(): string | null;
  cursorConfigPath(): string;
  existingEnv(configPath: string): Promise<Record<string, string> | null>;
  installDesktop(opts: {
    email: string;
    paths: ResolvedPaths;
    clientName?: string;
    readTags?: string[];
  }): Promise<InstallResult>;
  installJson(opts: { configPath: string; entry: InstallEntry }): Promise<InstallResult>;
  addToClaudeCode(env: Record<string, string>): { ok: boolean; output: string };
}

const realDeps: WebSetupDeps = {
  paths: () => resolvePaths(),
  storedEmails: () => storedSessionEmails(),
  login: async (email, password, mfa) => {
    await createClientFromLogin({ serverUrl: serverUrl(), email }, password, async () => {
      if (!mfa) {
        throw new Error("This account uses two-factor authentication. Enter the 6-digit code and submit again.");
      }
      return mfa;
    });
  },
  listTags: async (email) => {
    try {
      const client = await createClientFromSession({ serverUrl: serverUrl(), email });
      return (await client.listTags()).map((t) => t.title);
    } catch {
      return null;
    }
  },
  detected: () => {
    try {
      return detectInstalled(realProbes(desktopConfigPath));
    } catch {
      return new Set<Detectable>();
    }
  },
  desktopConfigPath: () => {
    try {
      return desktopConfigPath();
    } catch {
      return null;
    }
  },
  cursorConfigPath: () => cursorConfigPath(),
  existingEnv: (configPath) => existingServerEnv(configPath),
  installDesktop: (opts) => installDesktop(opts),
  installJson: (opts) => installJsonConfig(opts),
  addToClaudeCode: (env) => {
    const paths = resolvePaths();
    const args = claudeCodeAddArgs(paths, env);
    let res = runClaude(args);
    if (!res.ok && /already exists/i.test(res.output)) {
      runClaude(["mcp", "remove", "--scope", "user", "standardnotes-mcp"]);
      res = runClaude(args);
    }
    return res;
  },
};

export interface WebSetupOptions {
  /** Fixed port (tests); default: a random free port. */
  port?: number;
  /** How long the link stays valid; default 10 minutes. */
  ttlMs?: number;
  /** Open the page in the default browser (tests pass a no-op). */
  openBrowser?: (url: string) => void;
  /** Where to print the link; default stdout. */
  log?: (line: string) => void;
  deps?: Partial<WebSetupDeps>;
}

export interface WiredResult {
  label: string;
  ok: boolean;
  lines: string[];
  code?: { hint: string; text: string };
}

export interface WebSetupOutcome {
  email: string | null;
  wired: Array<{ label: string; ok: boolean }>;
  closedBy: "user" | "timeout";
}

interface Answer {
  name: string;
  readTags: string[];
}

interface State {
  email: string | null;
  choices: ClientChoice[];
  idx: number;
  answers: Record<string, Answer>;
  tagList: string[] | null;
  tagListLoaded: boolean;
  results: WiredResult[];
}

const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;justify-content:center;align-items:flex-start;padding:44px 24px;background:#101418;color:#e7edf2;
  font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
.card{width:100%;max-width:1040px;background:#171d24;border:1px solid #2a3440;border-radius:16px;
  padding:34px 40px;box-shadow:0 14px 48px rgba(0,0,0,.45)}
.card.narrow{max-width:480px}
h1{font-size:23px;margin:0 0 6px}
.lede{margin:0 0 20px;color:#93a3b3;font-size:14.5px}
label{display:block;font-size:14px;color:#b7c4d0;margin:14px 0 6px}
input[type=text],input[type=email],input[type=password]{width:100%;padding:11px 13px;border-radius:8px;border:1px solid #33404d;background:#0e1318;color:#e7edf2;font:inherit}
input:focus{outline:2px solid #4c8dd6;outline-offset:1px;border-color:#4c8dd6}
button{margin-top:20px;width:100%;padding:12px 16px;border-radius:8px;border:0;background:#3b7dd8;color:#fff;font:600 16px inherit;cursor:pointer}
button.ghost{background:#1d2732;color:#cbd7e2;border:1px solid #33404d}
.note{margin-top:16px;padding:11px 14px;border-radius:8px;background:#111820;border:1px solid #223040;color:#93a3b3;font-size:13px}
.err{background:#2a1517;border-color:#5c2a2e;color:#f0b4ba}
.ok{background:#12251a;border-color:#245636;color:#b9e6c6}
code{font-family:ui-monospace,Consolas,monospace;color:#cbd7e2}
.addr{color:#6f8194;font-size:12.5px;margin-top:14px}
.apps{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;margin-top:10px}
.chk{display:flex;gap:10px;align-items:flex-start;padding:11px 13px;border:1px solid #223040;border-radius:8px;background:#111820;margin:0}
.chk input{margin-top:4px;accent-color:#3b7dd8}
.chk .lbl{flex:1;font-size:14.5px}
.chk .hint{display:block;color:#7f8fa0;font-size:12px}
.pill{font-size:11px;border:1px solid #245636;color:#9fdcb4;border-radius:999px;padding:1px 8px;margin-left:6px;white-space:nowrap}
.cols{display:grid;grid-template-columns:minmax(260px,1fr) 1.25fr;gap:26px;align-items:start;margin-top:4px}
.tags{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;margin-top:8px}
.row{display:flex;gap:12px;align-items:stretch}
.row button{margin-top:22px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(400px,1fr));gap:14px;margin-top:6px}
.cards .note{margin-top:0}
pre{white-space:pre-wrap;word-break:break-word;background:#0e1318;border:1px solid #223040;border-radius:8px;padding:12px;font-size:12.5px;color:#cbd7e2;margin:8px 0 0}
button.copy{margin-top:8px;width:auto;padding:6px 12px;font-size:12.5px}
.path{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:#cbd7e2;word-break:break-all}
a{color:#7db4f0}
@media (max-width:820px){body{padding:20px 12px}.card{padding:24px 20px}.cols{grid-template-columns:1fr}}`;

let lastNonce = "";

function page(body: string, narrow = false): string {
  lastNonce = randomBytes(16).toString("base64url");
  const script = `<script nonce="${lastNonce}">
document.querySelectorAll("button.copy").forEach((b) => b.addEventListener("click", () => {
  const v = b.getAttribute("data-copy") || "";
  navigator.clipboard.writeText(v).then(() => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1200); });
}));</script>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Standard Notes — setup</title><style>${STYLE}</style></head><body><main class="card${narrow ? " narrow" : ""}">${body}${script}</main></body></html>`;
}

const plain = (title: string, text: string): string =>
  page(`<h1>${esc(title)}</h1><p class="lede">${esc(text)}</p>`, true);

const scopeText = (env: Record<string, string> | null): string => {
  const tags = (env?.SN_READ_TAGS ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t !== "");
  return tags.length ? `only ${tags.join(", ")}` : "the whole vault";
};

const isDetected = (c: ClientChoice, d: Set<Detectable>): boolean =>
  c.wiring === "claude-desktop"
    ? d.has("claude-desktop")
    : c.wiring === "claude-code"
      ? d.has("claude-code")
      : c.wiring === "cursor"
        ? d.has("cursor")
        : false;

const appHint = (c: ClientChoice): string =>
  c.wiring === "claude-desktop"
    ? "Writes its MCP config file, with a timestamped backup of the old one."
    : c.wiring === "claude-code"
      ? "Runs `claude mcp add --scope user` for you."
      : c.wiring === "cursor"
        ? "Writes Cursor's mcp.json, with a backup."
        : c.wiring === "lumo"
          ? "Shows the fields to fill in Lumo's Add MCP server form."
          : "Copy-ready settings to paste.";

function loginPage(opts: { token: string; error?: string; email?: string }): string {
  const email = opts.email ?? process.env.SN_EMAIL ?? "";
  return page(
    `
    <h1>Sign in to Standard Notes</h1>
    <p class="lede">This page is served by your own computer — the address bar reads <code>127.0.0.1</code>, not standardnotes.com. The password goes to this process, then to <code>${esc(serverUrl())}</code>, and is discarded; the session is stored in your OS keychain.</p>
    <form method="post" action="/login?t=${opts.token}">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username" value="${esc(email)}" required autofocus>
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <label for="mfa">Two-factor code <span style="color:#6f8194">(only if enabled)</span></label>
      <input id="mfa" name="mfa" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="16">
      <button type="submit">Sign in</button>
    </form>
    ${opts.error ? `<div class="note err">${esc(opts.error)}</div>` : ""}`,
    true,
  );
}

function accountPage(opts: { token: string; emails: string[] }): string {
  const envEmail = process.env.SN_EMAIL ?? "";
  const items = opts.emails
    .map(
      (e) =>
        `<label class="chk"><input type="radio" name="email" value="${esc(e)}"${e === envEmail ? " checked" : ""}><span class="lbl">${esc(e)}</span></label>`,
    )
    .join("");
  return page(
    `
    <h1>Which Standard Notes account?</h1>
    <p class="lede">Several sessions are stored in your keychain. Pick the one this setup is for.</p>
    <form method="post" action="/account?t=${opts.token}">
      <div class="apps">${items}</div>
      <button type="submit">Continue</button>
    </form>
    <p class="addr">Need a different account? <a href="/login?t=${opts.token}&amp;switch=1">Sign in with another account</a>.</p>`,
    true,
  );
}

function appsPage(opts: {
  token: string;
  email: string;
  detected: Set<Detectable>;
  existing: Array<Record<string, string> | null>;
  error?: string;
}): string {
  const items = CLIENT_CHOICES.map((c, i) => {
    const found = isDetected(c, opts.detected);
    const env = opts.existing[i] ?? null;
    const connected = env !== null;
    const badge =
      (connected ? '<span class="pill">connected</span>' : "") +
      (found ? '<span class="pill">found on this computer</span>' : "");
    const current = connected
      ? ` Currently: name <code>${esc(env.SN_CLIENT_NAME ?? "(none)")}</code>, sees ${esc(scopeText(env))}.`
      : "";
    return `<label class="chk"><input type="checkbox" name="app" value="${i}"${found || connected ? " checked" : ""}>
      <span class="lbl">${esc(c.label)}${badge}
      <span class="hint">${esc(appHint(c))}${current}</span></span></label>`;
  }).join("");
  return page(`
    <h1>Which AI apps should use Standard Notes?</h1>
    <p class="lede">Signed in as <code>${esc(opts.email)}</code>. Tick the apps to connect — connected or found ones are already ticked.</p>
    <form method="post" action="/apps?t=${opts.token}">
      <div class="apps">${items}</div>
      <button type="submit">Continue</button>
    </form>
    ${opts.error ? `<div class="note err">${esc(opts.error)}</div>` : ""}
    <p class="addr">Apps that already have an entry show what they see now; a re-run keeps everything you don't change.</p>`);
}

function scopePage(opts: {
  token: string;
  app: ClientChoice;
  step: number;
  total: number;
  name: string;
  tags: string[];
  chosen: string[];
  current: string | null;
  error?: string;
}): string {
  const chosen = new Set(opts.chosen);
  const tagItems = opts.tags
    .map(
      (t) =>
        `<label class="chk"><input type="checkbox" name="tag" value="${esc(t)}"${chosen.has(t) ? " checked" : ""}><span class="lbl">${esc(t)}</span></label>`,
    )
    .join("");
  const last = opts.step === opts.total;
  return page(`
    <h1>${esc(opts.app.label)}</h1>
    <p class="lede">App ${opts.step} of ${opts.total}. Two questions, then it is wired.${opts.current ?? ""}</p>
    <form method="post" action="/scope?t=${opts.token}">
      <div class="cols">
        <div>
          <label for="name">Name for this app (letters, digits, dashes)</label>
          <input id="name" name="name" type="text" value="${esc(opts.name)}" required>
          <div class="note">Per-note rules match this name: a note with <code>ai-${esc(opts.name || opts.app.defaultName || "claude")}: no-access</code> in its frontmatter is hidden from this app.</div>
        </div>
        <div>
          <label>Which tags may it see? <span style="color:#6f8194">(tick none = the whole vault)</span></label>
          <div class="tags">${tagItems}</div>
        </div>
      </div>
      <div class="row">
        <button class="ghost" type="submit" name="back" value="1">Back</button>
        <button type="submit">${last ? "Connect" : "Next"}</button>
      </div>
    </form>
    ${opts.error ? `<div class="note err">${esc(opts.error)}</div>` : ""}
    <p class="addr">Step 3 of 3 — name and tag scope.</p>`);
}

function donePage(opts: { token: string; email: string; results: WiredResult[] }): string {
  const cards = opts.results
    .map((r) => {
      const lines = r.lines.map((l) => `<div class="note">${esc(l.trim())}</div>`).join("");
      const code = r.code
        ? `<div class="note">${esc(r.code.hint)}</div><pre>${esc(r.code.text)}</pre><button class="copy" type="button" data-copy="${esc(r.code.text)}">Copy</button>`
        : "";
      const badge = r.ok ? '<span class="pill">done</span>' : '<span class="pill" style="border-color:#5c2a2e;color:#f0b4ba">needs a hand</span>';
      return `<div class="note" style="border-color:#30485c"><b>${esc(r.label)}</b>${badge}${lines}${code}</div>`;
    })
    .join("");
  return page(`
    <h1>${opts.results.every((r) => r.ok) ? "Connected" : "Partly connected"}</h1>
    <p class="lede">Signed in as <code>${esc(opts.email)}</code>. What happened, per app:</p>
    <div class="cards">${cards}</div>
    <div class="note ok">Quit and reopen each app above so it picks up the new settings. Then ask it about your notes — <code>server_status</code> confirms the sync.</div>
    <form method="post" action="/close?t=${opts.token}"><button type="submit">Close</button></form>`);
}

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk: Buffer) => {
      data += chunk.toString("utf8");
      if (data.length > 32768) reject(new Error("request too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function openInBrowser(url: string): void {
  try {
    const [cmd, args] =
      process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : process.platform === "darwin"
          ? ["open", [url]]
          : ["xdg-open", [url]];
    spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
  } catch {
    /* the link is printed anyway */
  }
}

/** The config file the wizard reads or writes for this app, or null for manual clients. */
function configPathFor(deps: WebSetupDeps, c: ClientChoice): string | null {
  if (c.wiring === "claude-desktop") return deps.desktopConfigPath();
  if (c.wiring === "cursor") return deps.cursorConfigPath();
  return null;
}

/** This app's entry as it is on disk now (re-run support), or null. */
async function existingFor(deps: WebSetupDeps, c: ClientChoice): Promise<Record<string, string> | null> {
  const p = configPathFor(deps, c);
  if (p === null) return null;
  try {
    return await deps.existingEnv(p);
  } catch {
    return null;
  }
}

/** Write one app's settings (or prepare the copy-ready text for the manual ones). */
async function wireOne(deps: WebSetupDeps, state: State, app: ClientChoice): Promise<WiredResult> {
  const paths = deps.paths();
  const email = state.email ?? "";
  const answer = state.answers[app.label] ?? { name: "", readTags: [] };
  const clientName = answer.name || undefined;
  const entry = buildEntry(paths, email, clientName, answer.readTags);
  try {
    if (app.wiring === "claude-desktop") {
      const r = await deps.installDesktop({
        email,
        paths,
        ...(clientName !== undefined ? { clientName } : {}),
        readTags: answer.readTags,
      });
      return { label: app.label, ok: true, lines: desktopInstallLines(r) };
    }
    if (app.wiring === "cursor") {
      const r = await deps.installJson({ configPath: deps.cursorConfigPath(), entry });
      const lines = [`Updated Cursor config at ${r.configPath}`];
      if (r.backup !== null) lines.push(`(previous config backed up to ${r.backup})`);
      lines.push("Restart Cursor to pick up the change.");
      return { label: app.label, ok: true, lines };
    }
    if (app.wiring === "claude-code") {
      const res = deps.addToClaudeCode(entry.env);
      if (res.ok) {
        return {
          label: app.label,
          ok: true,
          lines: ["Added to Claude Code (all projects). Restart any open Claude Code sessions."],
        };
      }
      const cmd = `claude ${claudeCodeAddArgs(paths, entry.env).map(shellQuote).join(" ")}`;
      return {
        label: app.label,
        ok: false,
        lines: [
          `Couldn't add it to Claude Code automatically${res.output ? `: ${res.output}` : ""}. Run this by hand:`,
        ],
        code: { hint: "Run in a terminal", text: cmd },
      };
    }
    if (app.wiring === "lumo") {
      return {
        label: app.label,
        ok: true,
        lines: ["Fill these into Lumo's Add MCP server form (one value per field):"],
        code: { hint: "Lumo's settings", text: lumoFormText(entry) },
      };
    }
    const json = JSON.stringify({ mcpServers: { "standardnotes-mcp": entry } }, null, 2);
    return {
      label: app.label,
      ok: true,
      lines: [`Add this to ${app.label}'s MCP server config:`],
      code: { hint: "MCP server config (JSON)", text: json },
    };
  } catch (err) {
    return {
      label: app.label,
      ok: false,
      lines: [`Failed: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
}

export async function runWebSetup(opts: WebSetupOptions = {}): Promise<WebSetupOutcome> {
  const deps: WebSetupDeps = { ...realDeps, ...(opts.deps ?? {}) };
  const log = opts.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const openBrowser = opts.openBrowser ?? openInBrowser;
  const ttlMs = opts.ttlMs ?? 10 * 60 * 1000;
  const token = randomBytes(24).toString("base64url");
  const startedAt = Date.now();

  const state: State = {
    email: null,
    choices: [],
    idx: 0,
    answers: {},
    tagList: null,
    tagListLoaded: false,
    results: [],
  };

  // A stored keychain session skips the sign-in page.
  const storedEmails = await deps.storedEmails().catch(() => [] as string[]);
  let needsAccountChoice = false;
  if (storedEmails.length === 1) {
    state.email = storedEmails[0] ?? null;
  } else if (storedEmails.length > 1) {
    const envEmail = process.env.SN_EMAIL;
    if (envEmail !== undefined && storedEmails.includes(envEmail)) state.email = envEmail;
    else needsAccountChoice = true;
  }

  const tokenOk = (given: string): boolean =>
    given.length === token.length && timingSafeEqual(Buffer.from(given), Buffer.from(token));

  const safeDetected = (): Set<Detectable> => {
    try {
      return deps.detected();
    } catch {
      return new Set<Detectable>();
    }
  };

  let finish: (closedBy: "user" | "timeout") => void = () => {};

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const send = (status: number, html: string): void => {
        res.writeHead(status, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${lastNonce}'; form-action 'self'`,
        });
        res.end(html);
      };
      const redirect = (path: string): void => {
        res.writeHead(303, { Location: `${path}?t=${token}`, "Cache-Control": "no-store" });
        res.end();
      };
      if (Date.now() - startedAt > ttlMs) {
        send(410, plain("Link expired", "Start setup again."));
        return;
      }
      if (!tokenOk(url.searchParams.get("t") ?? "")) {
        send(403, plain("Forbidden", "Bad or missing token."));
        return;
      }
      try {
        const form = req.method === "POST" ? new URLSearchParams(await readBody(req)) : null;

        if (url.pathname === "/") {
          redirect(state.email !== null ? "/apps" : needsAccountChoice ? "/account" : "/login");
          return;
        }
        if (url.pathname === "/login") {
          if (form === null) {
            if (state.email !== null && url.searchParams.get("switch") !== "1") {
              redirect("/apps");
              return;
            }
            send(200, loginPage({ token }));
            return;
          }
          const email = (form.get("email") ?? "").trim();
          const password = form.get("password") ?? "";
          const mfa = (form.get("mfa") ?? "").trim();
          if (!email || !password) {
            send(400, loginPage({ token, email, error: "Email and password are required." }));
            return;
          }
          try {
            await deps.login(email, password, mfa);
          } catch (err) {
            send(400, loginPage({ token, email, error: err instanceof Error ? err.message : String(err) }));
            return;
          }
          state.email = email;
          state.tagList = null;
          state.tagListLoaded = false;
          log(`  signed in: ${email}`);
          redirect("/apps");
          return;
        }
        if (url.pathname === "/account") {
          if (storedEmails.length === 0) {
            redirect("/login");
            return;
          }
          if (form === null) {
            send(200, accountPage({ token, emails: storedEmails }));
            return;
          }
          const pick = (form.get("email") ?? "").trim();
          if (!storedEmails.includes(pick)) {
            send(400, accountPage({ token, emails: storedEmails }));
            return;
          }
          state.email = pick;
          redirect("/apps");
          return;
        }
        if (url.pathname === "/apps") {
          if (state.email === null) {
            redirect(needsAccountChoice ? "/account" : "/login");
            return;
          }
          const detected = safeDetected();
          const existing = await Promise.all(CLIENT_CHOICES.map((c) => existingFor(deps, c)));
          if (form === null) {
            send(200, appsPage({ token, email: state.email, detected, existing }));
            return;
          }
          const pickedIdx = [
            ...new Set(
              form
                .getAll("app")
                .map((v) => Number(v))
                .filter((n) => Number.isInteger(n) && n >= 0 && n < CLIENT_CHOICES.length),
            ),
          ];
          const picked = pickedIdx
            .map((i) => CLIENT_CHOICES[i])
            .filter((c): c is ClientChoice => c !== undefined);
          if (picked.length === 0) {
            send(400, appsPage({ token, email: state.email, detected, existing, error: "Pick at least one app." }));
            return;
          }
          state.choices = picked;
          state.idx = 0;
          state.answers = {};
          state.results = [];
          log(`  apps: ${picked.map((c) => c.label).join(", ")}`);
          redirect("/scope");
          return;
        }
        if (url.pathname === "/scope") {
          if (state.email === null) {
            redirect("/login");
            return;
          }
          const app = state.choices[state.idx];
          if (app === undefined) {
            redirect("/apps");
            return;
          }
          if (!state.tagListLoaded) {
            state.tagListLoaded = true;
            state.tagList = await deps.listTags(state.email);
          }
          const priorAnswer = state.answers[app.label];
          const existingEnv = priorAnswer === undefined ? await existingFor(deps, app) : null;
          const existingTags = (existingEnv?.SN_READ_TAGS ?? "")
            .split(",")
            .map((t) => t.trim())
            .filter((t) => t !== "");
          const tagsOffered = [
            ...new Set([...(state.tagList ?? []), ...existingTags, ...(priorAnswer?.readTags ?? [])]),
          ];
          const name = priorAnswer?.name ?? existingEnv?.SN_CLIENT_NAME ?? app.defaultName;
          const chosen = priorAnswer !== undefined ? priorAnswer.readTags : existingTags;
          const current =
            existingEnv !== null
              ? ` Currently: name <code>${esc(existingEnv.SN_CLIENT_NAME ?? "(none)")}</code>, sees ${esc(scopeText(existingEnv))}.`
              : null;
          const view = {
            token,
            app,
            step: state.idx + 1,
            total: state.choices.length,
            tags: tagsOffered,
            chosen,
            current,
          };
          if (form === null) {
            send(200, scopePage({ ...view, name }));
            return;
          }
          if (form.get("back") === "1") {
            if (state.idx > 0) state.idx--;
            redirect("/scope");
            return;
          }
          const wantName = (form.get("name") ?? "").trim();
          if (!/^[a-z0-9-]+$/i.test(wantName)) {
            send(400, scopePage({ ...view, name: wantName, error: "Letters, digits and dashes only." }));
            return;
          }
          const readTags = form
            .getAll("tag")
            .map((t) => t.trim())
            .filter((t) => t !== "");
          state.answers[app.label] = { name: wantName, readTags };
          log(`  ${app.label}: name=${wantName}, sees ${readTags.length ? readTags.join(",") : "the whole vault"}`);
          if (state.idx + 1 < state.choices.length) {
            state.idx++;
            redirect("/scope");
            return;
          }
          // Last app: write every selected app's settings now.
          state.results = [];
          for (const c of state.choices) {
            state.results.push(await wireOne(deps, state, c));
          }
          log(`  wired: ${state.results.map((r) => `${r.label}${r.ok ? "" : " (needs a hand)"}`).join(", ")}`);
          redirect("/done");
          return;
        }
        if (url.pathname === "/done") {
          if (state.results.length === 0) {
            redirect("/apps");
            return;
          }
          send(200, donePage({ token, email: state.email ?? "", results: state.results }));
          return;
        }
        if (url.pathname === "/close" && form !== null) {
          send(200, plain("Done", "You can close this tab."));
          setTimeout(() => finish("user"), 200).unref();
          return;
        }
        send(404, plain("Not found", ""));
      } catch (err) {
        send(500, plain("Something went wrong", err instanceof Error ? err.message : String(err)));
      }
    })();
  });

  const outcome = await new Promise<WebSetupOutcome>((resolve) => {
    let done = false;
    let timer: NodeJS.Timeout | undefined;
    const settle = (closedBy: "user" | "timeout"): void => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      resolve({
        email: state.email,
        wired: state.results.map((r) => ({ label: r.label, ok: r.ok })),
        closedBy,
      });
    };
    finish = settle;
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      const addr = server.address();
      const port = addr !== null && typeof addr === "object" ? addr.port : 0;
      const link = `http://127.0.0.1:${port}/?t=${token}`;
      log("");
      log(`standardnotes-mcp — web setup${state.email !== null ? ` (${state.email})` : ""}`);
      log(`  open: ${link}`);
      log("  one-time link; it closes itself when you click Close.");
      openBrowser(link);
      timer = setTimeout(() => {
        log("  timed out waiting; closing.");
        settle("timeout");
      }, ttlMs);
      timer.unref();
    });
  });
  return outcome;
}





