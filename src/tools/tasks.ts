import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { uuidSchema } from "./notes.js";

export const tasksInput = z.object({
  includeDone: z
    .boolean()
    .default(false)
    .describe("Include completed tasks (default: open tasks only)"),
  tag: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe("Restrict to notes under this tag/folder (subtree included)"),
  noteUuid: uuidSchema
    .optional()
    .describe("Restrict to one note"),
  limit: z.number().int().min(1).max(500).default(100),
});

export const taskToggleInput = z.object({
  uuid: uuidSchema.describe("The note containing the task"),
  line: z
    .number()
    .int()
    .min(0)
    .describe("Line number from notes_tasks (0-based, within the note body)"),
  done: z.boolean().describe("true = check the box, false = uncheck"),
});

export function registerTaskHandlers(client: SnClient) {
  return {
    notes_tasks: async (raw: unknown) => {
      const args = tasksInput.parse(raw ?? {});
      const tasks = await client.listTasks(args);
      return { count: tasks.length, tasks };
    },
    notes_task_toggle: async (raw: unknown) => {
      const { uuid, line, done } = taskToggleInput.parse(raw);
      const delta = await client.toggleTask(uuid, line, done);
      await client.sync();
      return { ok: true, uuid, line, done, ...delta };
    },
  };
}

export type TaskHandlers = ReturnType<typeof registerTaskHandlers>;
