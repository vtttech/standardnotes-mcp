/**
 * Dev-only diagnostic: find one note (by uuid substring or title substring),
 * print its raw stored fields and the decoded shape of its ciphertext.
 * Not shipped in the npm package (excluded from `files`).
 */
import { loadSession } from "../sn/session.js";
import * as http from "../sn/http.js";
import { decryptString, type KeyParams004, type RootKey } from "../sn/protocol004.js";
import { fromHex, sodiumReady } from "../sn/crypto.js";

type Stored = NonNullable<Awaited<ReturnType<typeof loadSession>>>;

async function rootKeyFrom(stored: Stored): Promise<RootKey> {
  return {
    masterKey: await fromHex(stored.masterKeyHex),
    serverPassword: "",
    keyParams: stored.keyParams as KeyParams004,
  };
}

async function pullVault(stored: Stored): Promise<http.RawItem[]> {
  const out: http.RawItem[] = [];
  let syncToken: string | undefined;
  let cursorToken: string | undefined;
  do {
    const page = await http.sync(
      { serverUrl: stored.serverUrl, authToken: stored.sessionPayload.access_token },
      { syncToken, cursorToken, limit: 150 },
    );
    out.push(...page.retrieved_items.filter((it) => !it.deleted));
    syncToken = page.sync_token;
    cursorToken = page.cursor_token;
  } while (cursorToken);
  return out;
}

/** Vault item keys, unwrapped with the root key: uuid of SN|ItemsKey -> raw key bytes. */
async function unwrapItemKeys(items: http.RawItem[], rootKey: RootKey): Promise<Map<string, Uint8Array>> {
  const keys = new Map<string, Uint8Array>();
  for (const item of items) {
    if (item.content_type !== "SN|ItemsKey") continue;
    const wrapHex = await decryptString(item.enc_item_key, rootKey.masterKey, item.uuid);
    const wrap = await fromHex(wrapHex);
    const payload = JSON.parse(await decryptString(item.content, wrap, item.uuid)) as { itemsKey?: string };
    if (payload.itemsKey) keys.set(item.uuid, await fromHex(payload.itemsKey));
  }
  return keys;
}

function base64ToText(b64: string): string {
  return Buffer.from(b64, "base64").toString("utf8");
}

function printCipherShape(name: string, value: string): void {
  const chunks = value.split(":");
  process.stdout.write(
    [
      `--- ${name} ---`,
      `segments: ${chunks.length}`,
      `version: ${chunks[0]}`,
      `aad: ${base64ToText(chunks[3] ?? "")}`,
      `extra: ${chunks[4] ? base64ToText(chunks[4]) : "(none)"}`,
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  await sodiumReady();
  const email = process.env.SN_EMAIL;
  const needle = process.argv[2];
  if (!email) throw new Error("SN_EMAIL env required");
  if (!needle) throw new Error("Usage: npm run dump-note -- <uuid-or-title-substring>");

  const stored = await loadSession(email);
  if (!stored) throw new Error("No session in keychain; run `npm run login`");

  const rootKey = await rootKeyFrom(stored);
  const items = await pullVault(stored);
  const itemKeys = await unwrapItemKeys(items, rootKey);
  const notes = items.filter((it) => it.content_type === "Note");
  process.stdout.write(`Total notes on server: ${notes.length}\n`);
  const lowerNeedle = needle.toLowerCase();

  for (const note of notes) {
    const keyRef = note.items_key_id;
    const keyBytes = keyRef ? itemKeys.get(keyRef) : undefined;
    if (!keyBytes) continue;

    const perItemWrap = await fromHex(await decryptString(note.enc_item_key, keyBytes, note.uuid));
    const body = await decryptString(note.content, perItemWrap, note.uuid);
    let title = "";
    try {
      title = (JSON.parse(body) as { title?: string }).title ?? "";
    } catch {
      /* body is not a JSON object; the raw text prints at the end */
    }
    if (!note.uuid.includes(needle) && !title.toLowerCase().includes(lowerNeedle)) continue;

    process.stdout.write("\n=== MATCH ===\n");
    const scrubbed: Record<string, unknown> = { ...note } as unknown as Record<string, unknown>;
    delete scrubbed.content;
    delete scrubbed.enc_item_key;
    process.stdout.write("raw fields (ciphertext hidden):\n");
    process.stdout.write(`${JSON.stringify(scrubbed, null, 2)}\n`);
    printCipherShape("content", note.content);
    printCipherShape("enc_item_key", note.enc_item_key);
    process.stdout.write("--- decrypted ---\n");
    try {
      process.stdout.write(`${JSON.stringify(JSON.parse(body), null, 2)}\n`);
    } catch {
      process.stdout.write(`${body}\n`);
    }
  }
}

main().catch((problem: unknown) => {
  process.stderr.write(`FATAL: ${problem instanceof Error ? problem.stack ?? problem.message : String(problem)}\n`);
  process.exit(1);
});