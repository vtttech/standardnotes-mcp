import { describe, expect, it } from "vitest";
import { renderTemplate } from "./templates.js";

describe("renderTemplate", () => {
  it("fills known placeholders and reports the rest", () => {
    expect(renderTemplate("# {{title}} — {{ date }} {{who}}", { title: "Standup", date: "2026-12-05" })).toEqual({
      text: "# Standup — 2026-12-05 {{who}}",
      unfilled: ["who"],
    });
  });
  it("never evaluates anything: values are inserted literally", () => {
    expect(renderTemplate("{{x}}", { x: "{{y}} ${process.env.HOME}" }).text).toBe(
      "{{y}} ${process.env.HOME}",
    );
  });
  it("ignores inherited object keys", () => {
    expect(renderTemplate("{{constructor}}", {}).unfilled).toEqual(["constructor"]);
  });
  it("JSON-escapes values for Super notes", () => {
    const doc = JSON.stringify({ text: "Hi {{name}}" });
    const out = renderTemplate(doc, { name: 'A "quoted"\nname' }, true).text;
    expect(JSON.parse(out).text).toBe('Hi A "quoted"\nname');
  });
});
