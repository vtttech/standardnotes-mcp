#!/usr/bin/env node
import { deleteSession } from "../sn/session.js";

const HOW_TO =
  "Usage: standardnotes-mcp-logout <email>   (or set SN_EMAIL; from a source checkout: npm run logout -- <email>)";

function targetEmail(): string | undefined {
  const fromEnv = process.env.SN_EMAIL;
  return fromEnv !== undefined ? fromEnv : process.argv[2];
}

async function main(): Promise<void> {
  const email = targetEmail();
  if (email === undefined || email === "") {
    process.stderr.write(`${HOW_TO}\n`);
    process.exit(2);
  }
  const existed = await deleteSession(email);
  if (!existed) {
    process.stderr.write(`No keychain entry found for ${email}.\n`);
    process.exit(1);
  }
  process.stderr.write(`Removed keychain entry for ${email}.\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});