import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { keccak256, toHex, zeroAddress } from "viem";

const { viem, networkHelpers } = await network.create();
const [owner, alice, bob] = await viem.getWalletClients();

async function deploy() {
  const audit = await viem.deployContract("AuditLog", [owner.account.address]);
  const registry = await viem.deployContract("DocumentRegistry", [audit.address]);
  await audit.write.grantRole([await audit.read.WRITER_ROLE(), registry.address]);
  const identity = await viem.deployContract("IdentityRegistry");
  return { audit, registry, identity };
}

const fileHash = keccak256(toHex("file"));
const docArgs = ["bafyCid", "0x01", "0x02", "0x03", fileHash] as const;

async function deployWithDoc() {
  const c = await deploy();
  await c.registry.write.registerDocument([...docArgs]);
  return c;
}

describe("IdentityRegistry", () => {
  it("stores 33-byte keys and rejects other lengths", async () => {
    const { identity } = await networkHelpers.loadFixture(deploy);
    const key = toHex(new Uint8Array(33).fill(2));
    await identity.write.registerKeys([key, key]);
    assert.deepEqual(await identity.read.keysOf([owner.account.address]), [key, key]);
    await viem.assertions.revertWithCustomError(identity.write.registerKeys(["0x02", key]), identity, "InvalidKeyLength");
  });
});

describe("DocumentRegistry", () => {
  it("registers a document and records it in the audit log", async () => {
    const { registry, audit } = await networkHelpers.loadFixture(deploy);
    await viem.assertions.emitWithArgs(registry.write.registerDocument([...docArgs]), registry, "DocumentRegistered", [
      0n,
      owner.account.address,
      "bafyCid",
      fileHash,
    ]);
    const doc = await registry.read.getDocument([0n]);
    assert.equal(doc.owner.toLowerCase(), owner.account.address);
    assert.equal(doc.cid, "bafyCid");
    const logs = await audit.getEvents.AuditEntry({}, { fromBlock: 0n });
    assert.equal(logs.length, 1);
    assert.equal(await registry.read.hasAccess([0n, owner.account.address]), true);
  });

  it("grants, expires and revokes access", async () => {
    const { registry } = await networkHelpers.loadFixture(deployWithDoc);
    const now = BigInt(await networkHelpers.time.latest());
    await registry.write.grantAccess([0n, alice.account.address, now + 100n]);
    await registry.write.grantAccess([0n, bob.account.address, 0n]);
    assert.equal(await registry.read.hasAccess([0n, alice.account.address]), true);

    await networkHelpers.time.increase(200);
    assert.equal(await registry.read.hasAccess([0n, alice.account.address]), false, "expired");
    assert.equal(await registry.read.hasAccess([0n, bob.account.address]), true, "no expiry");

    await registry.write.revokeAccess([0n, bob.account.address]);
    assert.equal(await registry.read.hasAccess([0n, bob.account.address]), false);
  });

  it("supports batch grants", async () => {
    const { registry } = await networkHelpers.loadFixture(deployWithDoc);
    await registry.write.grantAccessBatch([0n, [alice.account.address, bob.account.address], [0n, 0n]]);
    assert.equal(await registry.read.hasAccess([0n, alice.account.address]), true);
    assert.equal(await registry.read.hasAccess([0n, bob.account.address]), true);
    await viem.assertions.revertWithCustomError(
      registry.write.grantAccessBatch([0n, [alice.account.address], []]),
      registry,
      "LengthMismatch",
    );
  });

  it("only lets the owner manage access", async () => {
    const { registry } = await networkHelpers.loadFixture(deployWithDoc);
    const asAlice = { account: alice.account };
    await viem.assertions.revertWithCustomError(
      registry.write.grantAccess([0n, bob.account.address, 0n], asAlice),
      registry,
      "NotOwner",
    );
    await viem.assertions.revertWithCustomError(
      registry.write.revokeAccess([0n, bob.account.address], asAlice),
      registry,
      "NotOwner",
    );
    await viem.assertions.revertWithCustomError(
      registry.write.rotateKey([0n, "x", "0x", "0x", "0x"], asAlice),
      registry,
      "NotOwner",
    );
    await viem.assertions.revertWithCustomError(
      registry.write.grantAccess([0n, zeroAddress, 0n]),
      registry,
      "InvalidGrantee",
    );
    await viem.assertions.revertWithCustomError(
      registry.write.grantAccess([5n, bob.account.address, 0n]),
      registry,
      "UnknownDocument",
    );
  });

  it("rotates the key and logs reader access", async () => {
    const { registry, audit } = await networkHelpers.loadFixture(deployWithDoc);
    await registry.write.rotateKey([0n, "bafyNew", "0x04", "0x05", "0x06"]);
    assert.equal((await registry.read.getDocument([0n])).cid, "bafyNew");

    await viem.assertions.revertWithCustomError(
      registry.write.logAccess([0n], { account: alice.account }),
      registry,
      "NoAccess",
    );
    await registry.write.grantAccess([0n, alice.account.address, 0n]);
    await registry.write.logAccess([0n], { account: alice.account });
    const actions = (await audit.getEvents.AuditEntry({}, { fromBlock: 0n })).map((l) => l.args.action);
    assert.deepEqual(actions, [0, 3, 1, 4]);
  });

  it("rejects duplicate file hashes and reports the original owner", async () => {
    const { registry } = await networkHelpers.loadFixture(deployWithDoc);
    const [exists, docId, firstOwner] = await registry.read.findByHash([fileHash]);
    assert.equal(exists, true);
    assert.equal(docId, 0n);
    assert.equal(firstOwner.toLowerCase(), owner.account.address);

    const [missing] = await registry.read.findByHash([keccak256(toHex("other"))]);
    assert.equal(missing, false);

    await viem.assertions.revertWithCustomError(
      registry.write.registerDocument([...docArgs], { account: alice.account }),
      registry,
      "DuplicateFile",
    );
  });

  it("rejects direct writes to the audit log", async () => {
    const { audit } = await networkHelpers.loadFixture(deploy);
    await viem.assertions.revertWithCustomError(
      audit.write.record([0n, 0, alice.account.address, zeroAddress], { account: alice.account }),
      audit,
      "AccessControlUnauthorizedAccount",
    );
  });
});
