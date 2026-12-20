import { describe, expect, it } from "vitest";
import { randomBytes, toHex } from "./crypto.js";
import {
  decryptItemsKey,
  decryptNote,
  decryptString,
  deriveRootKey,
  encryptNote,
  encryptString,
  generateItemsKeyRaw,
  parseEncryptedString,
  type KeyParams004,
  type RootKey,
} from "./protocol004.js";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const ITEMS_KEY_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function freshKey(): Promise<Uint8Array> {
  return randomBytes(32);
}

function rootFrom(masterKey: Uint8Array): RootKey {
  return {
    masterKey,
    serverPassword: "00".repeat(32),
    keyParams: { version: "004", identifier: "u", pw_nonce: "n" },
  };
}

interface SealedNote {
  uuid: string;
  content_type: string;
  content: string;
  enc_item_key: string;
  items_key_id: string;
  created_at: string;
  updated_at: string;
}

/** Seal an arbitrary note document the way the official app would. */
async function sealNoteDoc(
  uuid: string,
  doc: Record<string, unknown>,
  itemsKey: { uuid: string; itemsKey: Uint8Array },
): Promise<SealedNote> {
  const perItem = await generateItemsKeyRaw();
  const aad = { u: uuid, v: "004" };
  return {
    uuid,
    content_type: "Note",
    content: await encryptString(JSON.stringify(doc), perItem, aad),
    enc_item_key: await encryptString(await toHex(perItem), itemsKey.itemsKey, aad),
    items_key_id: itemsKey.uuid,
    created_at: "",
    updated_at: "",
  };
}

describe("004 payload framing", () => {
  it("seals and opens a string with the uuid bound in the AAD", async () => {
    const key = await freshKey();
    const sealed = await encryptString("hello world", key, { u: UUID_A, v: "004", kp: "k" });
    expect(await decryptString(sealed, key, UUID_A)).toBe("hello world");
  });

  it("refuses to open a payload against another uuid", async () => {
    const key = await freshKey();
    const sealed = await encryptString("x", key, { u: UUID_A, v: "004", kp: "k" });
    await expect(decryptString(sealed, key, UUID_B)).rejects.toThrow(/AAD uuid mismatch/);
  });

  it("refuses unknown versions, short payloads and asymmetric payloads", async () => {
    await expect(parseEncryptedString("003:a:b:c")).rejects.toThrow(/version/);
    await expect(parseEncryptedString("004:a:b")).rejects.toThrow(/4 or 5/);
    await expect(parseEncryptedString("004_Asym:a:b:c")).rejects.toThrow(/Asymmetric/);
  });

  it("writes five segments and treats a missing fifth as empty JSON", async () => {
    const key = await freshKey();
    const sealed = await encryptString("x", key, { u: UUID_A, v: "004", kp: "k" });
    expect(sealed.split(":").length).toBe(5);
    const parsed = await parseEncryptedString(sealed);
    expect(parsed.additionalDataB64).toBe("e30=");
  });
});

describe("deriveRootKey", () => {
  it("splits the stretched output into a 32-byte master key and a hex server password", async () => {
    const params: KeyParams004 = {
      version: "004",
      identifier: "user@example.com",
      pw_nonce: "deadbeef".repeat(8),
    };
    const root = await deriveRootKey("correct horse battery staple", params);
    expect(root.masterKey.length).toBe(32);
    expect(root.serverPassword).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses pre-004 accounts", async () => {
    const legacy = { version: "003", identifier: "u", pw_nonce: "x" } as unknown as KeyParams004;
    await expect(deriveRootKey("pw", legacy)).rejects.toThrow(/004/);
  });
});

describe("notes", () => {
  it("round-trips encryptNote â†’ decryptNote with flags defaulting to false", async () => {
    const itemsKeyBytes = await generateItemsKeyRaw();
    const itemsKey = { uuid: ITEMS_KEY_UUID, itemsKey: itemsKeyBytes };
    const sealed = await encryptNote(
      { uuid: UUID_B, title: "My title", text: "My body text", trashed: false },
      itemsKey,
    );
    const dec = await decryptNote(
      { ...sealed, uuid: UUID_B, content_type: "Note", created_at: "", updated_at: "" },
      new Map([[ITEMS_KEY_UUID, itemsKeyBytes]]),
    );
    expect(dec.title).toBe("My title");
    expect(dec.text).toBe("My body text");
    expect(dec.trashed).toBe(false);
    // Notes sealed by this server never carry protected/locked marks.
    expect(dec.protected).toBe(false);
    expect(dec.locked).toBe(false);
  });

  it("reports SN's protected flag and the appData edit lock", async () => {
    const itemsKeyBytes = await generateItemsKeyRaw();
    const itemsKey = { uuid: ITEMS_KEY_UUID, itemsKey: itemsKeyBytes };
    const sealed = await sealNoteDoc(
      UUID_B,
      {
        title: "Secret",
        text: "very sensitive",
        noteType: "plain-text",
        protected: true,
        appData: { "org.standardnotes.sn": { locked: true } },
      },
      itemsKey,
    );
    const dec = await decryptNote(sealed, new Map([[ITEMS_KEY_UUID, itemsKeyBytes]]));
    expect(dec.protected).toBe(true);
    expect(dec.locked).toBe(true);
    // The protocol layer only reports the flags; gating belongs to the tool layer.
    expect(dec.title).toBe("Secret");
    expect(dec.text).toBe("very sensitive");
  });

  it("keeps references, other appData domains and unknown keys through an edit", async () => {
    const itemsKeyBytes = await generateItemsKeyRaw();
    const itemsKey = { uuid: ITEMS_KEY_UUID, itemsKey: itemsKeyBytes };
    const refs = [
      {
        uuid: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        content_type: "Note",
        reference_type: "NoteToNote",
      },
    ];
    const sealed = await sealNoteDoc(
      UUID_B,
      {
        title: "Linked",
        text: "before",
        noteType: "plain-text",
        references: refs,
        spellcheck: false,
        appData: {
          "org.standardnotes.sn": { prefersPlainEditor: true, pinned: false },
          "com.example.ext": { foo: 1 },
        },
      },
      itemsKey,
    );
    const keyMap = new Map([[ITEMS_KEY_UUID, itemsKeyBytes]]);
    const dec = await decryptNote(sealed, keyMap);
    expect(dec.references).toEqual(refs);
    expect(dec.extra).toMatchObject({ spellcheck: false });
    expect(dec.extra).not.toHaveProperty("text");

    const reenc = await encryptNote({ ...dec, text: "after" }, itemsKey);
    const again = await decryptNote(
      { ...reenc, uuid: UUID_B, content_type: "Note", created_at: "", updated_at: "" },
      keyMap,
    );
    expect(again.text).toBe("after");
    expect(again.references).toEqual(refs);
    expect(again.extra.spellcheck).toBe(false);
    const appData = again.extra.appData as Record<string, Record<string, unknown>>;
    expect(appData["com.example.ext"]).toEqual({ foo: 1 });
    expect(appData["org.standardnotes.sn"].prefersPlainEditor).toBe(true);
    expect(typeof appData["org.standardnotes.sn"].client_updated_at).toBe("string");
  });
});

describe("items keys", () => {
  it("unwraps both layers down to the items key bytes", async () => {
    const masterKey = await freshKey();
    const wrappingKey = await generateItemsKeyRaw();
    const realItemsKey = await generateItemsKeyRaw();
    const aad = { u: ITEMS_KEY_UUID, v: "004", kp: { version: "004" } };

    const item = {
      uuid: ITEMS_KEY_UUID,
      content_type: "SN|ItemsKey",
      enc_item_key: await encryptString(await toHex(wrappingKey), masterKey, aad),
      content: await encryptString(
        JSON.stringify({ version: "004", itemsKey: await toHex(realItemsKey) }),
        wrappingKey,
        aad,
      ),
    };
    const unwrapped = await decryptItemsKey(item, rootFrom(masterKey));
    expect(unwrapped.uuid).toBe(ITEMS_KEY_UUID);
    expect(await toHex(unwrapped.itemsKey)).toBe(await toHex(realItemsKey));
  });

  it("names the item when the decrypted content is not JSON", async () => {
    const masterKey = await freshKey();
    const wrappingKey = await generateItemsKeyRaw();
    const aad = { u: ITEMS_KEY_UUID, v: "004", kp: { version: "004" } };
    const item = {
      uuid: ITEMS_KEY_UUID,
      content_type: "SN|ItemsKey",
      enc_item_key: await encryptString(await toHex(wrappingKey), masterKey, aad),
      // Authentic ciphertext, but the plaintext is not a JSON document.
      content: await encryptString("definitely not json", wrappingKey, aad),
    };
    await expect(decryptItemsKey(item, rootFrom(masterKey))).rejects.toThrow(
      /items_key content for .* is not valid JSON/,
    );
  });
});
