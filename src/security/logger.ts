import { redact, redactString } from "./redact.js";

type Level = "debug" | "info" | "warn" | "error";

function emit(level: Level, message: string, context?: unknown): void {
  let row = `[${level}] ${redactString(message)}`;
  if (context !== undefined) row += ` ${JSON.stringify(redact(context))}`;
  process.stderr.write(`${row}\n`);
}

export const logger = {
  debug(message: string, context?: unknown): void {
    if (!process.env.DEBUG) return;
    emit("debug", message, context);
  },
  info(message: string, context?: unknown): void {
    emit("info", message, context);
  },
  warn(message: string, context?: unknown): void {
    emit("warn", message, context);
  },
  error(message: string, context?: unknown): void {
    emit("error", message, context);
  },
};