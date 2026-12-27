import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// keytar is a top-level import in install.ts (through session.ts). Mock it so
// the test doesn't dlopen libsecret on the Linux CI runner.
vi.mock("@napi-rs/keyring/keytar.js", () => ({
  default: {
    findCredentials: vi.fn(async () => []),
    getPassword: vi.fn(async () => null),
    setPassword: vi.fn(async () => undefined),
    deletePassword: vi.fn(async () => true),
  },
}));

import { runWebSetup, type WebSetupDeps } from "./webSetup.js";

const fakePaths = {
  node: "/abs/path/to/node",
  server: "/abs/path/to/dist/index.js",
};

let tmp: string;
let desktopPath: string;
let cursorPath: string;

function baseDeps(over: Partial<WebSetupDeps> = {}): Partial<WebSetupDeps> {
  return {
    paths: () => fakePaths,
    storedEmails: async () => ["a@b.co"],
    login: async (_email, password) => {
      if (password !== "good") throw new Error("Invalid credentials");
    },
    vault: async () => ({ tags: ["Work", "Personal"], plan: "unknown" }),
    detected: () => new Set(["claude-desktop", "cursor"] as const),
    cursorConfigPath: () => cursorPath,
    addToClaudeCode: () => ({ ok: true, output: "" }),
    ...over,
  };
}

/** Start a wizard, wait for its link, return helpers to drive it. */
async function start(over: Partial<WebSetupDeps> = {}, extra: { ttlMs?: number } = {}) {
  let link = "";
  const promise = runWebSetup({
    openBrowser: (url) => {
      link = url;
    },
    log: () => undefined,
    ...(extra.ttlMs !== undefined ? { ttlMs: extra.ttlMs } : {}),
    deps: baseDeps(over),
  });
  await vi.waitFor(() => expect(link).not.toBe(""));
  const u = new URL(link);
  const base = `${u.protocol}//${u.host}`;
  const token = u.searchParams.get("t") ?? "";
  const url = (path: string): string => `${base}${path}${path.includes("?") ? "&" : "?"}t=${token}`;
  const get = (path: string): Promise<Response> => fetch(url(path), { redirect: "manual" });
  const post = (path: string, body: Record<string, string | string[]>): Promise<Response> =>
    fetch(url(path), {
      method: "POST",
      body: new URLSearchParams(
        Object.entries(body).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, String(v)]])),
      ),
      redirect: "manual",
    });
  return { promise, base, token, url, get, post };
}

const text = async (r: Response): Promise<string> => r.text();

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "sn-web-setup-"));
  desktopPath = join(tmp, "claude_desktop_config.json");
  cursorPath = join(tmp, "cursor", "mcp.json");
  vi.stubEnv("SN_CLAUDE_CONFIG", desktopPath);
  vi.stubEnv("SN_EMAIL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("web setup wizard", () => {
  it("serves 403 without the token and sends / to the step for the current state", async () => {
    const w = await start();
    expect((await fetch(`${w.base}/apps`)).status).toBe(403);
    expect((await fetch(`${w.base}/apps?t=nope`)).status).toBe(403);
    const root = await w.get("/");
    expect(root.status).toBe(303);
    expect(root.headers.get("location")).toMatch(/^\/apps\?t=/);
    await w.post("/close", {});
    expect((await w.promise).closedBy).toBe("user");
  });

  it("asks for a sign-in when no session is stored, and shows a failed login's message", async () => {
    const login = vi.fn(async (_email: string, password: string) => {
      if (password !== "good") throw new Error("Invalid credentials");
    });
    const w = await start({ storedEmails: async () => [], login });
    expect((await w.get("/")).headers.get("location")).toMatch(/^\/login\?t=/);
    expect(await text(await w.get("/login"))).toContain("Sign in to Standard Notes");

    const bad = await w.post("/login", { email: "a@b.co", password: "nope", mfa: "" });
    expect(bad.status).toBe(400);
    expect(await text(bad)).toContain("Invalid credentials");

    const ok = await w.post("/login", { email: "a@b.co", password: "good", mfa: "123456" });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toMatch(/^\/apps\?t=/);
    expect(login).toHaveBeenCalledWith("a@b.co", "good", "123456");
    await w.post("/close", {});
    expect((await w.promise).email).toBe("a@b.co");
  });

  it("walks apps -> name/tags -> writes the configs, backing up the old entry on a re-run", async () => {
    await writeFile(
      desktopPath,
      JSON.stringify({
        mcpServers: {
          "standardnotes-mcp": {
            command: "old",
            env: { SN_EMAIL: "a@b.co", SN_CLIENT_NAME: "old", SN_READ_TAGS: "Old" },
          },
        },
      }),
    );
    const w = await start();

    const apps = await text(await w.get("/apps"));
    expect(apps).toContain("Claude (Desktop app)");
    expect(apps).toContain(">connected<");
    expect(apps).toContain("Currently: name <code>old</code>, sees only Old");
    expect(apps).toMatch(/found on this computer/);

    const picked = await w.post("/apps", { app: ["0", "5"] }); // Claude Desktop + Cursor
    expect(picked.status).toBe(303);
    expect(picked.headers.get("location")).toMatch(/^\/scope\?t=/);

    const scope1 = await text(await w.get("/scope"));
    expect(scope1).toContain("<h1>Claude (Desktop app)</h1>");
    expect(scope1).toContain('value="old"');
    expect(scope1).toMatch(/value="Old" checked/);
    expect(scope1).toContain("Work"); // offered from the vault's tags

    const next = await w.post("/scope", { name: "claude", tag: ["Old", "Work"] });
    expect(next.headers.get("location")).toMatch(/^\/scope\?t=/);
    expect(await text(await w.get("/scope"))).toContain("<h1>Cursor</h1>");

    const done = await w.post("/scope", { name: "cursor", tag: ["Work", "Personal"] });
    expect(done.status).toBe(303);
    expect(done.headers.get("location")).toMatch(/^\/done\?t=/);

    const donePage = await text(await w.get("/done"));
    expect(donePage).toContain("Connected");
    expect(donePage).toContain(desktopPath);
    expect(donePage).toContain(cursorPath);

    const written = JSON.parse(await readFile(desktopPath, "utf8")) as {
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    expect(written.mcpServers["standardnotes-mcp"]?.env).toEqual({
      SN_EMAIL: "a@b.co",
      SN_CLIENT_NAME: "claude",
      SN_READ_TAGS: "Old,Work",
    });
    expect((await readdir(tmp)).filter((f) => f.includes(".bak-"))).toHaveLength(1);

    const cur = JSON.parse(await readFile(cursorPath, "utf8")) as {
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    expect(cur.mcpServers["standardnotes-mcp"]?.env).toEqual({
      SN_EMAIL: "a@b.co",
      SN_CLIENT_NAME: "cursor",
      SN_READ_TAGS: "Work,Personal",
    });

    await w.post("/close", {});
    const outcome = await w.promise;
    expect(outcome.closedBy).toBe("user");
    expect(outcome.wired).toEqual([
      { label: "Claude (Desktop app)", ok: true },
      { label: "Cursor", ok: true },
    ]);
  });

  it("rejects an empty app pick and a bad client name", async () => {
    const w = await start();
    const empty = await w.post("/apps", {});
    expect(empty.status).toBe(400);
    expect(await text(empty)).toContain("Pick at least one app");
    await w.post("/apps", { app: "0" });
    const bad = await w.post("/scope", { name: "bad name!", tag: [] });
    expect(bad.status).toBe(400);
    expect(await text(bad)).toContain("Letters, digits and dashes only.");
    await w.post("/close", {});
    await w.promise;
  });

  it("shows a command when Claude Code can't be wired, and copy-ready text for manual clients", async () => {
    const w = await start({ addToClaudeCode: () => ({ ok: false, output: "not found" }) });
    await w.post("/apps", { app: ["1", "4"] }); // Claude Code (CLI) + Lumo
    await w.post("/scope", { name: "claude", tag: [] });
    await w.post("/scope", { name: "lumo", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("Partly connected");
    expect(done).toContain("needs a hand");
    expect(done).toContain("claude mcp add --scope user");
    expect(done).toContain("In Lumo, open MCP settings and choose Add MCP server");
    await w.post("/close", {});
    const outcome = await w.promise;
    expect(outcome.wired).toEqual([
      { label: "Claude Code (CLI)", ok: false },
      { label: "Lumo (Proton)", ok: true },
    ]);
  });

  it("warns at the end when the connecting apps already open notes in a plugin editor", async () => {
    await writeFile(
      desktopPath,
      JSON.stringify({
        mcpServers: {
          "standardnotes-mcp": {
            command: "old",
            env: { SN_EMAIL: "a@b.co", SN_NEW_NOTE_EDITOR: "frontmatter-md-editor" },
          },
        },
      }),
    );
    const w = await start();
    await w.post("/apps", { app: "0" });
    await w.post("/scope", { name: "claude", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("One more thing — install the Frontmatter MD Editor plugin");
    expect(done).toContain("frontmatter-md-editor.json");
    expect(done).toContain("Preferences → Plugins → Install Custom Plugin");
    await w.post("/close", {});
    await w.promise;

    // The unmanaged env key survives the rewrite, as before.
    const written = JSON.parse(await readFile(desktopPath, "utf8")) as {
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    expect(written.mcpServers["standardnotes-mcp"]?.env.SN_NEW_NOTE_EDITOR).toBe("frontmatter-md-editor");
  });

  it("recommends the Frontmatter MD Editor plugin with its install URL on a fresh setup", async () => {
    const w = await start();
    await w.post("/apps", { app: "0" });
    await w.post("/scope", { name: "claude", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("Recommended: the Frontmatter MD Editor plugin");
    expect(done).toContain("https://vtttech.github.io/standardnotes-frontmatter-md-editor/frontmatter-md-editor.json");
    await w.post("/close", {});
    await w.promise;
  });

  it("on a free Standard Notes plan the plugin card says the server ignores SN_NEW_NOTE_EDITOR", async () => {
    await writeFile(
      desktopPath,
      JSON.stringify({
        mcpServers: {
          "standardnotes-mcp": {
            command: "old",
            env: { SN_EMAIL: "a@b.co", SN_NEW_NOTE_EDITOR: "frontmatter-md-editor" },
          },
        },
      }),
    );
    const w = await start({ vault: async () => ({ tags: null, plan: "free" }) });
    await w.post("/apps", { app: "0" });
    await w.post("/scope", { name: "claude", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("Your plugin editor setting — not used on this plan");
    expect(done).toContain("the server ignores it and new notes are saved as plain text");
    expect(done).toContain("not required for the AI permissions to work");
    await w.post("/close", {});
    await w.promise;
  });

  it("on a paid plan a fresh setup sets SN_NEW_NOTE_EDITOR and tells the user to install the plugin", async () => {
    const w = await start({ vault: async () => ({ tags: ["Work"], plan: "paid" }) });
    await w.post("/apps", { app: "0" }); // Claude Desktop
    await w.post("/scope", { name: "claude", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("One more thing — install the Frontmatter MD Editor plugin");
    await w.post("/close", {});
    await w.promise;
    const written = JSON.parse(await readFile(desktopPath, "utf8")) as {
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    expect(written.mcpServers["standardnotes-mcp"]?.env.SN_NEW_NOTE_EDITOR).toBe("frontmatter-md-editor");
  });

  it("on a free plan a fresh setup leaves SN_NEW_NOTE_EDITOR out", async () => {
    const w = await start({ vault: async () => ({ tags: ["Work"], plan: "free" }) });
    await w.post("/apps", { app: "0" });
    await w.post("/scope", { name: "claude", tag: [] });
    await w.post("/close", {});
    await w.promise;
    const written = JSON.parse(await readFile(desktopPath, "utf8")) as {
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    expect(written.mcpServers["standardnotes-mcp"]?.env.SN_NEW_NOTE_EDITOR).toBeUndefined();
  });

  it("on a paid plan an editor already in the app's config is kept, not replaced", async () => {
    await writeFile(
      desktopPath,
      JSON.stringify({
        mcpServers: {
          "standardnotes-mcp": {
            command: "old",
            env: { SN_EMAIL: "a@b.co", SN_NEW_NOTE_EDITOR: "some-other-editor" },
          },
        },
      }),
    );
    const w = await start({ vault: async () => ({ tags: ["Work"], plan: "paid" }) });
    await w.post("/apps", { app: "0" });
    await w.post("/scope", { name: "claude", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("One more thing — your plugin editor");
    await w.post("/close", {});
    await w.promise;
    const written = JSON.parse(await readFile(desktopPath, "utf8")) as {
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    expect(written.mcpServers["standardnotes-mcp"]?.env.SN_NEW_NOTE_EDITOR).toBe("some-other-editor");
  });

  it("on a free plan a fresh setup does not recommend installing the plugin", async () => {
    const w = await start({ vault: async () => ({ tags: ["Work"], plan: "free" }) });
    await w.post("/apps", { app: "0" });
    await w.post("/scope", { name: "claude", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("Frontmatter MD Editor plugin — optional, paid plans only");
    expect(done).toContain("free Standard Notes plan");
    expect(done).not.toContain("Recommended: the Frontmatter MD Editor plugin");
    expect(done).not.toContain("frontmatter-md-editor.json");
    await w.post("/close", {});
    await w.promise;
  });

  it("shows macOS home-folder paths in the copy-paste guidance on a Mac", async () => {
    const w = await start({ platform: () => "darwin" });
    await w.post("/apps", { app: ["3", "6"] }); // Kimi Code (CLI) + Other
    await w.post("/scope", { name: "kimi", tag: [] });
    await w.post("/scope", { name: "other-app", tag: [] });
    const done = await text(await w.get("/done"));
    expect(done).toContain("~/.kimi/mcp.json");
    expect(done).toContain("for example ~/mcp.json");
    expect(done).not.toContain("C:\\Users");
    await w.post("/close", {});
    await w.promise;
  });

  it("closes and reports a timeout when nobody finishes", async () => {
    const w = await start({}, { ttlMs: 60 });
    const outcome = await w.promise;
    expect(outcome.closedBy).toBe("timeout");
  });
});

