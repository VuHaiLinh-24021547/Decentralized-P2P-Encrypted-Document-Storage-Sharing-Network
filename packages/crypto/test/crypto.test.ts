import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE,
  Capsule,
  decryptFile,
  decryptMeta,
  deriveKeys,
  encryptFile,
  encryptMeta,
  generateDek,
  makeKFrags,
  reencrypt,
  unwrapDekAsOwner,
  unwrapDekAsRecipient,
  verifyKFrag,
  wrapDek,
} from "../src/index.ts";

const random = (n: number) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, i + 65536));
  return out;
};

describe("file encryption", () => {
  it.each([0, 1, CHUNK_SIZE, CHUNK_SIZE * 2 + 17])("round-trips %i bytes", async (size) => {
    const dek = generateDek();
    const data = random(size);
    expect(await decryptFile(dek, await encryptFile(dek, data))).toEqual(data);
  });

  it("detects tampering, truncation and the wrong key", async () => {
    const dek = generateDek();
    const blob = await encryptFile(dek, random(CHUNK_SIZE * 2 + 5));

    const flipped = blob.slice();
    flipped[100] ^= 1;
    await expect(decryptFile(dek, flipped)).rejects.toThrow();

    const truncated = blob.slice(0, 8 + CHUNK_SIZE + 16);
    await expect(decryptFile(dek, truncated)).rejects.toThrow();

    await expect(decryptFile(generateDek(), blob)).rejects.toThrow();
  });

  it("encrypts metadata", async () => {
    const dek = generateDek();
    const meta = { name: "secret.pdf", type: "application/pdf", size: 42 };
    const sealed = await encryptMeta(dek, meta);
    expect(new TextDecoder().decode(sealed)).not.toContain("secret");
    expect(await decryptMeta(dek, sealed)).toEqual(meta);
  });
});

describe("keys and proxy re-encryption", () => {
  it("derives the same keys from the same signature", async () => {
    const sig = random(65);
    const a = await deriveKeys(sig);
    const b = await deriveKeys(sig);
    expect(a.encPk).toEqual(b.encPk);
    expect(a.encPk).not.toEqual(a.sigPk);
    expect((await deriveKeys(random(65))).encPk).not.toEqual(a.encPk);
  });

  it("lets a recipient recover the DEK with 2 of 3 fragments", async () => {
    const owner = await deriveKeys(random(65));
    const alice = await deriveKeys(random(65));
    const mallory = await deriveKeys(random(65));
    const dek = generateDek();
    const { capsule, encDek } = wrapDek(owner.encPk, dek);

    expect(unwrapDekAsOwner(owner, capsule, encDek)).toEqual(dek);

    const kfrags = makeKFrags(owner, alice.encPk, 2, 3);
    const cfrags = kfrags.map((k) =>
      reencrypt(Capsule.fromBytes(capsule), verifyKFrag(k, owner.sigPk, owner.encPk, alice.encPk)).toBytes(),
    );

    expect(unwrapDekAsRecipient(alice, owner.encPk, owner.sigPk, capsule, cfrags.slice(1), encDek)).toEqual(dek);
    expect(() => unwrapDekAsRecipient(alice, owner.encPk, owner.sigPk, capsule, cfrags.slice(0, 1), encDek)).toThrow();
    expect(() => unwrapDekAsRecipient(mallory, owner.encPk, owner.sigPk, capsule, cfrags, encDek)).toThrow();
  });

  it("rejects fragments not signed by the owner", async () => {
    const owner = await deriveKeys(random(65));
    const alice = await deriveKeys(random(65));
    const forger = await deriveKeys(random(65));
    const [forged] = makeKFrags(forger, alice.encPk, 2, 3);
    expect(() => verifyKFrag(forged, owner.sigPk, owner.encPk, alice.encPk)).toThrow();
  });
});
