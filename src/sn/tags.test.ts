import { describe, expect, it } from "vitest";
import { sodiumReady } from "./crypto.js";
import { decryptTag, encryptTag, generateItemsKeyRaw } from "./protocol004.js";

const ITEMS_KEY_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NOTE_UUID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function freshItemsKey() {
  await sodiumReady();
  const bytes = await generateItemsKeyRaw();
  return { uuid: ITEMS_KEY_UUID, itemsKey: bytes };
}

function sealedTag(
  uuid: string,
  content: string,
  enc_item_key: string,
  items_key_id: string,
) {
  return { uuid, content_type: "Tag", content, enc_item_key, items_key_id };
}

describe("protocol004 tags", () => {
  it("round-trips a tag through encryptTag → decryptTag", async () => {
    const itemsKey = await freshItemsKey();
    const tagUuid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const encrypted = await encryptTag(
      { uuid: tagUuid, title: "work", references: [{ uuid: NOTE_UUID, content_type: "Note" }] },
      itemsKey,
    );
    const dec = await decryptTag(
      sealedTag(tagUuid, encrypted.content, encrypted.enc_item_key, encrypted.items_key_id),
      new Map([[itemsKey.uuid, itemsKey.itemsKey]]),
    );
    expect(dec.title).toBe("work");
    expect(dec.references).toEqual([{ uuid: NOTE_UUID, content_type: "Note" }]);
  });

  it("round-trips a tag with no references", async () => {
    const itemsKey = await freshItemsKey();
    const tagUuid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const encrypted = await encryptTag({ uuid: tagUuid, title: "empty", references: [] }, itemsKey);
    const dec = await decryptTag(
      sealedTag(tagUuid, encrypted.content, encrypted.enc_item_key, encrypted.items_key_id),
      new Map([[itemsKey.uuid, itemsKey.itemsKey]]),
    );
    expect(dec.title).toBe("empty");
    expect(dec.references).toEqual([]);
  });

  it("rejects a tag with no items_key_id", async () => {
    await expect(
      decryptTag(
        {
          uuid: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          content_type: "Tag",
          content: "x",
          enc_item_key: "x",
        },
        new Map(),
      ),
    ).rejects.toThrow(/items_key_id/);
  });

  it("keeps the TagToParentTag reference_type through the roundtrip", async () => {
    const itemsKey = await freshItemsKey();
    const childUuid = "11111111-1111-4111-8111-111111111111";
    const parentUuid = "22222222-2222-4222-8222-222222222222";
    const encrypted = await encryptTag(
      {
        uuid: childUuid,
        title: "child",
        references: [
          { uuid: parentUuid, content_type: "SN|Tag", reference_type: "TagToParentTag" },
        ],
      },
      itemsKey,
    );
    const dec = await decryptTag(
      sealedTag(childUuid, encrypted.content, encrypted.enc_item_key, encrypted.items_key_id),
      new Map([[itemsKey.uuid, itemsKey.itemsKey]]),
    );
    expect(dec.references).toEqual([
      { uuid: parentUuid, content_type: "SN|Tag", reference_type: "TagToParentTag" },
    ]);
  });
});