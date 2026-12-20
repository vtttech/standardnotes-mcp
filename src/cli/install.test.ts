import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// keytar is a top-level import in install.ts; mock it so the test doesn't
// dlopen libsecret on the Linux CI runner.
vi.mock("@napi-rs/keyring/keytar.js", () => ({
  default: {
    findCredentials: vi.fn(async () => []),
    getPassword: vi.fn(async () => null),
    setPassword: vi.fn(async () => undefined),
    deletePassword: vi.fn(async () => true),
  },
}));

import {
  buildEntry,
  desktopInstallLines,
  existingServerEnv,
  installDesktop,
  locateDesktopConfig,
  parseConfigFlag,
  stableNodePath,
} from "./install.js";

const fakePaths = { node: "/abs/path/to/node", server: "/abs/path/to/dist/index.js" };

describe("install â€” buildEntry", () => {
  it("writes absolute node + server paths and the email", () => {
    expect(buildEntry(fakePaths, "a@b.co")).toEqual({
      command: "/abs/path/to/node",
      args: ["/abs/path/to/dist/index.js"],
      env: { SN_EMAIL: "a@b.co" },
    });
  });

  it("adds SN_NEW_NOTE_EDITOR only when asked for (paid accounts)", () => {
    expect(buildEntry(fakePaths, "a@b.co", "claude", ["Work"], "frontmatter-md-editor").env).toEqual({
      SN_EMAIL: "a@b.co",
      SN_CLIENT_NAME: "claude",
      SN_READ_TAGS: "Work",
      SN_NEW_NOTE_EDITOR: "frontmatter-md-editor",
    });
    expect(buildEntry(fakePaths, "a@b.co", "claude", ["Work"]).env).toEqual({
      SN_EMAIL: "a@b.co",
      SN_CLIENT_NAME: "claude",
      SN_READ_TAGS: "Work",
    });
  });
});

describe("stableNodePath", () => {
  const cellar = "/opt/homebrew/Cellar/node/23.11.0/bin/node";

  it("on macOS replaces a Homebrew Cellar node with the stable link that points at it", () => {
    expect(
      stableNodePath(cellar, {
        platform: "darwin",
        exists: (p) => p === "/opt/homebrew/bin/node",
        realpath: (p) => (p === "/opt/homebrew/bin/node" ? cellar : p),
      }),
    ).toBe("/opt/homebrew/bin/node");
  });

  it("falls back to the Intel link when only /usr/local/bin/node points at it", () => {
    expect(
      stableNodePath(cellar, {
        platform: "darwin",
        exists: (p) => p === "/usr/local/bin/node",
        realpath: (p) => (p === "/usr/local/bin/node" ? cellar : p),
      }),
    ).toBe("/usr/local/bin/node");
  });

  it("keeps a node path that is not under a Cellar directory", () => {
    expect(
      stableNodePath("/usr/local/bin/node", {
        platform: "darwin",
        exists: () => true,
        realpath: (p) => p,
      }),
    ).toBe("/usr/local/bin/node");
    expect(stableNodePath("/usr/bin/node", { platform: "darwin" })).toBe("/usr/bin/node");
  });

  it("keeps the Cellar path when no stable link exists", () => {
    expect(
      stableNodePath(cellar, { platform: "darwin", exists: () => false, realpath: (p) => p }),
    ).toBe(cellar);
  });

  it("keeps the Cellar path when the stable link points at a different binary", () => {
    expect(
      stableNodePath(cellar, {
        platform: "darwin",
        exists: () => true,
        realpath: (p) => (p === "/opt/homebrew/bin/node" ? "/opt/homebrew/Cellar/node/22.9.0/bin/node" : p),
      }),
    ).toBe(cellar);
  });

  it("leaves other platforms alone, even on a Cellar-like path", () => {
    expect(
      stableNodePath(cellar, { platform: "linux", exists: () => true, realpath: (p) => p }),
    ).toBe(cellar);
    expect(
      stableNodePath(cellar, { platform: "win32", exists: () => true, realpath: (p) => p }),
    ).toBe(cellar);
  });
});

describe("install â€” installDesktop (tmpdir)", () => {
  let dir: string;
  let configPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mcp-sn-install-test-"));
    configPath = join(dir, "claude_desktop_config.json");
  });
  afterEach(() => {});

  it("creates the config when it does not exist", async () => {
    const { backup } = await installDesktop({ email: "a@b.co", paths: fakePaths, configPath });
    expect(backup).toBeNull();
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.mcpServers["standardnotes-mcp"]).toEqual(buildEntry(fakePaths, "a@b.co"));
  });

  it("preserves other mcpServers entries while merging", async () => {
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { "some-other-server": { command: "/usr/bin/other", args: [] } } }),
    );
    await installDesktop({ email: "a@b.co", paths: fakePaths, configPath });
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.mcpServers["some-other-server"]).toBeDefined();
    expect(written.mcpServers["standardnotes-mcp"].env.SN_EMAIL).toBe("a@b.co");
  });

  it("backs up the existing config before overwriting it", async () => {
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { "standardnotes-mcp": { command: "old" } } }),
    );
    const { backup } = await installDesktop({ email: "a@b.co", paths: fakePaths, configPath });
    expect(backup).not.toBeNull();
    expect(backup).toMatch(/\.bak-/);
    const saved = JSON.parse(await readFile(backup as string, "utf8"));
    expect(saved.mcpServers["standardnotes-mcp"].command).toBe("old");
  });

  it("replaces a stale entry without leaving a duplicate", async () => {
    await writeFile(
      configPath,
      JSON.stringify({
        mcpServers: { "standardnotes-mcp": { command: "/old/node", args: ["/old/path"] } },
      }),
    );
    await installDesktop({ email: "a@b.co", paths: fakePaths, configPath });
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(Object.keys(written.mcpServers)).toEqual(["standardnotes-mcp"]);
    expect(written.mcpServers["standardnotes-mcp"].command).toBe(fakePaths.node);
  });

  it("writes the folder scope as SN_READ_TAGS", async () => {
    await installDesktop({
      email: "a@b.co",
      paths: fakePaths,
      clientName: "claude",
      readTags: ["Work", "Client Work"],
      configPath,
    });
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.mcpServers["standardnotes-mcp"].env).toEqual({
      SN_EMAIL: "a@b.co",
      SN_CLIENT_NAME: "claude",
      SN_READ_TAGS: "Work,Client Work",
    });
  });
  it("keeps hand-added settings and replaces the managed ones on re-run", async () => {
    await writeFile(
      configPath,
      JSON.stringify({
        mcpServers: {
          "standardnotes-mcp": {
            command: "/old/node",
            env: {
              SN_EMAIL: "old@b.co",
              SN_CLIENT_NAME: "old",
              SN_READ_TAGS: "Old",
              SN_DENY_TAGS: "Changelog",
              SN_READ_ONLY: "true",
            },
          },
        },
      }),
    );
    // Whole vault this time: SN_READ_TAGS must go, the rest must stay.
    await installDesktop({ email: "a@b.co", paths: fakePaths, clientName: "claude", configPath });
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.mcpServers["standardnotes-mcp"].env).toEqual({
      SN_EMAIL: "a@b.co",
      SN_CLIENT_NAME: "claude",
      SN_DENY_TAGS: "Changelog",
      SN_READ_ONLY: "true",
    });
  });

  it("existingServerEnv reads the current entry's settings", async () => {
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { "standardnotes-mcp": { env: { SN_READ_TAGS: "Work" } } } }),
    );
    expect(await existingServerEnv(configPath)).toEqual({ SN_READ_TAGS: "Work" });
    expect(await existingServerEnv(join(dir, "missing.json"))).toBeNull();
  });

  it("refuses to overwrite a malformed config", async () => {
    await writeFile(configPath, "{ not json");
    await expect(installDesktop({ email: "a@b.co", paths: fakePaths, configPath })).rejects.toThrow(
      /not valid JSON/,
    );
  });

  it("reports a folder it had to create, with the warning in the printed lines", async () => {
    const nested = join(dir, "not-there", "claude_desktop_config.json");
    const result = await installDesktop({ email: "a@b.co", paths: fakePaths, configPath: nested });
    expect(result.createdFolder).toBe(true);
    expect(result.source).toBe("override");
    const text = desktopInstallLines(result).join("\n");
    expect(text).toContain(`Updated Claude Desktop config at ${nested}`);
    expect(text).toContain("did not exist");
    expect(text).toContain("--config");
  });

  it("does not warn when the folder was already there", async () => {
    const result = await installDesktop({ email: "a@b.co", paths: fakePaths, configPath });
    expect(result.createdFolder).toBe(false);
    const text = desktopInstallLines(result).join("\n");
    expect(text).toContain(`Updated Claude Desktop config at ${configPath}`);
    expect(text).not.toContain("did not exist");
  });
});

describe("install â€” locateDesktopConfig", () => {
  const HOME = join("C:", "u");
  const APPDATA = join(HOME, "AppData", "Roaming");
  const LOCAL = join(HOME, "AppData", "Local");
  const STANDARD_DIR = join(APPDATA, "Claude");
  const STANDARD = join(STANDARD_DIR, "claude_desktop_config.json");
  // The Microsoft Store build: data under Claude-Data\<package family>.
  const FAMILY_DIR = join(LOCAL, "Packages", "Claude_pzs8sxrjxfjjc");
  const STORE_DATA = join(LOCAL, "Claude-Data");
  const STORE_DIR = join(STORE_DATA, "claude_pzs8sxrjxfjjc");
  const STORE = join(STORE_DIR, "claude_desktop_config.json");

  /** A fake Windows filesystem: the directory and file paths that exist. */
  function win(dirs: string[], files: string[], env: Record<string, string | undefined> = {}) {
    const d = new Set(dirs);
    const f = new Set(files);
    return {
      platform: "win32" as const,
      home: HOME,
      env: { APPDATA, LOCALAPPDATA: LOCAL, ...env },
      isDir: (p: string) => d.has(p),
      isFile: (p: string) => f.has(p),
      subdirs: (p: string) => [...d].filter((x) => dirname(x) === p).map((x) => basename(x)),
    };
  }

  it("keeps %APPDATA%\\Claude on a standard install, even with the Store package present", () => {
    const loc = locateDesktopConfig(win([STANDARD_DIR, FAMILY_DIR, STORE_DATA], [STANDARD]));
    expect(loc).toEqual({ path: STANDARD, source: "standard", existed: true, folderExists: true });
  });

  it("uses the Store build's data folder when it holds the config", () => {
    const loc = locateDesktopConfig(win([STANDARD_DIR, STORE_DIR], [STANDARD, STORE]));
    expect(loc).toEqual({ path: STORE, source: "store", existed: true, folderExists: true });
  });

  it("points at the Store data folder even before it has a config file", () => {
    const loc = locateDesktopConfig(win([STORE_DIR], []));
    expect(loc).toEqual({ path: STORE, source: "store", existed: false, folderExists: true });
  });

  it("finds the Store build by its package family before it has ever run", () => {
    const loc = locateDesktopConfig(win([FAMILY_DIR], []));
    expect(loc).toEqual({
      path: STORE,
      source: "store-package",
      existed: false,
      folderExists: false,
    });
  });

  it("falls back to %APPDATA%\\Claude and flags the guess when nothing exists", () => {
    const loc = locateDesktopConfig(win([], []));
    expect(loc).toEqual({ path: STANDARD, source: "standard", existed: false, folderExists: false });
  });

  it("lets SN_CLAUDE_CONFIG override detection (and the platform check)", () => {
    const chosen = join("D:", "claude", "claude_desktop_config.json");
    const loc = locateDesktopConfig({
      platform: "linux",
      env: { SN_CLAUDE_CONFIG: chosen },
      isDir: () => true,
      isFile: () => false,
      subdirs: () => [],
    });
    expect(loc).toEqual({ path: chosen, source: "override", existed: false, folderExists: true });
  });

  it("keeps the macOS location", () => {
    const loc = locateDesktopConfig({
      platform: "darwin",
      home: "/Users/u",
      env: {},
      isDir: () => true,
      isFile: () => true,
      subdirs: () => [],
    });
    expect(loc.path).toBe(
      join("/Users/u", "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    );
    expect(loc.source).toBe("standard");
  });
});

describe("install â€” parseConfigFlag", () => {
  it("leaves argv alone when there is no --config", () => {
    expect(parseConfigFlag(["desktop"])).toEqual({ configPath: undefined, rest: ["desktop"] });
  });

  it("takes the value from --config <path> and keeps the other arguments", () => {
    expect(parseConfigFlag(["desktop", "--config", "C:\\c.json", "code"])).toEqual({
      configPath: "C:\\c.json",
      rest: ["desktop", "code"],
    });
  });

  it("takes the value from --config=<path>", () => {
    expect(parseConfigFlag(["--config=/tmp/c.json"])).toEqual({ configPath: "/tmp/c.json", rest: [] });
  });

  it("refuses a --config with no path", () => {
    expect(() => parseConfigFlag(["--config"])).toThrow(/--config needs a path/);
    expect(() => parseConfigFlag(["--config="])).toThrow(/--config needs a path/);
  });
});
