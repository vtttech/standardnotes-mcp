import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * True when the module at `metaUrl` is the script node was started with.
 *
 * Compares real paths, because npm installs global commands on macOS and
 * Linux as symlinks named after the command (e.g. `standardnotes-mcp-login`
 * -> dist/cli/login.js), so `process.argv[1]` is the link, not the file.
 */
export function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}
