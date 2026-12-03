import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { SnClient } from "../sn/client.js";
import { ToolError } from "../security/errors.js";
import { logger } from "../security/logger.js";

/**
 * Vault export: decrypted notes to a local folder of markdown files, for
 * backups and for pointing file-based tools at the vault. Gated behind
 * SN_ALLOW_EXPORT (registered only when set) because it writes plaintext
 * to disk. Protected notes are never exported; `ai: no-access` and
 * tag-scoped notes are already invisible to the client.
 */

export const exportInput = z.object({
  path: z
    .string()
    .min(1)
    .describe("Absolute directory to export into (created if missing)"),
  tag: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe("Export only this tag/folder subtree instead of the whole vault"),
  includeTrashed: z.boolean().default(false),
});

function sanitizeFilename(title: string): string {
  const cleaned = title
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned === "" ? "untitled" : cleaned;
}

export function registerExportHandlers(
  client: SnClient,
  exportDir: string | null,
) {
  return {
    vault_export: async (raw: unknown) => {
      const { path: target, tag, includeTrashed } = exportInput.parse(raw);
      if (!path.isAbsolute(target)) {
        throw new ToolError(
          "path_not_absolute",
          `Export path must be absolute, got "${target}".`,
          'Pass a full path like "C:\\\\backups\\\\sn-vault" or "/home/me/sn-vault".',
        );
      }
      const resolved = path.resolve(target);
      if (exportDir !== null) {
        const root = path.resolve(exportDir);
        if (resolved !== root && !resolved.startsWith(root + path.sep)) {
          throw new ToolError(
            "path_forbidden",
            `Exports are confined to ${root} (SN_EXPORT_DIR).`,
            `Choose a directory inside ${root}.`,
          );
        }
      }
      const notes = await client.listNotes({
        limit: 100_000,
        offset: 0,
        includeTrashed,
        tag,
        includeDescendants: true,
      });
      await fs.mkdir(resolved, { recursive: true });
      const index: Array<Record<string, unknown>> = [];
      let skippedProtected = 0;
      for (const summary of notes) {
        if (summary.protected) {
          skippedProtected++;
          continue;
        }
        const note = await client.getNote(summary.uuid);
        if (!note) continue;
        const ext = note.noteType === "super" ? ".json" : ".md";
        const filename = `${sanitizeFilename(note.title)} (${note.uuid.slice(0, 8)})${ext}`;
        await fs.writeFile(path.join(resolved, filename), note.text, "utf8");
        index.push({
          file: filename,
          uuid: note.uuid,
          title: note.title,
          tags: note.tags,
          noteType: note.noteType,
          createdAt: note.createdAt,
          updatedAt: note.updatedAt,
          trashed: note.trashed,
        });
      }
      await fs.writeFile(
        path.join(resolved, "index.json"),
        JSON.stringify(
          { exportedAt: new Date().toISOString(), notes: index },
          null,
          2,
        ),
        "utf8",
      );
      logger.info("Vault export complete", {
        path: resolved,
        exported: index.length,
        skippedProtected,
      });
      return {
        ok: true,
        path: resolved,
        exported: index.length,
        skippedProtected,
        indexFile: "index.json",
      };
    },
  };
}

export type ExportHandlers = ReturnType<typeof registerExportHandlers>;
