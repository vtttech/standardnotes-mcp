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
import type { Plan } from "../sn/entitlement.js";

const serverUrl = (): string => process.env.SN_SERVER_URL ?? "https://api.standardnotes.com";

/** Everything the wizard touches outside its own process; tests inject fakes. */
export interface WebSetupDeps {
  paths(): ResolvedPaths;
  storedEmails(): Promise<string[]>;
  /** Log in with the password (and MFA code when the account needs one). Stores the keychain session. */
  login(email: string, password: string, mfa: string): Promise<void>;
  /**
   * Folder titles in the vault (null when they can't be read) and the
   * account's Standard Notes plan, which decides whether a plugin editor
   * (SN_NEW_NOTE_EDITOR) applies at all.
   */
  vault(email: string): Promise<{ tags: string[] | null; plan: Plan }>;
  /** The OS this runs on; decides the example paths shown for copy-paste clients. */
  platform(): NodeJS.Platform;
  detected(): Set<Detectable>;
  desktopConfigPath(): string | null;
  cursorConfigPath(): string;
  existingEnv(configPath: string): Promise<Record<string, string> | null>;
  installDesktop(opts: {
    email: string;
    paths: ResolvedPaths;
    clientName?: string;
    readTags?: string[];
    newNoteEditor?: string;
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
  vault: async (email) => {
    try {
      const client = await createClientFromSession({ serverUrl: serverUrl(), email });
      const tags = (await client.listTags()).map((t) => t.title);
      return { tags, plan: client.entitlement().plan };
    } catch {
      return { tags: null, plan: "unknown" };
    }
  },
  platform: () => process.platform,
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
  /** Nothing was written: the user pastes the settings into the app themselves. */
  manual?: boolean;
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
  /** An SN_NEW_NOTE_EDITOR value found in the connecting apps' current settings, if any. */
  pluginEditor: string | null;
  /** The account's Standard Notes plan, read with the vault's tags. */
  plan: Plan;
  results: WiredResult[];
}

const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

const STYLE = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;justify-content:center;align-items:flex-start;padding:44px 24px;background:#f8f9fc;color:#313944;
  font:16px/1.55 "Avenir Next","Lato",system-ui,-apple-system,"Segoe UI",sans-serif}
.card{width:100%;max-width:1200px;min-width:0;background:#fff;border:1px solid #ccd2da;border-radius:12px;
  padding:40px 48px;box-shadow:0 12px 32px rgba(24,24,24,.08)}
.card.narrow{max-width:480px}
h1{font-size:26px;margin:0 0 8px;color:#181818;letter-spacing:-.01em}
.lede{margin:0 0 20px;color:#63666b;font-size:15px}
label{display:block;font-size:14px;color:#313944;margin:14px 0 6px}
input[type=text],input[type=email],input[type=password]{width:100%;padding:11px 13px;border-radius:6px;border:1px solid #ccd2da;background:#fff;color:#181818;font:inherit}
input:focus{outline:2px solid #086dd6;outline-offset:1px;border-color:#086dd6}
button{margin-top:20px;width:100%;padding:12px 16px;border-radius:6px;border:0;background:#086dd6;color:#fff;font:600 16px inherit;cursor:pointer}
button:hover{background:#0e5cc9}
button.ghost{background:#fff;color:#086dd6;border:1px solid #ccd2da}
button.ghost:hover{background:#f8f9fc}
.note{margin-top:16px;padding:12px 15px;border-radius:8px;background:#f8f9fc;border:1px solid #ccd2da;color:#313944;font-size:14px;overflow-wrap:anywhere}
.note b{color:#181818}
.err{background:#fdecea;border-color:#ef473e;color:#b3261e}
.ok{background:#e8f7f0;border-color:#1aa772;color:#137a53}
code{font-family:ui-monospace,Consolas,monospace;color:#313944;overflow-wrap:anywhere}
.addr{color:#63666b;font-size:12.5px;margin-top:14px}
.apps{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:10px;margin-top:10px}
.chk{display:flex;gap:10px;align-items:flex-start;padding:11px 13px;border:1px solid #ccd2da;border-radius:8px;background:#fff;margin:0;min-width:0}
.chk input{margin-top:4px;accent-color:#086dd6}
.chk .lbl{flex:1;min-width:0;overflow-wrap:anywhere;font-size:14.5px;color:#181818}
.chk .hint{display:block;color:#63666b;font-size:12px}
.pill{font-size:11px;border:1px solid #1aa772;color:#137a53;background:#e8f7f0;border-radius:999px;padding:1px 8px;margin-left:6px;white-space:nowrap}
.section{margin-top:22px;padding-top:22px;border-top:1px solid #dfe2e5;min-width:0}
.section:first-of-type{margin-top:4px;padding-top:0;border-top:0}
.section>label:first-child{margin-top:0}
.filter{width:100%;padding:9px 12px;border-radius:6px;border:1px solid #ccd2da;background:#fff;color:#181818;font:inherit;margin-top:8px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.chips:empty{display:none}
.chip{all:unset;cursor:pointer;background:#e7f0fb;border:1px solid #9cc3ee;color:#086dd6;font-size:12.5px;padding:3px 9px;border-radius:999px}
.chip:hover{background:#d6e3fc}
.taglist{margin-top:10px;max-height:300px;overflow:auto;border:1px solid #ccd2da;border-radius:8px;background:#fff;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(210px,100%),1fr));gap:0 8px;padding:8px}
.tagrow{display:flex;gap:8px;align-items:center;margin:0;padding:5px 6px;border-radius:6px;font-size:13.5px;cursor:pointer;color:#181818;min-width:0}
.tagrow:hover{background:#f8f9fc}
.tagrow input{margin:0;accent-color:#086dd6}
.tagrow .t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pickmeta{color:#63666b;font-size:12.5px;margin-top:8px}
.row{display:flex;gap:12px;align-items:stretch;min-width:0}
.row>*{min-width:0}
.row button{margin-top:22px}
.appcards{display:grid;grid-template-columns:minmax(0,1fr);gap:18px;margin-top:18px;min-width:0}
.appcard{min-width:0;overflow-wrap:anywhere;background:#f8f9fc;border:1px solid #ccd2da;border-radius:12px;padding:22px 26px}
.apphead{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px;margin-bottom:10px;font-size:19px;color:#181818}
.pill.manual{border-color:#2b6fcf;color:#086dd6;background:#e7f0fb}
.steps{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 18px}
.step{font-size:12.5px;padding:4px 11px;border-radius:999px;border:1px solid #ccd2da;color:#63666b;background:#fff}
.step.now{border-color:#086dd6;color:#086dd6;background:#e7f0fb;font-weight:600}
.step.done{border-color:#1aa772;color:#137a53;background:#e8f7f0}
.explain{margin-top:14px;padding:14px 18px;border-radius:10px;background:#f8f9fc;border:1px solid #ccd2da;color:#313944;font-size:13.5px;line-height:1.65;overflow-wrap:anywhere}
.explain b{color:#181818}
.explain ul{margin:8px 0 0;padding-left:18px}
.explain li{margin-top:5px}
.legend{display:flex;gap:18px;flex-wrap:wrap;margin-top:12px;color:#63666b;font-size:12.5px}
.appline{color:#313944;font-size:14.5px;line-height:1.6;margin-top:8px;overflow-wrap:anywhere;word-break:break-word}
.codehint{color:#63666b;font-size:13.5px;margin-top:14px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%;overflow-x:auto;background:#f8f9fc;border:1px solid #ccd2da;border-radius:8px;padding:14px;font-size:13.5px;line-height:1.5;color:#313944;margin:8px 0 0}
button.copy{margin-top:8px;width:auto;padding:6px 12px;font-size:12.5px}
.path{font-family:ui-monospace,Consolas,monospace;font-size:13px;color:#313944;overflow-wrap:anywhere;word-break:break-all;max-width:100%}
a{color:#086dd6}
.spinner-overlay{position:fixed;inset:0;background:rgba(255,255,255,.86);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;z-index:20;padding:20px}
.spinner{width:44px;height:44px;border:4px solid #e2e8ef;border-top-color:#086dd6;border-radius:50%;animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.spinner-text{color:#181818;font-size:15.5px;text-align:center;max-width:480px}
.spinner-sub{color:#63666b;font-size:13px;text-align:center;max-width:440px;line-height:1.5}
@media (max-width:820px){body{padding:20px 12px}.card{padding:24px 20px}}`;

let lastNonce = "";

function page(body: string, narrow = false, js = ""): string {
  lastNonce = randomBytes(16).toString("base64url");
  const script = `<script nonce="${lastNonce}">
document.querySelectorAll("button.copy").forEach((b) => b.addEventListener("click", () => {
  const v = b.getAttribute("data-copy") || "";
  navigator.clipboard.writeText(v).then(() => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1200); });
}));
document.querySelectorAll("form[data-busy]").forEach((f) => f.addEventListener("submit", () => {
  const steps = (f.getAttribute("data-busy") || "").split("|").filter(Boolean);
  if (!steps.length) return;
  const overlay = document.createElement("div");
  overlay.className = "spinner-overlay";
  overlay.innerHTML = '<div class="spinner"></div><div class="spinner-text"></div><div class="spinner-sub"></div>';
  document.body.appendChild(overlay);
  overlay.querySelector(".spinner-sub").textContent = f.getAttribute("data-busy-sub") || "";
  const text = overlay.querySelector(".spinner-text");
  let i = 0;
  text.textContent = steps[0];
  setInterval(() => { i = (i + 1) % steps.length; text.textContent = steps[i]; }, 2600);
}));
${js}</script>`;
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
      ? "Runs `claude mcp add --scope user` for you — the entry also covers the Claude extension in VS Code."
      : c.wiring === "cursor"
        ? "Writes Cursor's mcp.json, with a backup."
        : c.wiring === "lumo"
          ? "Shows the fields to fill in Lumo's Add MCP server form."
          : "Copy-ready settings to paste.";

/** The four-step progress strip shown at the top of every page. */
function stepsBar(current: 1 | 2 | 3 | 4): string {
  const labels = ["Sign in", "Choose apps", "Name & tags", "Done"] as const;
  return `<div class="steps">${labels
    .map((label, i) => {
      const n = i + 1;
      const cls = n === current ? "step now" : n < current ? "step done" : "step";
      return `<span class="${cls}">${n} · ${esc(label)}</span>`;
    })
    .join("")}</div>`;
}

function loginPage(opts: { token: string; error?: string; email?: string }): string {
  const email = opts.email ?? process.env.SN_EMAIL ?? "";
  return page(
    `
    ${stepsBar(1)}
    <h1>Sign in to Standard Notes</h1>
    <p class="lede">This page is served by your own computer — the address bar reads <code>127.0.0.1</code>, not standardnotes.com. The password goes to this process, then to <code>${esc(serverUrl())}</code>, and is discarded; the session is stored in your OS keychain.</p>
    ${opts.error ? `<div class="note err" role="alert">${esc(opts.error)}</div>` : ""}
    <form method="post" action="/login?t=${opts.token}" data-busy="Signing in to Standard Notes…|Deriving your encryption keys…|Syncing your vault…|Decrypting your notes and tags…" data-busy-sub="One-time key derivation plus a full vault sync — this can take a few seconds.">
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username" value="${esc(email)}" required autofocus>
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <label for="mfa">Two-factor code <span style="color:#63666b">(only if 2FA is enabled on your account)</span></label>
      <input id="mfa" name="mfa" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="16" placeholder="6-digit code">
      <button type="submit">Sign in</button>
    </form>`,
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
    ${stepsBar(1)}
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
    ${stepsBar(2)}
    <h1>Which AI apps should use Standard Notes?</h1>
    <p class="lede">Signed in as <code>${esc(opts.email)}</code>. This wizard connects AI apps to your Standard Notes vault by writing each app's MCP settings, so the app can use your notes through the <code>standardnotes-mcp</code> server.</p>
    <div class="explain">
      <b>What this wizard does, step by step</b>
      <ul>
        <li><b>Sign in — done.</b> Your Standard Notes session is kept in this computer's keychain (Windows Credential Manager, macOS Keychain), never in an app's settings file.</li>
        <li><b>This step — choose apps.</b> Every app whose check box you select gets a <code>standardnotes-mcp</code> entry in its MCP settings. Apps found on this computer, or already connected, come with their check box already selected; an app whose check box is clear is left alone.</li>
        <li><b>Next — a name and tag scope per app.</b> The name appears in per-note rules: a note with <code>ai-claude: no-access</code> in its frontmatter is hidden from the app named claude. The tag scope decides which notes the AI can see and change.</li>
        <li><b>Last — write, then quit and reopen.</b> Existing config files are backed up first; the final screen shows exactly what was written and where. Nothing is written until the last Connect.</li>
      </ul>
      <div style="margin-top:10px">Those settings files only get your email, the app's name and its tag scope — no password. The server reads the keychain when it starts.</div>
    </div>
    <form method="post" action="/apps?t=${opts.token}" data-busy="Checking your apps…|Reading your tags…" data-busy-sub="Loading your tag list so you can pick what each app may see.">
      <div class="apps">${items}</div>
      <div class="legend">
        <span><span class="pill">connected</span> already has an entry — "Currently:" shows what it sees today</span>
        <span><span class="pill">found on this computer</span> installed here</span>
        <span>no badge — not detected; select its check box if you use it</span>
      </div>
      <button type="submit">Continue</button>
    </form>
    ${opts.error ? `<div class="note err">${esc(opts.error)}</div>` : ""}
    <p class="addr">Step 2 of 4 — choose apps. A re-run keeps everything you don't change.</p>`);
}

const PICK_JS = `
(function () {
  // The frontmatter-key hint follows the Name field as it is typed.
  var nameInput = document.getElementById("name");
  var fmnote = document.getElementById("fmnote");
  var fmkey = document.getElementById("fmkey");
  var fmclient = document.getElementById("fmclient");
  if (nameInput && fmnote && fmkey && fmclient) {
    var fallback = fmnote.getAttribute("data-default") || "claude";
    var syncNote = function () {
      var n = nameInput.value.trim() || fallback;
      fmkey.textContent = "ai-" + n + ": no-access";
      fmclient.textContent = n;
    };
    nameInput.addEventListener("input", syncNote);
    syncNote();
  }
  var list = document.getElementById("taglist");
  var filter = document.getElementById("tagfilter");
  var meta = document.getElementById("pickmeta");
  var chips = document.getElementById("chips");
  if (!list || !filter || !meta || !chips) return;
  var boxes = function () { return Array.prototype.slice.call(list.querySelectorAll("input[type=checkbox]")); };
  var refresh = function () {
    var all = boxes();
    var sel = all.filter(function (b) { return b.checked; });
    meta.textContent = sel.length ? sel.length + " selected of " + all.length : "none selected — the whole vault";
    chips.textContent = "";
    sel.forEach(function (b) {
      var c = document.createElement("button");
      c.type = "button";
      c.className = "chip";
      c.textContent = b.value + " ×";
      c.title = "Remove " + b.value;
      c.addEventListener("click", function () { b.checked = false; refresh(); });
      chips.appendChild(c);
    });
  };
  filter.addEventListener("input", function () {
    var q = filter.value.trim().toLowerCase();
    Array.prototype.forEach.call(list.querySelectorAll(".tagrow"), function (row) {
      row.style.display = !q || (row.getAttribute("data-name") || "").indexOf(q) >= 0 ? "" : "none";
    });
  });
  list.addEventListener("change", refresh);
  refresh();
})();`;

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
  const tagRows = opts.tags
    .map(
      (t) =>
        `<label class="tagrow" data-name="${esc(t.toLowerCase())}"><input type="checkbox" name="tag" value="${esc(t)}"${chosen.has(t) ? " checked" : ""}><span class="t" title="${esc(t)}">${esc(t)}</span></label>`,
    )
    .join("");
  const fallbackName = opts.app.defaultName || "claude";
  const noteName = opts.name || fallbackName;
  const last = opts.step === opts.total;
  return page(
    `
    ${stepsBar(3)}
    <h1>${esc(opts.app.label)}</h1>
    <p class="lede">App ${opts.step} of ${opts.total}.<br>Give this app a name and select the check box for each tag it may see — nothing is written until you press Connect on the last app.${opts.current ? `<br>${opts.current.trim()}` : ""}</p>
    <form method="post" action="/scope?t=${opts.token}">
      <div class="section">
        <label for="name">Name for this app (letters, digits, dashes)</label>
        <input id="name" name="name" type="text" value="${esc(opts.name)}" required>
        <div class="note" id="fmnote" data-default="${esc(fallbackName)}"><b>How to set access by frontmatter key:</b><br>
          Add the key <code id="fmkey">ai-${esc(noteName)}: no-access</code> to the frontmatter block and the AI client "<span id="fmclient">${esc(noteName)}</span>" cannot see the note.</div>
      </div>
      <div class="section">
        <label for="tagfilter">Which tags may it see? <span style="color:#63666b">(if no tags are selected, this AI can see your whole vault, unless blocked by per note frontmatter)</span></label>
        <input id="tagfilter" class="filter" type="text" placeholder="Filter ${opts.tags.length} tags…" autocomplete="off">
        <div class="chips" id="chips"></div>
        <div class="taglist" id="taglist">${tagRows}</div>
        <div class="pickmeta" id="pickmeta"></div>
      </div>
      <div class="row">
        <button class="ghost" type="submit" name="back" value="1">Back</button>
        <button type="submit">${last ? "Connect" : "Next"}</button>
      </div>
    </form>
    ${opts.error ? `<div class="note err">${esc(opts.error)}</div>` : ""}
    <p class="addr">Step 3 of 3 — name and tag scope.</p>`,
    false,
    PICK_JS,
  );
}

// Served by vtttech.com, not from the plugin's GitHub Pages site: Standard Notes
// fetches a plugin manifest with credentials, and Pages' wildcard CORS is
// refused for those requests (see docs/scopes-and-rules.md).
const FRONTMATTER_PLUGIN_URL = "https://vtttech.com/plugins/frontmatter-md-editor.json";

/** Editor identifier of the companion plugin (SN_NEW_NOTE_EDITOR), paid accounts only. */
const FRONTMATTER_EDITOR_ID = "frontmatter-md-editor";

/** The plugin's install URL with a Copy button. */
function pluginUrl(): string {
  return `<pre>${esc(FRONTMATTER_PLUGIN_URL)}</pre>
    <button class="copy" type="button" data-copy="${esc(FRONTMATTER_PLUGIN_URL)}">Copy</button>`;
}

/**
 * The frontmatter editor reminder shown at the end of setup. On a free
 * Standard Notes plan the server ignores SN_NEW_NOTE_EDITOR and new notes
 * stay plain text, so the card says so instead of asking for an install.
 */
function pluginEditorCard(pluginEditor: string | null, plan: Plan): string {
  const free = plan === "free";
  const notRequired =
    "The plugin is not required for the AI permissions to work — the server enforces frontmatter rules whether or not it is installed.";
  if (pluginEditor !== null && pluginEditor !== "") {
    if (free) {
      return `<div class="note" style="border-color:#2b6fcf">
        <b>Your plugin editor setting — not used on this plan</b>
        <div class="appline">Your settings have <code>SN_NEW_NOTE_EDITOR=${esc(pluginEditor)}</code>, but this account is on the free Standard Notes plan, so the server ignores it and new notes are saved as plain text — nothing needs changing.</div>
        <div class="appline"><b>Custom plugins are for paid Standard Notes accounts only.</b> ${notRequired}</div>
        ${
          pluginEditor === "frontmatter-md-editor"
            ? `<div class="appline">If this account moves to a paid plan later, install it in Standard Notes: <b>Preferences → Plugins → Install Custom Plugin</b>, then paste:</div>
        ${pluginUrl()}`
            : ""
        }
      </div>`;
    }
    if (pluginEditor === "frontmatter-md-editor") {
      return `<div class="note" style="border-color:#2b6fcf">
        <b>One more thing — install the Frontmatter MD Editor plugin</b>
        <div class="appline">Your settings open new notes in that plugin (<code>SN_NEW_NOTE_EDITOR=frontmatter-md-editor</code>). Until it is installed, those notes open in Standard Notes' Plain editor — the text is intact, and they switch to the plugin once it is installed.</div>
        <div class="appline">In Standard Notes: <b>Preferences → Plugins → Install Custom Plugin</b>, then paste:</div>
        ${pluginUrl()}
        <div class="appline"><b>Custom plugins are for paid Standard Notes accounts only.</b> ${notRequired}</div>
      </div>`;
    }
    return `<div class="note" style="border-color:#2b6fcf">
      <b>One more thing — your plugin editor</b>
      <div class="appline">Your settings open new notes in the plugin editor <code>${esc(pluginEditor)}</code> (<code>SN_NEW_NOTE_EDITOR</code>). Make sure that plugin is installed in Standard Notes. Custom plugins are for paid Standard Notes accounts only; the plugin is not required for the AI permissions to work.</div>
    </div>`;
  }
  if (free) {
    return `<div class="note" style="border-color:#2b6fcf">
      <b>Frontmatter MD Editor plugin — optional, paid plans only</b>
      <div class="appline">Standard Notes shows frontmatter as plain text. The companion <b>Frontmatter MD Editor</b> plugin renders the note and folds the frontmatter into a bar with its AI permission badges — it reads frontmatter by the same rules as this server.</div>
      <div class="appline">This account is on the free Standard Notes plan, so the plugin can't be installed and nothing here needs doing — new notes stay plain text. <b>Custom plugins are for paid Standard Notes accounts only.</b></div>
      <div class="appline">${notRequired} On a free account frontmatter shows as text at the top of the note.</div>
    </div>`;
  }
  return `<div class="note" style="border-color:#2b6fcf">
    <b>Recommended: the Frontmatter MD Editor plugin</b>
    <div class="appline">Standard Notes shows frontmatter as plain text. The companion <b>Frontmatter MD Editor</b> plugin renders the note and folds the frontmatter into a bar with its AI permission badges — it reads frontmatter by the same rules as this server.</div>
    <div class="appline">In Standard Notes: <b>Preferences → Plugins → Install Custom Plugin</b>, then paste:</div>
    ${pluginUrl()}
    <div class="appline"><b>Custom plugins are for paid Standard Notes accounts only.</b> ${notRequired} To have new notes open in it, add <code>SN_NEW_NOTE_EDITOR=frontmatter-md-editor</code> to an app's env.</div>
  </div>`;
}

function donePage(opts: {
  token: string;
  email: string;
  results: WiredResult[];
  pluginEditor: string | null;
  plan: Plan;
}): string {
  const cards = opts.results
    .map((r) => {
      const lines = r.lines.map((l) => `<div class="appline">${esc(l.trim())}</div>`).join("");
      const code = r.code
        ? `<div class="codehint">${esc(r.code.hint)}</div><pre>${esc(r.code.text)}</pre><button class="copy" type="button" data-copy="${esc(r.code.text)}">Copy</button>`
        : "";
      const badge = !r.ok
        ? '<span class="pill" style="border-color:#ef473e;color:#b3261e;background:#fdecea">needs a hand</span>'
        : r.manual
          ? '<span class="pill manual">manual steps</span>'
          : '<span class="pill">done</span>';
      return `<div class="appcard"><div class="apphead"><b>${esc(r.label)}</b>${badge}</div>${lines}${code}</div>`;
    })
    .join("");
  return page(`
    ${stepsBar(4)}
    <h1>${opts.results.every((r) => r.ok) ? "Connected" : "Partly connected"}</h1>
    <p class="lede">Signed in as <code>${esc(opts.email)}</code>. What happened, per app:</p>
    <div class="appcards">${cards}</div>
    <div class="note ok">Quit and reopen each app above so it picks up the new settings. Then ask it about your notes — <code>server_status</code> confirms the sync.</div>
    ${pluginEditorCard(opts.pluginEditor, opts.plan)}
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

/** Where a copy-paste client's settings live, in plain words plus an example path. */
function manualGuidance(app: ClientChoice, platform: NodeJS.Platform): { lines: string[]; hint: string } {
  const win = platform === "win32";
  const sep = win ? "\\" : "/";
  const home = win ? "C:\\Users\\<you>" : "~";
  const kimiExample = `${home}${sep}.kimi${sep}mcp.json`;
  if (app.label === "ChatGPT") {
    return {
      lines: [
        "ChatGPT does not read a config file on this computer: MCP connectors are added in ChatGPT's own settings (Plugins / Connectors) and take a hosted URL.",
        "This server runs locally over stdio. To use it with ChatGPT you would bridge it to a URL (for example with `npx -y mcp-remote`), or pick an app that runs local servers: Claude Desktop, Cursor, Claude Code or Cline.",
        "The entry below is what such a bridge or client would run:",
      ],
      hint: "Server entry (JSON)",
    };
  }
  if (app.label.startsWith("Kimi")) {
    return {
      lines: [
        `Kimi keeps its MCP servers in its own folder, ~/.kimi/ - for example ${kimiExample}.`,
        "Save the JSON below as mcp.json there and start Kimi with `kimi --mcp-config-file <that file>`, or add the server from a terminal: `kimi mcp add --transport stdio standardnotes-mcp -- <node> <dist/index.js>`.",
      ],
      hint: `mcp.json (example path: ${kimiExample})`,
    };
  }
  return {
    lines: [
      `Where ${app.label}'s settings go depends on the app: look for an MCP server list in its settings, or a JSON settings file with an "mcpServers" object.`,
      win
        ? `Common spots: the app's own folder under %APPDATA%, or a file named mcp.json in your home folder (for example ${home}${sep}mcp.json).`
        : `Common spots: the app's own folder under ~/Library/Application Support (macOS) or ~/.config (Linux), or a file named mcp.json in your home folder (for example ${home}${sep}mcp.json).`,
      "Add this entry there:",
    ],
    hint: "MCP server config (JSON)",
  };
}

/** Write one app's settings (or prepare the copy-ready text for the manual ones). */
async function wireOne(deps: WebSetupDeps, state: State, app: ClientChoice): Promise<WiredResult> {
  const paths = deps.paths();
  const email = state.email ?? "";
  const answer = state.answers[app.label] ?? { name: "", readTags: [] };
  const clientName = answer.name || undefined;
  // Paid accounts: new notes default to the Frontmatter MD Editor plugin, unless
  // this app already names an editor (an existing SN_NEW_NOTE_EDITOR is kept
  // as-is — it is not one of the managed keys the re-run rewrites). Free
  // accounts cannot install plugins, so nothing is added for them.
  const existingEnv = await existingFor(deps, app);
  const hasEditor = (existingEnv?.SN_NEW_NOTE_EDITOR ?? "") !== "";
  const newNoteEditor = state.plan === "paid" && !hasEditor ? FRONTMATTER_EDITOR_ID : undefined;
  const entry = buildEntry(paths, email, clientName, answer.readTags, newNoteEditor);
  try {
    if (app.wiring === "claude-desktop") {
      const r = await deps.installDesktop({
        email,
        paths,
        ...(clientName !== undefined ? { clientName } : {}),
        readTags: answer.readTags,
        ...(newNoteEditor !== undefined ? { newNoteEditor } : {}),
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
        manual: true,
        lines: [
          "Lumo takes its MCP servers from a form inside the Lumo app itself (no config file): open MCP settings, choose Add MCP server, and copy each field from below.",
        ],
        code: { hint: "Lumo's settings", text: lumoFormText(entry) },
      };
    }
    const guidance = manualGuidance(app, deps.platform());
    const json = JSON.stringify({ mcpServers: { "standardnotes-mcp": entry } }, null, 2);
    return {
      label: app.label,
      ok: true,
      manual: true,
      lines: guidance.lines,
      code: { hint: guidance.hint, text: json },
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
    pluginEditor: null,
    plan: "unknown",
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
            const message = err instanceof Error ? err.message : String(err);
            log(`  sign-in failed: ${message}`);
            send(400, loginPage({ token, email, error: message }));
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
            const v = await deps.vault(state.email);
            state.tagList = v.tags;
            state.plan = v.plan;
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
          const readTags = [
            ...new Set(
              form
                .getAll("tag")
                .map((t) => t.trim())
                .filter((t) => t !== ""),
            ),
          ];
          state.answers[app.label] = { name: wantName, readTags };
          log(`  ${app.label}: name=${wantName}, sees ${readTags.length ? readTags.join(",") : "the whole vault"}`);
          if (state.idx + 1 < state.choices.length) {
            state.idx++;
            redirect("/scope");
            return;
          }
          // Does any of these apps already open new notes in a plugin editor?
          // If so, that plugin has to be installed in Standard Notes too.
          state.pluginEditor = null;
          for (const c of state.choices) {
            const env = await existingFor(deps, c);
            const editor = env?.SN_NEW_NOTE_EDITOR;
            if (editor !== undefined && editor !== "" && state.pluginEditor === null) {
              state.pluginEditor = editor;
            }
          }
          // A paid account whose apps name no editor gets the Frontmatter MD
          // Editor for new notes (written by wireOne), so the end card tells the
          // user to install it. Free accounts get nothing here.
          if (state.pluginEditor === null && state.plan === "paid") {
            state.pluginEditor = FRONTMATTER_EDITOR_ID;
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
          send(
            200,
            donePage({
              token,
              email: state.email ?? "",
              results: state.results,
              pluginEditor: state.pluginEditor,
              plan: state.plan,
            }),
          );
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





