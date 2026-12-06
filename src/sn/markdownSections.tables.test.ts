import { describe, expect, it } from "vitest";
import { getSectionBody, insertIntoSection } from "./markdownSections.js";

describe("insertIntoSection with tables", () => {
  const TABLE = "## Log\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n## Next\n\nnext body";

  it("appends rows directly under a table that ends the section", () => {
    const out = insertIntoSection(TABLE, "Log", "| 3 | 4 |", "append");
    expect(out).toBe(
      "## Log\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n## Next\n\nnext body",
    );
  });

  it("appends several rows at once", () => {
    const out = insertIntoSection(TABLE, "Log", "| 3 | 4 |\n| 5 | 6 |", "append");
    expect(getSectionBody(out, "Log")).toContain("| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |");
  });

  it("still separates non-table content from a table with a blank line", () => {
    const out = insertIntoSection(TABLE, "Log", "A paragraph.", "append");
    expect(getSectionBody(out, "Log")).toContain("| 1 | 2 |\n\nA paragraph.");
  });

  it("still separates a table from preceding prose with a blank line", () => {
    const doc = "## Log\n\nSome prose.\n\n## Next";
    const out = insertIntoSection(doc, "Log", "| a | b |", "append");
    expect(getSectionBody(out, "Log")).toContain("Some prose.\n\n| a | b |");
  });

  it("keeps CRLF line endings", () => {
    const out = insertIntoSection(TABLE.replace(/\n/g, "\r\n"), "Log", "| 3 | 4 |", "append");
    expect(out).toContain("| 1 | 2 |\r\n| 3 | 4 |\r\n\r\n## Next");
  });
});
