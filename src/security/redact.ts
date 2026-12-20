/** Field names that are masked outright, in any casing. */
const SECRET_NAMES = [
  "password",
  "pw",
  "mk",
  "ak",
  "masterKey",
  "rootKey",
  "itemsKey",
  "authKey",
  "serverPassword",
  "session",
  "accessToken",
  "refreshToken",
  "jwt",
  "authorization",
];
const SECRET_FIELD = new RegExp(`\\b(?:${SECRET_NAMES.join("|")})\\b`, "i");

/** Anything that looks like a base64-ish blob of 32+ characters is treated as a token. */
const TOKENLIKE_RUN = /\b[A-Za-z0-9+/_-]{32,}={0,2}\b/g;

const NESTING_CAP = 8;
const MASK = "[REDACTED]";

/** Replace token-like runs inside plain text. */
function maskRuns(text: string): string {
  return text.replace(TOKENLIKE_RUN, MASK);
}

/** Deep copy of a log payload with secrets replaced by placeholders. */
export function redact(payload: unknown, level = 0): unknown {
  if (level > NESTING_CAP) return "[depth-limit]";
  if (payload === null || payload === undefined) return payload;

  if (typeof payload === "string") return maskRuns(payload);
  if (typeof payload !== "object") return payload;
  if (Array.isArray(payload)) return payload.map((entry) => redact(entry, level + 1));

  const masked: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(payload as Record<string, unknown>)) {
    masked[field] = SECRET_FIELD.test(field) ? MASK : redact(value, level + 1);
  }
  return masked;
}

/** Redact token-like runs in a single free-text string. */
export function redactString(text: string): string {
  return maskRuns(text);
}