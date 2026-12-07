import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  createPublicClient,
  createWalletClient,
  http,
  hexToBytes,
  toHex,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { hardhat } from "viem/chains";
import { deriveKeys, generateDek, makeKFrags, unwrapDekAsRecipient, wrapDek } from "@dvault/crypto";

const contractsDir = new URL("../../../packages/contracts/", import.meta.url).pathname;
const RPC = "http://127.0.0.1:8547";
const NODES = [7101, 7102, 7103].map((p) => `http://127.0.0.1:${p}`);
const procs: ChildProcess[] = [];

const chain = { ...hardhat, rpcUrls: { default: { http: [RPC] } } };
const publicClient = createPublicClient({ chain, transport: http() });
const wallet = (i: number) =>
  createWalletClient({
    chain,
    transport: http(),
    account: mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: i }),
  });
const [owner, alice, bob] = [wallet(0), wallet(1), wallet(2)];

async function waitFor(url: string, body?: object) {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(url, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function artifact(name: string) {
  return JSON.parse(await readFile(join(contractsDir, `artifacts/contracts/${name}.sol/${name}.json`), "utf8")) as {
    abi: Abi;
    bytecode: Hex;
  };
}

async function deploy(name: string, args: unknown[] = []) {
  const { abi, bytecode } = await artifact(name);
  const hash = await owner.deployContract({ abi, bytecode, args });
  const { contractAddress } = await publicClient.waitForTransactionReceipt({ hash });
  return { address: contractAddress as Address, abi };
}

async function send(client: ReturnType<typeof wallet>, c: { address: Address; abi: Abi }, functionName: string, args: unknown[]) {
  const hash = await client.writeContract({ address: c.address, abi: c.abi, functionName, args });
  await publicClient.waitForTransactionReceipt({ hash });
}

const post = (url: string, body: object) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

let registry: { address: Address; abi: Abi };
let identity: { address: Address; abi: Abi };

before(async () => {
  procs.push(spawn("npx", ["hardhat", "node", "--port", "8547"], { cwd: contractsDir, stdio: "ignore", detached: true }));
  await waitFor(RPC, { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] });

  const audit = await deploy("AuditLog", [owner.account.address]);
  registry = await deploy("DocumentRegistry", [audit.address]);
  identity = await deploy("IdentityRegistry");
  const writerRole = (await publicClient.readContract({ ...audit, functionName: "WRITER_ROLE" })) as Hex;
  await send(owner, audit, "grantRole", [writerRole, registry.address]);

  const dir = await mkdtemp(join(tmpdir(), "dvault-pre-"));
  const deployment = join(dir, "deployment.json");
  await writeFile(deployment, JSON.stringify({ contracts: { DocumentRegistry: registry, IdentityRegistry: identity } }));
  for (const url of NODES) {
    const port = new URL(url).port;
    procs.push(
      spawn("npx", ["tsx", "src/index.ts"], {
        cwd: new URL("..", import.meta.url).pathname,
        env: { ...process.env, PORT: port, RPC_URL: RPC, DEPLOYMENT: deployment, DATA_DIR: join(dir, port) },
        stdio: "ignore",
        detached: true,
      }),
    );
  }
  await Promise.all(NODES.map((u) => waitFor(`${u}/health`)));
});

after(() => {
  for (const p of procs) {
    if (p.pid) {
      try {
        process.kill(-p.pid, "SIGKILL");
      } catch {}
    }
  }
});

test("PRE nodes enforce the on-chain ACL", async () => {
  const random = () => crypto.getRandomValues(new Uint8Array(65));
  const [ownerKeys, aliceKeys, bobKeys] = await Promise.all([deriveKeys(random()), deriveKeys(random()), deriveKeys(random())]);
  for (const [client, keys] of [[owner, ownerKeys], [alice, aliceKeys], [bob, bobKeys]] as const) {
    await send(client, identity, "registerKeys", [toHex(keys.encPk), toHex(keys.sigPk)]);
  }

  const dek = generateDek();
  const { capsule, encDek } = wrapDek(ownerKeys.encPk, dek);
  await send(owner, registry, "registerDocument", ["bafyTest", "0x00", toHex(capsule), toHex(encDek), toHex(new Uint8Array(32))]);
  const docId = "0";
  const recipient = alice.account.address;

  const forged = makeKFrags(bobKeys, aliceKeys.encPk, 2, 3)[0];
  assert.equal((await post(`${NODES[0]}/kfrags`, { docId, recipient, kfrag: toHex(forged) })).status, 400);

  const kfrags = makeKFrags(ownerKeys, aliceKeys.encPk, 2, 3);
  for (const [i, url] of NODES.entries()) {
    const res = await post(`${url}/kfrags`, { docId, recipient, kfrag: toHex(kfrags[i]) });
    assert.equal(res.status, 200, await res.text());
  }

  assert.equal((await post(`${NODES[0]}/reencrypt`, { docId, recipient })).status, 403, "before grant");

  await send(owner, registry, "grantAccess", [0n, recipient, 0n]);
  const cfrags = await Promise.all(
    NODES.slice(1).map(async (url) => {
      const res = await post(`${url}/reencrypt`, { docId, recipient });
      assert.equal(res.status, 200);
      return hexToBytes(((await res.json()) as { cfrag: Hex }).cfrag);
    }),
  );
  assert.deepEqual(unwrapDekAsRecipient(aliceKeys, ownerKeys.encPk, ownerKeys.sigPk, capsule, cfrags, encDek), dek);

  assert.equal((await post(`${NODES[0]}/reencrypt`, { docId, recipient: bob.account.address })).status, 403, "never granted");

  await send(owner, registry, "revokeAccess", [0n, recipient]);
  assert.equal((await post(`${NODES[0]}/reencrypt`, { docId, recipient })).status, 403, "after revoke");

  const block = await publicClient.getBlock();
  await send(owner, registry, "grantAccess", [0n, recipient, block.timestamp + 60n]);
  assert.equal((await post(`${NODES[0]}/reencrypt`, { docId, recipient })).status, 200, "before expiry");
  await publicClient.request({ method: "evm_increaseTime" as never, params: [120] as never });
  await publicClient.request({ method: "evm_mine" as never, params: [] as never });
  assert.equal((await post(`${NODES[0]}/reencrypt`, { docId, recipient })).status, 403, "after expiry");
});
