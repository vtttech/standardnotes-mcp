import { describe, expect, it } from "vitest";
import {
  buildSpreadsheet,
  gridFromText,
  isSpreadsheetDocument,
  parseDelimited,
  readSpreadsheet,
  toMarkdownTable,
} from "./spreadsheet.js";

// The document the editor wrote after one cell was typed (issue #26).
const FROM_APP = JSON.stringify({
  activeSheet: "Sheet1",
  sheets: [
    {
      name: "Sheet1",
      rows: [{ index: 0, cells: [{ index: 0, format: "0", value: 1 }] }],
      columns: [],
      selection: "A2:A2",
      activeCell: "A2:A2",
      frozenRows: 0,
      frozenColumns: 0,
      showGridLines: true,
      gridLinesColor: null,
      mergedCells: [],
      hyperlinks: [],
      defaultCellStyle: { fontFamily: "Arial", fontSize: 12 },
      drawings: [],
    },
  ],
  names: [],
  columnWidth: 64,
  rowHeight: 20,
  rows: 75,
  columns: 26,
});

describe("buildSpreadsheet", () => {
  it("writes the editor's document: sparse rows and cells, text forced with format @", () => {
    const doc = JSON.parse(
      buildSpreadsheet([
        ["Name", "Created", "Count"],
        ["AGENTS.md", "2026-11-27 16:00", 3],
        [],
        ["", "007", "12.5"],
      ]),
    );
    expect(doc.activeSheet).toBe("Sheet1");
    expect(doc.rows).toBe(75);
    expect(doc.columns).toBe(26);
    const rows = doc.sheets[0].rows;
    expect(rows.map((r: { index: number }) => r.index)).toEqual([0, 1, 3]);
    expect(rows[1].cells).toEqual([
      { index: 0, format: "@", value: "AGENTS.md" },
      { index: 1, format: "@", value: "2026-11-27 16:00" },
      { index: 2, value: 3 },
    ]);
    // Empty cells are left out; leading zeros stay text; plain decimals become numbers.
    expect(rows[2].cells).toEqual([
      { index: 1, format: "@", value: "007" },
      { index: 2, value: 12.5 },
    ]);
  });

  it("stores formulas and booleans as text, never as formulas", () => {
    const cells = JSON.parse(buildSpreadsheet([["=SUM(A1:A2)", true]])).sheets[0].rows[0].cells;
    expect(cells).toEqual([
      { index: 0, format: "@", value: "=SUM(A1:A2)" },
      { index: 1, format: "@", value: "TRUE" },
    ]);
  });

  it("grows the grid when the data is bigger than the default 75 x 26", () => {
    const grid = Array.from({ length: 100 }, () => Array.from({ length: 30 }, () => "x"));
    const doc = JSON.parse(buildSpreadsheet(grid));
    expect(doc.rows).toBe(100);
    expect(doc.columns).toBe(30);
  });

  it("with a base document, replaces only the active sheet's cells", () => {
    const base = JSON.parse(FROM_APP);
    base.sheets[0].frozenRows = 1;
    base.sheets.push({ name: "Other", rows: [{ index: 0, cells: [{ index: 0, value: "keep" }] }] });
    const doc = JSON.parse(buildSpreadsheet([["new"]], JSON.stringify(base)));
    expect(doc.sheets[0].frozenRows).toBe(1);
    expect(doc.sheets[0].rows).toEqual([{ index: 0, cells: [{ index: 0, format: "@", value: "new" }] }]);
    expect(doc.sheets[1].rows[0].cells[0].value).toBe("keep");
  });
});

describe("readSpreadsheet", () => {
  it("reads the editor's document back as rows of cells", () => {
    expect(readSpreadsheet(FROM_APP)).toEqual({ activeSheet: "Sheet1", sheets: [{ name: "Sheet1", rows: [[1]] }] });
  });

  it("round-trips what buildSpreadsheet wrote, padding gaps with empty strings", () => {
    const text = buildSpreadsheet([["a", "b"], [], ["", 2]]);
    expect(readSpreadsheet(text)?.sheets[0].rows).toEqual([["a", "b"], ["", ""], ["", 2]]);
  });

  it("shows formula cells as =formula", () => {
    const text = JSON.stringify({ sheets: [{ name: "S", rows: [{ index: 0, cells: [{ index: 0, formula: "SUM(B1:B2)", value: 3 }] }] }] });
    expect(readSpreadsheet(text)?.sheets[0].rows).toEqual([["=SUM(B1:B2)"]]);
  });

  it("returns null for text that isn't the editor's document", () => {
    expect(readSpreadsheet("a,b\n1,2")).toBeNull();
    expect(readSpreadsheet("{\"not\":\"a sheet\"}")).toBeNull();
    expect(isSpreadsheetDocument(FROM_APP)).toBe(true);
    expect(isSpreadsheetDocument("")).toBe(false);
  });
});

describe("parseDelimited", () => {
  it("parses CSV with quotes, embedded commas, quotes and line breaks", () => {
    expect(parseDelimited('Name,Note\r\n"Smith, J","said ""hi""\nthen left"\nB,2\n')).toEqual([
      ["Name", "Note"],
      ["Smith, J", 'said "hi"\nthen left'],
      ["B", "2"],
    ]);
  });

  it("detects TSV", () => {
    expect(parseDelimited("a\tb,c\n1\t2")).toEqual([
      ["a", "b,c"],
      ["1", "2"],
    ]);
  });
});

describe("gridFromText", () => {
  it("reads a markdown table, skipping the separator row", () => {
    expect(gridFromText("| A | B |\n| --- | :---: |\n| 1 | x \\| y |\n")).toEqual([
      ["A", "B"],
      ["1", "x | y"],
    ]);
  });

  it("reads the editor's document, CSV, and empty text", () => {
    expect(gridFromText(FROM_APP)).toEqual([[1]]);
    expect(gridFromText("a,b")).toEqual([["a", "b"]]);
    expect(gridFromText("  ")).toEqual([]);
  });
});

describe("toMarkdownTable", () => {
  it("uses the first row as the header and pads short rows", () => {
    expect(toMarkdownTable([["A", "B"], ["x|y"], [1, null]])).toBe(
      "| A | B |\n| --- | --- |\n| x\\|y |  |\n| 1 |  |\n",
    );
    expect(toMarkdownTable([])).toBe("");
  });
});
