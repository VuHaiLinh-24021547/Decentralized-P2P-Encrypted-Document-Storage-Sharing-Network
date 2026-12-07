import type { Abi, Address } from "viem";
import { hardhat, polygonAmoy } from "viem/chains";

type Deployment = {
  chainId: number;
  deployBlock: number;
  contracts: Record<"AuditLog" | "DocumentRegistry" | "IdentityRegistry", { address: Address; abi: Abi }>;
};

const NETWORK = import.meta.env.VITE_NETWORK ?? "localhost";
const deployments = import.meta.glob<Deployment>("../../../packages/contracts/deployments/*.json", {
  eager: true,
  import: "default",
});
const found = Object.entries(deployments).find(([path]) => path.endsWith(`/${NETWORK}.json`));
if (!found) throw new Error(`No contract deployment for "${NETWORK}". Run the deploy script first.`);

export const deployment = found[1];
export const { AuditLog: auditLog, DocumentRegistry: registry, IdentityRegistry: identity } = deployment.contracts;
export const fromBlock = BigInt(deployment.deployBlock);
export const chain = NETWORK === "amoy" ? polygonAmoy : hardhat;

const list = (value: string | undefined, fallback: string) => (value ?? fallback).split(",").filter(Boolean);
export const STORAGE_NODES = list(
  import.meta.env.VITE_STORAGE_NODES,
  "http://127.0.0.1:5001,http://127.0.0.1:5002,http://127.0.0.1:5003",
);
export const PRE_NODES = list(
  import.meta.env.VITE_PRE_NODES,
  "http://127.0.0.1:7001,http://127.0.0.1:7002,http://127.0.0.1:7003",
);
export const PRE_THRESHOLD = Number(import.meta.env.VITE_PRE_THRESHOLD ?? 2);
export const MIN_REPLICAS = Number(import.meta.env.VITE_MIN_REPLICAS ?? 3);

// shortcut: client-side JWT is fine for a local demo; proxy uploads through a backend in production.
export const PINATA_JWT = (import.meta.env.VITE_PINATA_JWT ?? "").trim();
export const PINATA_GATEWAY = (import.meta.env.VITE_PINATA_GATEWAY ?? "https://gateway.pinata.cloud").replace(/\/+$/, "");
