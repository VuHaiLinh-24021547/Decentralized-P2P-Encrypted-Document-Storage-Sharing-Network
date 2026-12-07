import {
  Capsule,
  CapsuleFrag,
  KeyFrag,
  PublicKey,
  SecretKey,
  SecretKeyFactory,
  Signer,
  decryptOriginal,
  decryptReencrypted,
  encrypt,
  generateKFrags,
} from "@nucypher/umbral-pre";

export const CHUNK_SIZE = 256 * 1024;
const TAG_SIZE = 16;
const PREFIX_SIZE = 8;

/// The wallet signs this once per session; the signature seeds the Umbral keys.
export const KEY_DERIVATION_MESSAGE =
  "dVault encryption key v1\n\nSigning this derives your private document key. Only sign it on the dVault app.";

export interface UserKeys {
  encSk: SecretKey;
  sigSk: SecretKey;
  encPk: Uint8Array;
  sigPk: Uint8Array;
}

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const buf = (u: Uint8Array) => u as BufferSource;

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle.digest("SHA-256", buf(data)));
}

/// ECDSA signatures from wallets are deterministic (RFC 6979), so the same wallet always gets the same keys.
export async function deriveKeys(signature: Uint8Array): Promise<UserKeys> {
  const ikm = await subtle.importKey("raw", buf(signature), "HKDF", false, ["deriveBits"]);
  const seed = await subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("dvault"), info: enc.encode("umbral-seed") },
    ikm,
    SecretKeyFactory.seedSize() * 8,
  );
  const factory = SecretKeyFactory.fromSecureRandomness(new Uint8Array(seed));
  const encSk = factory.makeKey(enc.encode("encryption"));
  const sigSk = factory.makeKey(enc.encode("signing"));
  return {
    encSk,
    sigSk,
    encPk: encSk.publicKey().toCompressedBytes(),
    sigPk: sigSk.publicKey().toCompressedBytes(),
  };
}

export function generateDek(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(32));
}

function aesKey(dek: Uint8Array) {
  return subtle.importKey("raw", buf(dek), "AES-GCM", false, ["encrypt", "decrypt"]);
}

function chunkNonce(prefix: Uint8Array, index: number) {
  const nonce = new Uint8Array(12);
  nonce.set(prefix);
  new DataView(nonce.buffer).setUint32(PREFIX_SIZE, index);
  return nonce;
}

// The last-chunk flag in the AAD stops an attacker from truncating the file at a chunk boundary.
const aad = (isLast: boolean) => new Uint8Array([isLast ? 1 : 0]);

/// Layout: 8-byte random nonce prefix, then each 256 KiB chunk sealed with AES-256-GCM.
// shortcut: holds the whole file in memory; switch to ReadableStream for multi-GB files.
export async function encryptFile(dek: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await aesKey(dek);
  const prefix = globalThis.crypto.getRandomValues(new Uint8Array(PREFIX_SIZE));
  const count = Math.max(1, Math.ceil(data.length / CHUNK_SIZE));
  const out = new Uint8Array(PREFIX_SIZE + data.length + count * TAG_SIZE);
  out.set(prefix);
  let offset = PREFIX_SIZE;
  for (let i = 0; i < count; i++) {
    const plain = data.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    const sealed = await subtle.encrypt(
      { name: "AES-GCM", iv: chunkNonce(prefix, i), additionalData: aad(i === count - 1) },
      key,
      buf(plain),
    );
    out.set(new Uint8Array(sealed), offset);
    offset += sealed.byteLength;
  }
  return out;
}

export async function decryptFile(dek: Uint8Array, blob: Uint8Array): Promise<Uint8Array> {
  if (blob.length < PREFIX_SIZE + TAG_SIZE) throw new Error("Encrypted file is truncated");
  const key = await aesKey(dek);
  const prefix = blob.subarray(0, PREFIX_SIZE);
  const body = blob.subarray(PREFIX_SIZE);
  const sealedChunk = CHUNK_SIZE + TAG_SIZE;
  const count = Math.max(1, Math.ceil(body.length / sealedChunk));
  const out = new Uint8Array(body.length - count * TAG_SIZE);
  for (let i = 0; i < count; i++) {
    const sealed = body.subarray(i * sealedChunk, (i + 1) * sealedChunk);
    const plain = await subtle.decrypt(
      { name: "AES-GCM", iv: chunkNonce(prefix, i), additionalData: aad(i === count - 1) },
      key,
      buf(sealed),
    );
    out.set(new Uint8Array(plain), i * CHUNK_SIZE);
  }
  return out;
}

export interface FileMeta {
  name: string;
  type: string;
  size: number;
}

/// Metadata uses a random 96-bit nonce; collision with a file chunk nonce is negligible.
export async function encryptMeta(dek: Uint8Array, meta: FileMeta): Promise<Uint8Array> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = await subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(dek), enc.encode(JSON.stringify(meta)));
  const out = new Uint8Array(12 + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), 12);
  return out;
}

export async function decryptMeta(dek: Uint8Array, data: Uint8Array): Promise<FileMeta> {
  const plain = await subtle.decrypt(
    { name: "AES-GCM", iv: buf(data.subarray(0, 12)) },
    await aesKey(dek),
    buf(data.subarray(12)),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

export function wrapDek(ownerEncPk: Uint8Array, dek: Uint8Array) {
  const [capsule, encDek] = encrypt(PublicKey.fromCompressedBytes(ownerEncPk), dek);
  return { capsule: capsule.toBytes(), encDek };
}

export function unwrapDekAsOwner(keys: UserKeys, capsule: Uint8Array, encDek: Uint8Array): Uint8Array {
  return decryptOriginal(keys.encSk, Capsule.fromBytes(capsule), encDek);
}

/// Splits the owner->recipient re-encryption key into `shares` fragments, any `threshold` of which suffice.
export function makeKFrags(owner: UserKeys, recipientEncPk: Uint8Array, threshold: number, shares: number) {
  return generateKFrags(
    owner.encSk,
    PublicKey.fromCompressedBytes(recipientEncPk),
    new Signer(owner.sigSk),
    threshold,
    shares,
    true,
    true,
  ).map((k) => k.toBytes());
}

/// Run by PRE nodes: rejects fragments not signed by the owner's registered signing key.
export function verifyKFrag(kfrag: Uint8Array, ownerSigPk: Uint8Array, ownerEncPk: Uint8Array, recipientEncPk: Uint8Array) {
  return KeyFrag.fromBytes(kfrag).verify(
    PublicKey.fromCompressedBytes(ownerSigPk),
    PublicKey.fromCompressedBytes(ownerEncPk),
    PublicKey.fromCompressedBytes(recipientEncPk),
  );
}

export function unwrapDekAsRecipient(
  recipient: UserKeys,
  ownerEncPk: Uint8Array,
  ownerSigPk: Uint8Array,
  capsuleBytes: Uint8Array,
  cfrags: Uint8Array[],
  encDek: Uint8Array,
): Uint8Array {
  const capsule = Capsule.fromBytes(capsuleBytes);
  const delegating = PublicKey.fromCompressedBytes(ownerEncPk);
  const verifying = PublicKey.fromCompressedBytes(ownerSigPk);
  const receiving = recipient.encSk.publicKey();
  const verified = cfrags.map((c) => CapsuleFrag.fromBytes(c).verify(capsule, verifying, delegating, receiving));
  return decryptReencrypted(recipient.encSk, delegating, capsule, verified, encDek);
}

export { Capsule, reencrypt } from "@nucypher/umbral-pre";
