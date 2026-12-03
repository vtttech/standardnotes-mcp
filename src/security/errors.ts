/**
 * Structured tool errors. MCP clients (LLMs) recover far better from a
 * machine-readable `reason` plus a `recoveryHint` than from a bare message
 * string — the hint tells the agent what to do next (e.g. "run notes_search
 * to find the uuid") instead of leaving it to guess.
 */
export class ToolError extends Error {
  readonly reason: string;
  readonly recoveryHint?: string;

  constructor(reason: string, message: string, recoveryHint?: string) {
    super(message);
    this.name = "ToolError";
    this.reason = reason;
    this.recoveryHint = recoveryHint;
  }
}

export function isToolError(err: unknown): err is ToolError {
  return err instanceof ToolError;
}
