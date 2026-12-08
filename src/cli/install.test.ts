import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

import { buildEntry, existingServerEnv, installDesktop } from "./install.js";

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
});
