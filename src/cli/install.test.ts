import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// keytar is a top-level import in install.ts. Mock it so the test doesn't
// dlopen libsecret on the Linux CI runner (which doesn't have it installed).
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
} from "./install.js";

const fakePaths = {
  node: "/abs/path/to/node",
  server: "/abs/path/to/dist/index.js",
};

describe("install — buildEntry", () => {
  it("uses absolute node + server paths and sets SN_EMAIL", () => {
    expect(buildEntry(fakePaths, "a@b.co")).toEqual({
      command: "/abs/path/to/node",
      args: ["/abs/path/to/dist/index.js"],
      env: { SN_EMAIL: "a@b.co" },
    });
  });
});

describe("install — installDesktop (against a tmpdir)", () => {
  let dir: string;
  let configPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mcp-sn-install-test-"));
    configPath = join(dir, "claude_desktop_config.json");
  });
  afterEach(() => {
    // tmpdir auto-cleans; nothing else to do
  });

  it("creates the config when it doesn't exist", async () => {
    const { backup } = await installDesktop({
      email: "a@b.co",
      paths: fakePaths,
      configPath,
    });
    expect(backup).toBeNull();
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.mcpServers["standardnotes-mcp"]).toEqual(
      buildEntry(fakePaths, "a@b.co"),
    );
  });

  it("preserves other mcpServers entries when merging", async () => {
    await writeFile(
      configPath,
      JSON.stringify({
        mcpServers: {
          "some-other-server": { command: "/usr/bin/other", args: [] },
        },
      }),
    );
    await installDesktop({ email: "a@b.co", paths: fakePaths, configPath });
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.mcpServers["some-other-server"]).toBeDefined();
    expect(written.mcpServers["standardnotes-mcp"].env.SN_EMAIL).toBe("a@b.co");
  });

  it("backs up the existing config before overwriting", async () => {
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { "standardnotes-mcp": { command: "old" } } }),
    );
    const { backup } = await installDesktop({
      email: "a@b.co",
      paths: fakePaths,
      configPath,
    });
    expect(backup).not.toBeNull();
    expect(backup).toMatch(/\.bak-/);
    const backedUp = JSON.parse(await readFile(backup as string, "utf8"));
    expect(backedUp.mcpServers["standardnotes-mcp"].command).toBe("old");
  });

  it("overwrites a stale standardnotes-mcp entry without duplicating", async () => {
    await writeFile(
      configPath,
      JSON.stringify({
        mcpServers: {
          "standardnotes-mcp": { command: "/old/node", args: ["/old/path"] },
        },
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

  it("re-running keeps hand-added settings and replaces the ones setup manages", async () => {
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

  it("carries settings over from the pre-3.0.0 entry name", async () => {
    await writeFile(
      configPath,
      JSON.stringify({
        mcpServers: { "mcp-standardnotes": { command: "x", env: { SN_DENY_TAGS: "Private" } } },
      }),
    );
    await installDesktop({ email: "a@b.co", paths: fakePaths, configPath });
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(Object.keys(written.mcpServers)).toEqual(["standardnotes-mcp"]);
    expect(written.mcpServers["standardnotes-mcp"].env.SN_DENY_TAGS).toBe("Private");
  });

  it("existingServerEnv reads the current entry's settings", async () => {
    await writeFile(
      configPath,
      JSON.stringify({
        mcpServers: { "standardnotes-mcp": { env: { SN_READ_TAGS: "Work" } } },
      }),
    );
    expect(await existingServerEnv(configPath)).toEqual({ SN_READ_TAGS: "Work" });
    expect(await existingServerEnv(join(dir, "missing.json"))).toBeNull();
  });

  it("refuses to overwrite an existing malformed config", async () => {
    await writeFile(configPath, "{ not json");
    await expect(
      installDesktop({ email: "a@b.co", paths: fakePaths, configPath }),
    ).rejects.toThrow(/not valid JSON/);
  });

  it("reports a folder it had to create, and prints the path with that warning", async () => {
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

describe("install — locateDesktopConfig (which Claude Desktop config is the real one)", () => {
  const HOME = join("C:", "u");
  const APPDATA = join(HOME, "AppData", "Roaming");
  const LOCAL = join(HOME, "AppData", "Local");
  const STANDARD_DIR = join(APPDATA, "Claude");
  const STANDARD = join(STANDARD_DIR, "claude_desktop_config.json");
  // The Microsoft Store build: data under Claude-Data\<package family>, the
  // family folder named in lowercase.
  const FAMILY_DIR = join(LOCAL, "Packages", "Claude_pzs8sxrjxfjjc");
  const STORE_DATA = join(LOCAL, "Claude-Data");
  const STORE_DIR = join(STORE_DATA, "claude_pzs8sxrjxfjjc");
  const STORE = join(STORE_DIR, "claude_desktop_config.json");

  /** A fake Windows filesystem: the directory and file paths that exist. */
  function win(
    dirs: string[],
    files: string[],
    env: Record<string, string | undefined> = {},
  ) {
    const d = new Set(dirs);
    const f = new Set(files);
    return {
      platform: "win32" as const,
      home: HOME,
      env: { APPDATA, LOCALAPPDATA: LOCAL, ...env },
      isDir: (p: string) => d.has(p),
      isFile: (p: string) => f.has(p),
      subdirs: (p: string) =>
        [...d].filter((x) => dirname(x) === p).map((x) => basename(x)),
    };
  }

  it("keeps %APPDATA%\\Claude on a standard install, even with the Store package present", () => {
    // A machine with both: the Store package folder exists, Claude-Data is
    // empty, and Claude Desktop reads the %APPDATA% config.
    const loc = locateDesktopConfig(
      win([STANDARD_DIR, FAMILY_DIR, STORE_DATA], [STANDARD]),
    );
    expect(loc).toEqual({ path: STANDARD, source: "standard", existed: true, folderExists: true });
  });

  it("uses the Store build's data folder when it holds the config", () => {
    // The reported machine: a stray config in %APPDATA% too, but Claude only
    // reads the one under Claude-Data.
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

describe("install — parseConfigFlag (--config <path>)", () => {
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
    expect(parseConfigFlag(["--config=/tmp/c.json"])).toEqual({
      configPath: "/tmp/c.json",
      rest: [],
    });
  });

  it("refuses a --config with no path", () => {
    expect(() => parseConfigFlag(["--config"])).toThrow(/--config needs a path/);
    expect(() => parseConfigFlag(["--config="])).toThrow(/--config needs a path/);
  });
});
