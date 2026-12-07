import cors from "cors";
import express from "express";
import { withBitswap } from "@helia/bitswap";
import { withLibp2pLight } from "@helia/libp2p";
import { unixfs } from "@helia/unixfs";
import { identify } from "@libp2p/identify";
import { noise } from "@libp2p/noise";
import { tcp } from "@libp2p/tcp";
import { yamux } from "@libp2p/yamux";
import { multiaddr } from "@multiformats/multiaddr";
import { FsBlockstore } from "blockstore-fs";
import { FsDatastore } from "datastore-fs";
import { createHeliaLight } from "helia";
import { fixedSize } from "ipfs-unixfs-importer/chunker";
import { CID } from "multiformats/cid";

const PORT = Number(process.env.PORT ?? 5001);
const P2P_PORT = Number(process.env.P2P_PORT ?? PORT + 1000);
const DATA_DIR = process.env.DATA_DIR ?? `.data/storage-${PORT}`;
// HTTP URLs of the other storage nodes; uploads are replicated to all of them.
const PEERS = (process.env.PEERS ?? "").split(",").filter(Boolean);
const MAX_UPLOAD = process.env.MAX_UPLOAD ?? "200mb";

// Local-only libp2p: TCP + bitswap between our own nodes, no public bootstrap or DHT.
const helia = withBitswap(
  withLibp2pLight(
    createHeliaLight({
      blockstore: new FsBlockstore(`${DATA_DIR}/blocks`),
      datastore: new FsDatastore(`${DATA_DIR}/data`),
    }),
    {
      addresses: { listen: [`/ip4/127.0.0.1/tcp/${P2P_PORT}`] },
      transports: [tcp()],
      connectionEncrypters: [noise()],
      streamMuxers: [yamux()],
      services: { identify: identify() },
    },
  ),
);
await helia.start();
const fs = unixfs(helia);
const multiaddrs = () => helia.libp2p.getMultiaddrs().map((m) => m.toString());

async function pin(cid: CID) {
  if (await helia.pins.isPinned(cid)) return;
  for await (const _ of helia.pins.add(cid, { signal: AbortSignal.timeout(60_000) }));
}

async function replicate(cid: CID) {
  return Promise.all(
    PEERS.map(async (peer) => {
      try {
        const res = await fetch(`${peer}/pin`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cid: cid.toString(), from: multiaddrs() }),
        });
        return { node: peer, ok: res.ok };
      } catch {
        return { node: peer, ok: false };
      }
    }),
  );
}

const app = express();
app.use(cors());

app.post("/add", express.raw({ type: () => true, limit: MAX_UPLOAD }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(400).json({ error: "Empty upload" });
    return;
  }
  const cid = await fs.addBytes(new Uint8Array(req.body), { chunker: fixedSize({ chunkSize: 256 * 1024 }) });
  await pin(cid);
  const peers = await replicate(cid);
  const replicas = 1 + peers.filter((p) => p.ok).length;
  res.json({ cid: cid.toString(), replicas, peers });
});

// Called by a peer after an upload: fetch the blocks from it over bitswap and pin them.
app.post("/pin", express.json(), async (req, res) => {
  const cid = CID.parse(String(req.body?.cid));
  for (const addr of (req.body?.from ?? []) as string[]) {
    await helia.libp2p.dial(multiaddr(addr)).catch(() => {});
  }
  await pin(cid);
  res.json({ ok: true });
});

app.get("/pinned/:cid", async (req, res) => {
  res.json({ pinned: await helia.pins.isPinned(CID.parse(req.params.cid)) });
});

app.get("/ipfs/:cid", async (req, res) => {
  const cid = CID.parse(req.params.cid);
  res.setHeader("content-type", "application/octet-stream");
  for await (const chunk of fs.cat(cid, { signal: AbortSignal.timeout(60_000) })) {
    res.write(chunk);
  }
  res.end();
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, peerId: helia.libp2p.peerId.toString(), multiaddrs: multiaddrs() });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  if (!res.headersSent) res.status(500).json({ error: err.message });
  else res.end();
});

app.listen(PORT, "127.0.0.1", () => console.log(`Storage node on http://127.0.0.1:${PORT} (p2p ${multiaddrs()[0]})`));
