/**
 * Template rendering: plain `{{name}}` substitution, nothing else. No
 * expressions, no code — template notes are data, and a template written
 * by anyone (or injected into a note) can only ever produce text.
 */

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

export interface RenderResult {
  text: string;
  /** Placeholders left as-is because no value was supplied. */
  unfilled: string[];
}

/**
 * Replace `{{name}}` with values[name]. `jsonSafe` escapes values for
 * insertion inside a JSON string (Super notes store Lexical JSON).
 */
export function renderTemplate(
  text: string,
  values: Record<string, string>,
  jsonSafe = false,
): RenderResult {
  const unfilled = new Set<string>();
  const out = text.replace(PLACEHOLDER, (whole, name: string) => {
    const v = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined;
    if (v === undefined) {
      unfilled.add(name);
      return whole;
    }
    return jsonSafe ? JSON.stringify(v).slice(1, -1) : v;
  });
  return { text: out, unfilled: [...unfilled] };
}
