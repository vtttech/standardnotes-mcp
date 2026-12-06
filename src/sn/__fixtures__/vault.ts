/**
 * Test-only: builds a real, encrypted in-memory SN vault (items_key, notes,
 * tags) and a fake sync server around it, so client behaviour — scope,
 * governance, leak resistance — can be tested end to end without the
 * network. Excluded from the build via tsconfig.
 */
import { randomBytes, sodiumReady, toHex } from "../crypto.js";
import {
  decryptNote,
  encryptNote,
  encryptString,
  encryptTag,
  generateItemsKeyRaw,
  type TagReference,
} from "../protocol004.js";
import type { NoteType } from "../types.js";

export interface FixtureNote {
  uuid: string;
  title: string;
  text: string;
  noteType?: NoteType;
  references?: TagReference[];
  createdAt?: string;
  /** Protected in the SN app (re-auth required to open). */
  protected?: boolean;
  /** The editor that opens the note (e.g. a custom plugin). */
  editorIdentifier?: string;
}

export interface FixtureTag {
  uuid: string;
  title: string;
  notes?: string[];
  parent?: string;
}

export interface FixtureVault {
  session: Record<string, unknown>;
  /** Implementation for the mocked http.sync. */
  sync: (cfg: unknown, params: { items?: unknown[] }) => Promise<unknown>;
  /** Raw items pushed by the client, in order. */
  pushed: Array<Record<string, unknown>>;
  /** Response `meta` attached to every sync response (roles etc.). */
  meta: { auth?: { roles?: Array<{ uuid: string; name: string }> } };
  /** Simulates a deletion made in another SN client: the next sync response (push or pull) carries it. */
  deleteRemotely: (uuid: string) => void;
  /** Decrypts a pushed note item, to check what the client wrote. */
  decryptPushed: (item: Record<string, unknown>) => ReturnType<typeof decryptNote>;
}

let counter = 0;
export function uuid(n?: number): string {
  const v = (n ?? ++counter).toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${v}`;
}

export async function buildVault(opts: {
  notes: FixtureNote[];
  tags?: FixtureTag[];
  roles?: string[];
}): Promise<FixtureVault> {
  await sodiumReady();
  const masterKey = await randomBytes(32);
  const wrappingKey = await generateItemsKeyRaw();
  const itemsKey = await generateItemsKeyRaw();
  const itemsKeyUuid = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const ikAad = { u: itemsKeyUuid, v: "004", kp: { version: "004" } };
  const items: Array<Record<string, unknown>> = [
    {
      uuid: itemsKeyUuid,
      content_type: "SN|ItemsKey",
      enc_item_key: await encryptString(await toHex(wrappingKey), masterKey, ikAad),
      content: await encryptString(
        JSON.stringify({ version: "004", itemsKey: await toHex(itemsKey), isDefault: true }),
        wrappingKey,
        ikAad,
      ),
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_at_timestamp: 1,
      updated_at_timestamp: 1,
    },
  ];
  const ik = { uuid: itemsKeyUuid, itemsKey };
  let ts = 1_000;
  for (const n of opts.notes) {
    ts += 1;
    const enc = await encryptNote(
      {
        uuid: n.uuid,
        title: n.title,
        text: n.text,
        noteType: n.noteType ?? "plain-text",
        references: n.references,
        extra: {
          ...(n.protected ? { protected: true } : {}),
          ...(n.editorIdentifier ? { editorIdentifier: n.editorIdentifier } : {}),
        },
      },
      ik,
    );
    const created = n.createdAt ?? "2026-06-01T12:00:00.000Z";
    items.push({
      uuid: n.uuid,
      content_type: "Note",
      ...enc,
      created_at: created,
      updated_at: created,
      created_at_timestamp: Date.parse(created) * 1000,
      updated_at_timestamp: ts,
    });
  }
  for (const t of opts.tags ?? []) {
    ts += 1;
    const references: TagReference[] = (t.notes ?? []).map((u) => ({
      uuid: u,
      content_type: "Note",
    }));
    if (t.parent) {
      references.push({
        uuid: t.parent,
        content_type: "Tag",
        reference_type: "TagToParentTag",
      });
    }
    const enc = await encryptTag({ uuid: t.uuid, title: t.title, references }, ik);
    items.push({
      uuid: t.uuid,
      content_type: "Tag",
      ...enc,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      created_at_timestamp: 1,
      updated_at_timestamp: ts,
    });
  }

  const pushed: Array<Record<string, unknown>> = [];
  const meta: FixtureVault["meta"] = {
    auth: {
      roles: (opts.roles ?? ["CORE_USER"]).map((name, i) => ({
        uuid: uuid(900 + i),
        name,
      })),
    },
  };
  let served = false;
  const pending: Array<Record<string, unknown>> = [];
  let tick = 1_000_000;
  const vault: FixtureVault = {
    session: {
      serverUrl: "https://example.test",
      email: "a@b.co",
      sessionPayload: { access_token: "tok", refresh_token: "ref" },
      masterKeyHex: await toHex(masterKey),
      keyParams: { version: "004", identifier: "a@b.co", pw_nonce: "n" },
      syncToken: null,
      savedAt: new Date().toISOString(),
    },
    pushed,
    meta,
    decryptPushed: (item) =>
      decryptNote(item as unknown as Parameters<typeof decryptNote>[0], new Map([[itemsKeyUuid, itemsKey]])),
    deleteRemotely: (u) => {
      const idx = items.findIndex((x) => x.uuid === u);
      const contentType = idx >= 0 ? items[idx]!.content_type : "Note";
      if (idx >= 0) items.splice(idx, 1);
      pending.push({ uuid: u, content_type: contentType, deleted: true, updated_at_timestamp: Date.now() * 1000 });
    },
    sync: async (_cfg, params) => {
      const incoming = (params.items ?? []) as Array<Record<string, unknown>>;
      if (incoming.length > 0) {
        const saved = incoming.map((i) => {
          tick += 1;
          const item = {
            ...i,
            created_at: (i.created_at as string | undefined) ?? new Date().toISOString(),
            updated_at: new Date().toISOString(),
            // Like the real server: microsecond timestamps, assigned on save.
            created_at_timestamp: (i.created_at_timestamp as number | undefined) || Date.now() * 1000,
            updated_at_timestamp: Date.now() * 1000 + tick,
          };
          pushed.push(item);
          const idx = items.findIndex((x) => x.uuid === i.uuid);
          if (idx >= 0) items[idx] = item;
          else items.push(item);
          return item;
        });
        return { retrieved_items: pending.splice(0), saved_items: saved, conflicts: [], sync_token: "t", meta };
      }
      const retrieved = served ? pending.splice(0) : items;
      served = true;
      return { retrieved_items: retrieved, saved_items: [], conflicts: [], sync_token: "t", meta };
    },
  };
  return vault;
}
