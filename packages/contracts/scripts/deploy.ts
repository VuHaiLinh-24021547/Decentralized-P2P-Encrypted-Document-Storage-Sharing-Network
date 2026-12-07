import { mkdir, writeFile } from "node:fs/promises";
import { network } from "hardhat";

const { viem, networkName } = await network.getOrCreate();
const [deployer] = await viem.getWalletClients();
const publicClient = await viem.getPublicClient();
const deployBlock = Number(await publicClient.getBlockNumber());

const audit = await viem.deployContract("AuditLog", [deployer.account.address]);
const registry = await viem.deployContract("DocumentRegistry", [audit.address]);
const identity = await viem.deployContract("IdentityRegistry");
const tx = await audit.write.grantRole([await audit.read.WRITER_ROLE(), registry.address]);
await publicClient.waitForTransactionReceipt({ hash: tx });

const out = {
  chainId: await publicClient.getChainId(),
  deployBlock,
  contracts: {
    AuditLog: { address: audit.address, abi: audit.abi },
    DocumentRegistry: { address: registry.address, abi: registry.abi },
    IdentityRegistry: { address: identity.address, abi: identity.abi },
  },
};

const dir = new URL("../deployments/", import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(new URL(`${networkName}.json`, dir), JSON.stringify(out, null, 2));
console.log(`Deployed to ${networkName}:`, Object.fromEntries(Object.entries(out.contracts).map(([k, v]) => [k, v.address])));
