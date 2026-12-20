import { join } from "node:path";
import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import {
  claudeCodeAddArgs,
  detectInstalled,
  lumoFormText,
  parseSelection,
  shellQuote,
  type Probes,
} from "./clients.js";

const DESKTOP_CFG = join("/home/u", "Claude", "claude_desktop_config.json");

function probes(opts: { paths?: string[]; commands?: string[]; desktop?: string | null }): Probes {
  return {
    exists: (p) => (opts.paths ?? []).includes(p),
    hasCommand: (c) => (opts.commands ?? []).includes(c),
    desktopConfigPath: () => (opts.desktop === undefined ? DESKTOP_CFG : opts.desktop),
  };
}

describe("detectInstalled", () => {
  it("finds nothing on a bare machine", () => {
    expect([...detectInstalled(probes({}))]).toEqual([]);
  });

  it("finds Claude Desktop by its config folder, Cursor by ~/.cursor, Claude Code by its command", () => {
    const found = detectInstalled(
      probes({
        paths: [join("/home/u", "Claude"), join(homedir(), ".cursor")],
        commands: ["claude"],
      }),
    );
    expect([...found].sort()).toEqual(["claude-code", "claude-desktop", "cursor"]);
  });

  it("skips Claude Desktop where it doesn't exist (e.g. Linux)", () => {
    const found = detectInstalled(probes({ desktop: null, paths: [join("/home/u", "Claude")] }));
    expect(found.has("claude-desktop")).toBe(false);
  });
});

describe("parseSelection", () => {
  it("Enter accepts the apps found", () => {
    expect(parseSelection("", 7, [0, 5])).toEqual({ kind: "picked", indexes: [0, 5] });
  });

  it("Enter with nothing found skips", () => {
    expect(parseSelection("  ", 7, [])).toEqual({ kind: "picked", indexes: [] });
  });

  it("0 or none skips even when apps were found", () => {
    expect(parseSelection("0", 7, [0])).toEqual({ kind: "picked", indexes: [] });
    expect(parseSelection("None", 7, [0])).toEqual({ kind: "picked", indexes: [] });
  });

  it("numbers pick those apps, without duplicates", () => {
    expect(parseSelection("1, 5,1", 7, [])).toEqual({ kind: "picked", indexes: [0, 4] });
  });

  it("rejects numbers out of range or not numbers", () => {
    expect(parseSelection("8", 7, []).kind).toBe("error");
    expect(parseSelection("0,2", 7, []).kind).toBe("error");
    expect(parseSelection("lumo", 7, []).kind).toBe("error");
  });
});

describe("claudeCodeAddArgs", () => {
  it("puts the name before the --env flags, then -- and the command, for every project", () => {
    const args = claudeCodeAddArgs(
      { node: "/usr/bin/node", server: "/opt/sn/dist/index.js" },
      { SN_EMAIL: "a@b.co", SN_CLIENT_NAME: "claude", SN_READ_TAGS: "Work,Client Work" },
    );
    expect(args).toEqual([
      "mcp",
      "add",
      "--scope",
      "user",
      "standardnotes-mcp",
      "--env",
      "SN_EMAIL=a@b.co",
      "--env",
      "SN_CLIENT_NAME=claude",
      "--env",
      "SN_READ_TAGS=Work,Client Work",
      "--",
      "/usr/bin/node",
      "/opt/sn/dist/index.js",
    ]);
    // `claude mcp add` reads everything after --env as another KEY=VALUE, so a
    // name placed after the flags was swallowed as an environment variable.
    expect(args.indexOf("standardnotes-mcp")).toBeLessThan(args.indexOf("--env"));
  });
});

describe("lumoFormText", () => {
  it("puts every value flush left under its label, in the form's order", () => {
    const text = lumoFormText({
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: ["C:\\sn\\dist\\index.js"],
      env: { SN_EMAIL: "a@b.co", SN_CLIENT_NAME: "lumo", SN_READ_TAGS: "Work" },
    });
    const lines = text.split("\n");
    const after = (label: string): string => lines[lines.indexOf(label) + 1] ?? "";
    expect(after("Command")).toBe("C:\\Program Files\\nodejs\\node.exe");
    expect(after("Args (one per line)")).toBe("C:\\sn\\dist\\index.js");
    expect(after("Environment (one per line)")).toBe("SN_EMAIL=a@b.co");
    expect(text).toContain("SN_EMAIL=a@b.co\nSN_CLIENT_NAME=lumo\nSN_READ_TAGS=Work\n");
    // No value line is indented.
    for (const v of ["standardnotes-mcp", "Standard Notes", "Local (command)"]) {
      expect(lines).toContain(v);
    }
    const order = ["ID", "Display name", "Description (optional)", "Transport", "Command", "Args (one per line)", "Environment (one per line)", "Secret environment"];
    const idx = order.map((l) => lines.indexOf(l));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });
});

describe("shellQuote", () => {
  it("leaves plain arguments alone and quotes ones with spaces", () => {
    expect(shellQuote("SN_EMAIL=a@b.co")).toBe("SN_EMAIL=a@b.co");
    expect(shellQuote("SN_READ_TAGS=Client Work")).toBe('"SN_READ_TAGS=Client Work"');
    expect(shellQuote("C:\\Program Files\\nodejs\\node.exe")).toBe('"C:\\Program Files\\nodejs\\node.exe"');
  });
});
