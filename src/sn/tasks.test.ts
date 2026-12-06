import { describe, expect, it } from "vitest";
import { extractTasks, setTaskState } from "./tasks.js";
import { ToolError } from "../security/errors.js";

const DOC = [
  "# Todos",
  "",
  "- [ ] buy milk",
  "- [x] call dentist",
  "  - [ ] nested subtask",
  "* [ ] star-style task",
  "- not a task",
  "-[ ] missing space, not a task",
].join("\n");

describe("extractTasks", () => {
  it("finds checkbox tasks with line numbers and state", () => {
    const tasks = extractTasks(DOC);
    expect(tasks).toHaveLength(4);
    expect(tasks[0]).toEqual({ line: 2, text: "buy milk", done: false });
    expect(tasks[1]).toEqual({ line: 3, text: "call dentist", done: true });
    expect(tasks[2]?.text).toBe("nested subtask");
    expect(tasks[3]?.text).toBe("star-style task");
  });

  it("handles CRLF", () => {
    const tasks = extractTasks("- [ ] a\r\n- [x] b");
    expect(tasks).toHaveLength(2);
    expect(tasks[1]?.done).toBe(true);
  });
});

describe("setTaskState", () => {
  it("checks and unchecks a task line", () => {
    const checked = setTaskState(DOC, 2, true);
    expect(checked.split("\n")[2]).toBe("- [x] buy milk");
    const unchecked = setTaskState(checked, 3, false);
    expect(unchecked.split("\n")[3]).toBe("- [ ] call dentist");
  });

  it("preserves indentation and bullet style", () => {
    const out = setTaskState(DOC, 4, true);
    expect(out.split("\n")[4]).toBe("  - [x] nested subtask");
    const star = setTaskState(DOC, 5, true);
    expect(star.split("\n")[5]).toBe("* [x] star-style task");
  });

  it("leaves every other line untouched", () => {
    const out = setTaskState(DOC, 2, true);
    const before = DOC.split("\n");
    const after = out.split("\n");
    for (let i = 0; i < before.length; i++) {
      if (i !== 2) expect(after[i]).toBe(before[i]);
    }
  });

  it("throws task_not_found for non-task lines", () => {
    try {
      setTaskState(DOC, 6, true);
      expect.unreachable();
    } catch (err) {
      expect((err as ToolError).reason).toBe("task_not_found");
    }
  });
});
