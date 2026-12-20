import { createRequire } from "node:module";

/**
 * libsodium's sumo build has an ESM entry that Node cannot load directly,
 * so it is pulled in through require() and initialised once.
 */
const requireCjs = createRequire(import.meta.url);
const sodiumLib = requireCjs("libsodium-wrappers-sumo") as typeof import("libsodium-wrappers-sumo");

let initialised: Promise<void> | undefined;

/** Resolve the libsodium module once its WASM has finished loading. */
export async function sodiumReady(): Promise<typeof sodiumLib> {
  initialised ??= sodiumLib.ready;
  await initialised;
  return sodiumLib;
}

const ARGON2_OUTPUT_BYTES = 64;

/** SHA-256 of a UTF-8 string, lowercase hex. */
export async function sha256Hex(input: string): Promise<string> {
  const s = await sodiumReady();
  return s.to_hex(s.crypto_hash_sha256(input));
}

/**
 * Derive the 64-byte protocol-004 key material with Argon2id.
 * The first and second 32-byte halves become the master key and the server password.
 */
export async function argon2id64(
  password: string,
  saltBytes: Uint8Array,
  opsLimit: number,
  memLimitBytes: number,
): Promise<Uint8Array> {
  const s = await sodiumReady();
  const expectedSalt = s.crypto_pwhash_SALTBYTES;
  if (saltBytes.length !== expectedSalt) {
    throw new Error(`salt must be ${expectedSalt} bytes, got ${saltBytes.length}`);
  }
  return s.crypto_pwhash(
    ARGON2_OUTPUT_BYTES,
    password,
    saltBytes,
    opsLimit,
    memLimitBytes,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
}

/** XChaCha20-Poly1305 with the authentication tag appended to the ciphertext. */
export async function xchachaEncrypt(
  plaintext: Uint8Array,
  aad: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Promise<Uint8Array> {
  const s = await sodiumReady();
  return s.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, aad, null, nonce, key);
}

/** Open a sealed buffer produced by {@link xchachaEncrypt}. */
export async function xchachaDecrypt(
  sealed: Uint8Array,
  aad: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Promise<Uint8Array> {
  const s = await sodiumReady();
  return s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, sealed, aad, nonce, key);
}

export async function randomBytes(count: number): Promise<Uint8Array> {
  return (await sodiumReady()).randombytes_buf(count);
}

export async function fromHex(hex: string): Promise<Uint8Array> {
  return (await sodiumReady()).from_hex(hex);
}

export async function toHex(bytes: Uint8Array): Promise<string> {
  return (await sodiumReady()).to_hex(bytes);
}

export async function fromBase64(encoded: string): Promise<Uint8Array> {
  const s = await sodiumReady();
  return s.from_base64(encoded, s.base64_variants.ORIGINAL);
}

export async function toBase64(bytes: Uint8Array): Promise<string> {
  const s = await sodiumReady();
  return s.to_base64(bytes, s.base64_variants.ORIGINAL);
}

export async function stringToBytes(text: string): Promise<Uint8Array> {
  return new TextEncoder().encode(text);
}

export function bytesToString(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}