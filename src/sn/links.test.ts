import { describe, expect, it } from "vitest";
import { hasWikilinkTo, nativeLinkUuids, parseWikilinks, superBubbleUuids } from "./links.js";

describe("parseWikilinks", () => {
  it("parses targets, aliases and heading anchors, deduplicated", () => {
    expect(
      parseWikilinks("See [[Alpha]], [[beta|B]] and [[Alpha#Intro]] and [[ Gamma ]]."),
    ).toEqual([{ target: "Alpha" }, { target: "beta", alias: "B" }, { target: "Gamma" }]);
  });
  it("ignores links inside code", () => {
    expect(parseWikilinks("`[[nope]]`\n```\n[[nope2]]\n```\n[[yes]]")).toEqual([
      { target: "yes" },
    ]);
  });
  it("hasWikilinkTo is case-insensitive", () => {
    expect(hasWikilinkTo("x [[my note]] y", "My Note")).toBe(true);
    expect(hasWikilinkTo("x [[other]]", "My Note")).toBe(false);
  });
});

describe("native links", () => {
  it("collects NoteToNote references and Super bubbles", () => {
    const superText = JSON.stringify({
      root: { children: [{ children: [{ type: "snbubble", itemUuid: "b1" }] }] },
    });
    expect(superBubbleUuids(superText)).toEqual(["b1"]);
    expect(
      nativeLinkUuids({
        noteType: "super",
        text: superText,
        references: [
          { uuid: "r1", content_type: "Note", reference_type: "NoteToNote" },
          { uuid: "f1", content_type: "SN|File", reference_type: "FileToNote" },
        ],
      }).sort(),
    ).toEqual(["b1", "r1"]);
  });
});
