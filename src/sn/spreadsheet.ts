/**
 * Spreadsheet notes (noteType "spreadsheet").
 *
 * Standard Notes' spreadsheet editor (standardnotes/secure-spreadsheets,
 * built on Kendo UI) stores its own JSON document in the note's text and
 * ignores anything else, so plain text or CSV shows as an empty grid. This
 * module converts between that document and a simple grid of values.
 *
 * The format is observed behaviour, not a published contract (see issue
 * #26): one object per sheet, with sparse `rows[]` of `{ index, cells[] }`
 * and sparse cells of `{ index, value, format? }`. `format: "@"` forces a
 * cell to text, so values like "2026-11-27 16:00" or "007" are not turned
 * into numbers. Only literal values are written; formulas are read back
 * (as "=..." strings) but never created, since their shape isn't verified.
 */

export type CellValue = string | number | boolean | null;
export type Grid = CellValue[][];

export interface SheetGrid {
  name: string;
  rows: Grid;
}

export interface SpreadsheetContent {
  activeSheet: string;
  sheets: SheetGrid[];
}

/** The editor's default grid size; data beyond it grows the grid. */
const DEFAULT_ROWS = 75;
const DEFAULT_COLUMNS = 26;

/** Plain integers and decimals only, at most 15 digits before the point, no leading zeros. */
const NUMBER_RE = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/;

interface KendoCell {
  index?: number;
  value?: unknown;
  format?: string;
  formula?: string;
  [key: string]: unknown;
}

interface KendoRow {
  index?: number;
  cells?: KendoCell[];
  [key: string]: unknown;
}

interface KendoSheet {
  name?: string;
  rows?: KendoRow[];
  [key: string]: unknown;
}

interface KendoDoc {
  activeSheet?: string;
  sheets: KendoSheet[];
  rows?: number;
  columns?: number;
  [key: string]: unknown;
}

function emptySheet(name: string): KendoSheet {
  return {
    name,
    rows: [],
    columns: [],
    selection: "A1:A1",
    activeCell: "A1:A1",
    frozenRows: 0,
    frozenColumns: 0,
    showGridLines: true,
    gridLinesColor: null,
    mergedCells: [],
    hyperlinks: [],
    defaultCellStyle: { fontFamily: "Arial", fontSize: 12 },
    drawings: [],
  };
}

function emptyDoc(): KendoDoc {
  return {
    activeSheet: "Sheet1",
    sheets: [emptySheet("Sheet1")],
    names: [],
    columnWidth: 64,
    rowHeight: 20,
    rows: DEFAULT_ROWS,
    columns: DEFAULT_COLUMNS,
  };
}

/** The editor's document, or null when the text isn't one. */
function parseDoc(text: string): KendoDoc | null {
  const t = text.trim();
  if (!t.startsWith("{")) return null;
  try {
    const v = JSON.parse(t) as unknown;
    if (v && typeof v === "object" && Array.isArray((v as KendoDoc).sheets)) {
      return v as KendoDoc;
    }
  } catch {
    // not JSON
  }
  return null;
}

/** True when the text is already the spreadsheet editor's own document. */
export function isSpreadsheetDocument(text: string): boolean {
  return parseDoc(text) !== null;
}

function activeSheetOf(doc: KendoDoc): KendoSheet | undefined {
  return doc.sheets.find((s) => s.name === doc.activeSheet) ?? doc.sheets[0];
}

function toCell(index: number, v: CellValue): KendoCell | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") {
    return Number.isFinite(v) ? { index, value: v } : { index, format: "@", value: String(v) };
  }
  const s = typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : v;
  if (s === "") return null;
  if (NUMBER_RE.test(s)) return { index, value: Number(s) };
  return { index, format: "@", value: s };
}

function toKendoRows(grid: Grid): KendoRow[] {
  const rows: KendoRow[] = [];
  grid.forEach((row, r) => {
    const cells = row
      .map((v, c) => toCell(c, v))
      .filter((c): c is KendoCell => c !== null);
    if (cells.length > 0) rows.push({ index: r, cells });
  });
  return rows;
}

/**
 * The editor's document holding `grid` in its active sheet. With `base`
 * (an existing spreadsheet note's text), only the active sheet's cells are
 * replaced: other sheets and settings (column widths, frozen rows) stay.
 */
export function buildSpreadsheet(grid: Grid, base?: string): string {
  const doc = (base !== undefined ? parseDoc(base) : null) ?? emptyDoc();
  let sheet = activeSheetOf(doc);
  if (!sheet) {
    sheet = emptySheet("Sheet1");
    doc.sheets.push(sheet);
    doc.activeSheet = "Sheet1";
  }
  sheet.rows = toKendoRows(grid);
  // A grid larger than the sheet would hide the extra cells.
  const width = Math.max(0, ...grid.map((r) => r.length));
  doc.rows = Math.max(typeof doc.rows === "number" ? doc.rows : DEFAULT_ROWS, grid.length);
  doc.columns = Math.max(typeof doc.columns === "number" ? doc.columns : DEFAULT_COLUMNS, width);
  return JSON.stringify(doc);
}

function readCell(cell: KendoCell): CellValue {
  if (typeof cell.formula === "string" && cell.formula !== "") {
    return "=" + cell.formula.replace(/^=/, "");
  }
  const v = cell.value;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  return v === null || v === undefined ? "" : String(v);
}

function sheetToGrid(sheet: KendoSheet): Grid {
  const byRow = new Map<number, Map<number, CellValue>>();
  let maxRow = -1;
  let maxCol = -1;
  for (const row of sheet.rows ?? []) {
    if (typeof row.index !== "number" || !Array.isArray(row.cells)) continue;
    for (const cell of row.cells) {
      if (typeof cell.index !== "number") continue;
      const v = readCell(cell);
      if (v === "") continue;
      let cells = byRow.get(row.index);
      if (!cells) byRow.set(row.index, (cells = new Map()));
      cells.set(cell.index, v);
      maxRow = Math.max(maxRow, row.index);
      maxCol = Math.max(maxCol, cell.index);
    }
  }
  const grid: Grid = [];
  for (let r = 0; r <= maxRow; r++) {
    const cells = byRow.get(r);
    const line: CellValue[] = [];
    for (let c = 0; c <= maxCol; c++) line.push(cells?.get(c) ?? "");
    grid.push(line);
  }
  return grid;
}

/** Every sheet as a grid of values, or null when the text isn't the editor's document. */
export function readSpreadsheet(text: string): SpreadsheetContent | null {
  const doc = parseDoc(text);
  if (!doc) return null;
  const sheets = doc.sheets.map((s, i) => ({
    name: typeof s.name === "string" ? s.name : `Sheet${i + 1}`,
    rows: sheetToGrid(s),
  }));
  const active = activeSheetOf(doc);
  return {
    activeSheet: typeof active?.name === "string" ? active.name : (sheets[0]?.name ?? "Sheet1"),
    sheets,
  };
}

/** Parses CSV or TSV (quoted fields, embedded commas and line breaks). */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const tabs = (firstLine.match(/\t/g) ?? []).length;
  const commas = (firstLine.match(/,/g) ?? []).length;
  const sep = tabs > 0 && tabs >= commas ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const TABLE_SEPARATOR_RE = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;

function isMarkdownTable(text: string): boolean {
  const lines = text.trim().split(/\r?\n/);
  return lines.length >= 2 && (lines[0] ?? "").trim().startsWith("|") && TABLE_SEPARATOR_RE.test((lines[1] ?? "").trim());
}

function parseMarkdownTable(text: string): string[][] {
  return text
    .trim()
    .split(/\r?\n/)
    .filter((l, i) => !(i === 1 && TABLE_SEPARATOR_RE.test(l.trim())))
    .map((l) =>
      l
        .trim()
        .replace(/^\|/, "")
        .replace(/(?<!\\)\|$/, "")
        .split(/(?<!\\)\|/)
        .map((c) => c.trim().replace(/\\\|/g, "|")),
    );
}

/**
 * A grid from note text: the editor's document (its active sheet), a
 * markdown table, or CSV / TSV.
 */
export function gridFromText(text: string): Grid {
  const sheet = readSpreadsheet(text);
  if (sheet) return sheet.sheets.find((s) => s.name === sheet.activeSheet)?.rows ?? [];
  if (text.trim() === "") return [];
  return isMarkdownTable(text) ? parseMarkdownTable(text) : parseDelimited(text);
}

function mdCell(v: CellValue): string {
  if (v === null) return "";
  return String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** A markdown table; the first row is the header. Used where spreadsheets aren't available. */
export function toMarkdownTable(grid: Grid): string {
  if (grid.length === 0) return "";
  const width = Math.max(1, ...grid.map((r) => r.length));
  const line = (r: CellValue[]) =>
    "| " + Array.from({ length: width }, (_, c) => mdCell(r[c] ?? "")).join(" | ") + " |";
  const [head, ...body] = grid;
  return [line(head ?? []), "|" + " --- |".repeat(width), ...body.map(line)].join("\n") + "\n";
}
