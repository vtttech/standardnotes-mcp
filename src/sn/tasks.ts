import { ToolError } from "../security/errors.js";

/**
 * Markdown checkbox tasks (`- [ ]` / `- [x]`), the Obsidian-Tasks-style
 * vault query. Extraction is line-based and CRLF-safe; toggling rewrites
 * only the checkbox character on the target line.
 */

export interface TaskItem {
  /** 0-based line index within the note body. */
  line: number;
  text: string;
  done: boolean;
}

const TASK_LINE = /^(\s*[-*+]\s+)\[([ xX])\]\s+(.*)$/;

export function extractTasks(text: string): TaskItem[] {
  const lines = text.split(/\r?\n/);
  const tasks: TaskItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = TASK_LINE.exec(lines[i] ?? "");
    if (!m) continue;
    tasks.push({
      line: i,
      text: (m[3] ?? "").trim(),
      done: (m[2] ?? " ").toLowerCase() === "x",
    });
  }
  return tasks;
}

export function setTaskState(
  text: string,
  line: number,
  done: boolean,
): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const target = lines[line];
  if (target === undefined) {
    throw new ToolError(
      "task_not_found",
      `Line ${line} does not exist in this note.`,
      "Re-run notes_tasks to get current line numbers — the note may have changed.",
    );
  }
  const m = TASK_LINE.exec(target);
  if (!m) {
    throw new ToolError(
      "task_not_found",
      `Line ${line} is not a checkbox task line.`,
      "Re-run notes_tasks to get current line numbers — the note may have changed.",
    );
  }
  lines[line] = `${m[1]}[${done ? "x" : " "}] ${m[3]}`;
  return lines.join(eol);
}
