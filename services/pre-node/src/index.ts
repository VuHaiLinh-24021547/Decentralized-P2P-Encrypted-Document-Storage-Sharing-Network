import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import cors from "cors";
import express from "express";
import { createPublicClient, getAddress, hexToBytes, http, toHex, type Abi, type Address, type Hex } from "viem";
import { Capsule, reencrypt, verifyKFrag } from "@dvault/crypto";

const PORT = Number(process.env.PORT ?? 7001);
const RPC_URL = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const DATA_DIR = process.env.DATA_DIR ?? `.data/pre-${PORT}`;
const DEPLOYMENT =
  process.env.DEPLOYMENT ?? new URL("../../../packages/contracts/deployments/localhost.json", import.meta.url).pathname;

const deployment = JSON.parse(readFileSync(DEPLOYMENT, "utf8"));
const registry = deployment.contracts.DocumentRegistry as { address: Address; abi: Abi };
const identity = deployment.contracts.IdentityRegistry as { address: Address; abi: Abi };
const chain = createPublicClient({ transport: http(RPC_URL) });

const storePath = join(DATA_DIR, "kfrags.json");
await mkdir(DATA_DIR, { recursive: true });
const kfrags: Record<string, Hex> = await readFile(storePath, "utf8").then(JSON.parse, () => ({}));
const keyOf = (docId: bigint, recipient: Address) => `${docId}:${recipient}`;

type Doc = { owner: Address; capsule: Hex };

async function loadContext(docId: bigint, recipient: Address) {
  const doc = (await chain.readContract({ ...registry, functionName: "getDocument", args: [docId] })) as Doc;
  const [ownerEnc, ownerSig] = (await chain.readContract({ ...identity, functionName: "keysOf", args: [doc.owner] })) as Hex[];
  const [recipientEnc] = (await chain.readContract({ ...identity, functionName: "keysOf", args: [recipient] })) as Hex[];
  if (ownerEnc === "0x" || recipientEnc === "0x") throw new HttpError(400, "Owner or recipient has no registered keys");
  return { doc, ownerEnc: hexToBytes(ownerEnc), ownerSig: hexToBytes(ownerSig), recipientEnc: hexToBytes(recipientEnc) };
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function parseBody(body: unknown) {
  const { docId, recipient } = (body ?? {}) as { docId?: unknown; recipient?: unknown };
  if (typeof docId !== "string" && typeof docId !== "number") throw new HttpError(400, "docId required");
  if (typeof recipient !== "string") throw new HttpError(400, "recipient required");
  return { docId: BigInt(docId), recipient: getAddress(recipient) };
}

const app = express();
app.use(cors());
app.use(express.json({ limit: "64kb" }));

// The fragment is signed by the owner's registered Umbral signing key, so no wallet signature is needed.
app.post("/kfrags", async (req, res) => {
  const { docId, recipient } = parseBody(req.body);
  const kfrag = req.body.kfrag as Hex;
  const ctx = await loadContext(docId, recipient);
  try {
    verifyKFrag(hexToBytes(kfrag), ctx.ownerSig, ctx.ownerEnc, ctx.recipientEnc);
  } catch {
    throw new HttpError(400, "Key fragment not signed by the document owner");
  }
  kfrags[keyOf(docId, recipient)] = kfrag;
  await writeFile(storePath, JSON.stringify(kfrags));
  res.json({ ok: true });
});

// No caller auth: a capsule fragment is useless to anyone without the recipient's secret key.
app.post("/reencrypt", async (req, res) => {
  const { docId, recipient } = parseBody(req.body);
  const allowed = await chain.readContract({ ...registry, functionName: "hasAccess", args: [docId, recipient] });
  if (!allowed) throw new HttpError(403, "Recipient is not on the document ACL");
  const kfrag = kfrags[keyOf(docId, recipient)];
  if (!kfrag) throw new HttpError(404, "No key fragment for this recipient");
  const ctx = await loadContext(docId, recipient);
  // Re-verify against current on-chain keys in case either party re-registered.
  const verified = verifyKFrag(hexToBytes(kfrag), ctx.ownerSig, ctx.ownerEnc, ctx.recipientEnc);
  const cfrag = reencrypt(Capsule.fromBytes(hexToBytes(ctx.doc.capsule)), verified);
  res.json({ cfrag: toHex(cfrag.toBytes()) });
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, fragments: Object.keys(kfrags).length });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = err instanceof HttpError ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: err.message });
});

app.listen(PORT, "127.0.0.1", () => console.log(`PRE node listening on http://127.0.0.1:${PORT}`));
