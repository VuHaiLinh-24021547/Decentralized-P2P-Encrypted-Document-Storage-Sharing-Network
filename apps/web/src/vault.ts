import {
  decryptFile,
  decryptMeta,
  encryptFile,
  encryptMeta,
  generateDek,
  makeKFrags,
  sha256,
  unwrapDekAsOwner,
  unwrapDekAsRecipient,
  wrapDek,
  type FileMeta,
  type UserKeys,
} from "@dvault/crypto";
import {
  bytesToHex,
  getAddress,
  hexToBytes,
  parseEventLogs,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import {
  MIN_REPLICAS,
  PINATA_GATEWAY,
  PINATA_JWT,
  PRE_NODES,
  PRE_THRESHOLD,
  STORAGE_NODES,
  auditLog,
  fromBlock,
  identity,
  registry,
} from "./config";

export interface Ctx {
  pub: PublicClient;
  wallet: WalletClient;
  account: Address;
  keys: UserKeys;
}

export interface OnChainDoc {
  owner: Address;
  createdAt: bigint;
  fileHash: Hex;
  cid: string;
  encMeta: Hex;
  capsule: Hex;
  encDek: Hex;
}

export interface VaultDoc extends OnChainDoc {
  id: bigint;
  meta: FileMeta | null; // null when the DEK could not be recovered
}

export type Progress = (step: string) => void;

async function send(ctx: Ctx, address: Address, abi: typeof registry.abi, functionName: string, args: unknown[]) {
  const hash = await ctx.wallet.writeContract({
    address,
    abi,
    functionName,
    args,
    account: ctx.account,
    chain: ctx.wallet.chain,
  });
  const receipt = await ctx.pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaction ${hash} reverted`);
  return receipt;
}

const read = <T>(ctx: Ctx, c: typeof registry, functionName: string, args: unknown[]) =>
  ctx.pub.readContract({ address: c.address, abi: c.abi, functionName, args }) as Promise<T>;

export const getDocument = (ctx: Ctx, id: bigint) => read<OnChainDoc>(ctx, registry, "getDocument", [id]);

export async function getRegisteredKeys(ctx: Ctx, who: Address) {
  const [enc, sig] = await read<[Hex, Hex]>(ctx, identity, "keysOf", [who]);
  return enc === "0x" ? null : { encPk: hexToBytes(enc), sigPk: hexToBytes(sig) };
}

export async function registerKeys(ctx: Ctx) {
  await send(ctx, identity.address, identity.abi, "registerKeys", [bytesToHex(ctx.keys.encPk), bytesToHex(ctx.keys.sigPk)]);
}

async function postJson<T>(url: string, body: object): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${url} returned ${res.status}`);
  return data as T;
}

async function storeBlob(blob: Uint8Array, onProgress: Progress) {
  if (PINATA_JWT) {
    onProgress(`Uploading ${(blob.length / 1024).toFixed(0)} KiB to Pinata`);
    const form = new FormData();
    // Use a fixed placeholder filename so the real filename never leaves the browser unencrypted.
    form.append("file", new Blob([blob as BlobPart], { type: "application/octet-stream" }), "encrypted.bin");
    const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
      method: "POST",
      headers: { Authorization: `Bearer ${PINATA_JWT}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.details ?? data.error ?? `Pinata returned ${res.status}`);
    return { cid: data.IpfsHash as string, replicas: 1 };
  }

  let lastError: unknown;
  for (const node of STORAGE_NODES) {
    try {
      onProgress(`Uploading ${(blob.length / 1024).toFixed(0)} KiB to ${node}`);
      const res = await fetch(`${node}/add`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: blob as BlobPart,
      });
      if (!res.ok) throw new Error(`${node} returned ${res.status}`);
      const { cid, replicas } = (await res.json()) as { cid: string; replicas: number };
      if (replicas < MIN_REPLICAS) throw new Error(`Only ${replicas} of ${MIN_REPLICAS} required replicas pinned`);
      return { cid, replicas };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error("No storage nodes configured");
}

async function fetchBlob(cid: string) {
  if (PINATA_JWT) {
    const res = await fetch(`${PINATA_GATEWAY}/ipfs/${cid}`);
    if (!res.ok) throw new Error(`Pinata gateway returned ${res.status} for ${cid}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  for (const node of STORAGE_NODES) {
    try {
      const res = await fetch(`${node}/ipfs/${cid}`);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
    } catch {}
  }
  throw new Error(`Could not fetch ${cid} from any storage node`);
}

async function sealFile(ctx: Ctx, file: File, onProgress: Progress) {
  onProgress("Encrypting locally");
  const data = new Uint8Array(await file.arrayBuffer());
  const dek = generateDek();
  const [fileHash, blob, encMeta] = await Promise.all([
    sha256(data),
    encryptFile(dek, data),
    encryptMeta(dek, { name: file.name, type: file.type, size: file.size }),
  ]);
  const { cid } = await storeBlob(blob, onProgress);
  const { capsule, encDek } = wrapDek(ctx.keys.encPk, dek);
  return { cid, fileHash, encMeta, capsule, encDek };
}

export async function upload(ctx: Ctx, file: File, onProgress: Progress) {
  onProgress("Checking for duplicate file on-chain");
  const fileHash = bytesToHex(await sha256(new Uint8Array(await file.arrayBuffer())));
  const [exists, existingId, existingOwner] = await read<[boolean, bigint, Address]>(ctx, registry, "findByHash", [fileHash]);
  if (exists) {
    throw new Error(
      getAddress(existingOwner) === ctx.account
        ? `You already uploaded this file (Document #${existingId}).`
        : `This file is already registered by ${existingOwner} (Document #${existingId}). Duplicate upload blocked.`,
    );
  }
  const s = await sealFile(ctx, file, onProgress);
  onProgress("Waiting for wallet signature");
  const receipt = await send(ctx, registry.address, registry.abi, "registerDocument", [
    s.cid,
    bytesToHex(s.encMeta),
    bytesToHex(s.capsule),
    bytesToHex(s.encDek),
    bytesToHex(s.fileHash),
  ]);
  const [event] = parseEventLogs({ abi: registry.abi, logs: receipt.logs, eventName: "DocumentRegistered" });
  return (event.args as { docId: bigint }).docId;
}

async function recoverDek(ctx: Ctx, id: bigint, doc: OnChainDoc): Promise<Uint8Array> {
  const capsule = hexToBytes(doc.capsule);
  const encDek = hexToBytes(doc.encDek);
  if (getAddress(doc.owner) === ctx.account) return unwrapDekAsOwner(ctx.keys, capsule, encDek);

  const owner = await getRegisteredKeys(ctx, doc.owner);
  if (!owner) throw new Error("Document owner has no registered keys");
  const results = await Promise.allSettled(
    PRE_NODES.map((node) => postJson<{ cfrag: Hex }>(`${node}/reencrypt`, { docId: id.toString(), recipient: ctx.account })),
  );
  const cfrags = results.flatMap((r) => (r.status === "fulfilled" ? [hexToBytes(r.value.cfrag)] : []));
  if (cfrags.length < PRE_THRESHOLD) {
    const reason = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    throw new Error(`Only ${cfrags.length} of ${PRE_THRESHOLD} re-encryption nodes answered: ${reason?.reason?.message ?? ""}`);
  }
  return unwrapDekAsRecipient(ctx.keys, owner.encPk, owner.sigPk, capsule, cfrags.slice(0, PRE_THRESHOLD), encDek);
}

async function withMeta(ctx: Ctx, id: bigint): Promise<VaultDoc> {
  const doc = await getDocument(ctx, id);
  try {
    const dek = await recoverDek(ctx, id, doc);
    return { ...doc, id, meta: await decryptMeta(dek, hexToBytes(doc.encMeta)) };
  } catch {
    return { ...doc, id, meta: null };
  }
}

export async function listOwned(ctx: Ctx) {
  const logs = await ctx.pub.getContractEvents({
    address: registry.address,
    abi: registry.abi,
    eventName: "DocumentRegistered",
    args: { owner: ctx.account },
    fromBlock,
  });
  const ids = logs.map((l) => (l.args as { docId: bigint }).docId);
  return Promise.all(ids.reverse().map((id) => withMeta(ctx, id)));
}

export async function listShared(ctx: Ctx) {
  const logs = await ctx.pub.getContractEvents({
    address: registry.address,
    abi: registry.abi,
    eventName: "AccessGranted",
    args: { to: ctx.account },
    fromBlock,
  });
  const ids = [...new Set(logs.map((l) => (l.args as { docId: bigint }).docId))];
  const active = await Promise.all(ids.map((id) => read<boolean>(ctx, registry, "hasAccess", [id, ctx.account])));
  return Promise.all(ids.filter((_, i) => active[i]).reverse().map((id) => withMeta(ctx, id)));
}

export async function download(ctx: Ctx, id: bigint, onProgress: Progress, logAccess: boolean) {
  onProgress("Checking access on-chain");
  if (!(await read<boolean>(ctx, registry, "hasAccess", [id, ctx.account]))) throw new Error("You do not have access to this document");
  const doc = await getDocument(ctx, id);
  onProgress("Recovering the document key");
  const dek = await recoverDek(ctx, id, doc);
  onProgress("Fetching encrypted file from IPFS");
  const blob = await fetchBlob(doc.cid);
  onProgress("Decrypting");
  const data = await decryptFile(dek, blob);
  if (bytesToHex(await sha256(data)) !== doc.fileHash) throw new Error("File hash does not match the on-chain record");
  const meta = await decryptMeta(dek, hexToBytes(doc.encMeta));
  if (logAccess) {
    onProgress("Recording access on-chain");
    await send(ctx, registry.address, registry.abi, "logAccess", [id]);
  }
  return { data, meta };
}

export async function share(ctx: Ctx, id: bigint, recipients: Address[], expiresAt: bigint, onProgress: Progress) {
  for (const recipient of recipients) {
    const keys = await getRegisteredKeys(ctx, recipient);
    if (!keys) throw new Error(`${recipient} has not set up dVault yet, so there is no key to share with`);
    onProgress(`Distributing key fragments for ${recipient.slice(0, 8)}…`);
    const kfrags = makeKFrags(ctx.keys, keys.encPk, PRE_THRESHOLD, PRE_NODES.length);
    const results = await Promise.allSettled(
      PRE_NODES.map((node, i) =>
        postJson(`${node}/kfrags`, { docId: id.toString(), recipient, kfrag: bytesToHex(kfrags[i]) }),
      ),
    );
    const stored = results.filter((r) => r.status === "fulfilled").length;
    if (stored < PRE_THRESHOLD) throw new Error(`Only ${stored} re-encryption nodes accepted fragments`);
  }
  onProgress("Waiting for wallet signature");
  await send(ctx, registry.address, registry.abi, "grantAccessBatch", [id, recipients, recipients.map(() => expiresAt)]);
}

export async function revoke(ctx: Ctx, id: bigint, who: Address) {
  await send(ctx, registry.address, registry.abi, "revokeAccess", [id, who]);
}

/// Re-encrypts under a fresh DEK. Existing key fragments stay valid, so remaining grantees keep access.
export async function rotateKey(ctx: Ctx, id: bigint, onProgress: Progress) {
  const { data, meta } = await download(ctx, id, onProgress, false);
  const s = await sealFile(ctx, new File([data as BlobPart], meta.name, { type: meta.type }), onProgress);
  onProgress("Waiting for wallet signature");
  await send(ctx, registry.address, registry.abi, "rotateKey", [
    id,
    s.cid,
    bytesToHex(s.encMeta),
    bytesToHex(s.capsule),
    bytesToHex(s.encDek),
  ]);
}

export interface Grant {
  address: Address;
  expiresAt: bigint;
}

export async function listGrants(ctx: Ctx, id: bigint): Promise<Grant[]> {
  const logs = await ctx.pub.getContractEvents({
    address: registry.address,
    abi: registry.abi,
    eventName: "AccessGranted",
    args: { docId: id },
    fromBlock,
  });
  const addresses = [...new Set(logs.map((l) => (l.args as { to: Address }).to))];
  const expiries = await Promise.all(addresses.map((a) => read<bigint>(ctx, registry, "accessExpiry", [id, a])));
  return addresses.map((address, i) => ({ address, expiresAt: expiries[i] })).filter((g) => g.expiresAt > 0n);
}

export const AUDIT_ACTIONS = ["Uploaded", "Access granted", "Access revoked", "Key rotated", "Downloaded"] as const;

export interface AuditRow {
  action: (typeof AUDIT_ACTIONS)[number];
  actor: Address;
  subject: Address;
  timestamp: bigint;
  txHash: Hash;
}

export async function replicaCount(cid: string): Promise<number> {
  if (PINATA_JWT) {
    try {
      const res = await fetch(`https://api.pinata.cloud/data/pinList?hashContains=${encodeURIComponent(cid)}&status=pinned`, {
        headers: { Authorization: `Bearer ${PINATA_JWT}` },
      });
      if (!res.ok) return 0;
      const { count } = (await res.json()) as { count: number };
      return count > 0 ? 1 : 0;
    } catch {
      return 0;
    }
  }

  const results = await Promise.allSettled(
    STORAGE_NODES.map(async (node) => {
      const res = await fetch(`${node}/pinned/${cid}`);
      if (!res.ok) return false;
      const { pinned } = (await res.json()) as { pinned: boolean };
      return pinned;
    }),
  );
  return results.filter((r) => r.status === "fulfilled" && r.value).length;
}

export async function auditTrail(ctx: Ctx, id: bigint): Promise<AuditRow[]> {
  const logs = await ctx.pub.getContractEvents({
    address: auditLog.address,
    abi: auditLog.abi,
    eventName: "AuditEntry",
    args: { docId: id },
    fromBlock,
  });
  return logs.map((l) => {
    const a = l.args as { action: number; actor: Address; subject: Address; timestamp: bigint };
    return { action: AUDIT_ACTIONS[a.action], actor: a.actor, subject: a.subject, timestamp: a.timestamp, txHash: l.transactionHash };
  });
}
