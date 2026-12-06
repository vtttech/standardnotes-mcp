import { describe, expect, it } from "vitest";
import { folderHint, parseFolderAnswer } from "./folders.js";

const KNOWN = ["WSD", "Personal", "Client Work", "Templates"];

describe("parseFolderAnswer", () => {
  it("Enter means whole vault when there is no current scope", () => {
    expect(parseFolderAnswer("", KNOWN, false)).toEqual({ kind: "all" });
    expect(parseFolderAnswer("  ,  ", KNOWN, false)).toEqual({ kind: "all" });
  });

  it("Enter keeps the current scope when there is one (never silently widens)", () => {
    expect(parseFolderAnswer("", KNOWN, true)).toEqual({ kind: "keep" });
  });

  it('"all" always means whole vault', () => {
    expect(parseFolderAnswer("ALL", KNOWN, true)).toEqual({ kind: "all" });
  });

  it("matches case-insensitively and writes the vault's own spelling", () => {
    expect(parseFolderAnswer("wsd, client work", KNOWN, false)).toEqual({
      kind: "folders",
      folders: ["WSD", "Client Work"],
    });
  });

  it("drops duplicates", () => {
    expect(parseFolderAnswer("WSD, wsd", KNOWN, false)).toEqual({
      kind: "folders",
      folders: ["WSD"],
    });
  });

  it("reports names that match no folder", () => {
    expect(parseFolderAnswer("WSD, Wrok, Clients", KNOWN, false)).toEqual({
      kind: "unknown",
      names: ["Wrok", "Clients"],
    });
  });

  it("accepts names as typed when the folder list couldn't be read", () => {
    expect(parseFolderAnswer("Anything, Else", null, false)).toEqual({
      kind: "folders",
      folders: ["Anything", "Else"],
    });
  });
});

describe("folderHint", () => {
  it("sorts, de-duplicates and skips titles with commas", () => {
    expect(folderHint(["b", "A", "b", "x,y"])).toBe("A, b");
  });

  it("cuts long lists with a count", () => {
    expect(folderHint(["a", "b", "c"], 2)).toBe("a, b (+1 more)");
  });

  it("says so when there are no tags", () => {
    expect(folderHint([])).toBe("(no tags yet)");
  });
});
