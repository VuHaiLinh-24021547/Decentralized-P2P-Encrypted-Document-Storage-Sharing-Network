import { KEY_DERIVATION_MESSAGE, deriveKeys } from "@dvault/crypto";
import {
  bytesToHex,
  createPublicClient,
  createWalletClient,
  getAddress,
  hexToBytes,
  http,
  type Address,
  type PublicClient,
  type WalletClient,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";
import { createConfig } from "wagmi";
import { injected } from "wagmi/connectors";
import { chain } from "./config";
import { getRegisteredKeys, registerKeys, type Ctx, type Progress } from "./vault";

const RPC_URL = import.meta.env.VITE_RPC_URL ?? "http://127.0.0.1:8545";

export const wagmiConfig = createConfig({
  chains: [chain],
  connectors: [injected()],
  transports: { [chain.id]: http(chain.id === 31337 ? RPC_URL : undefined) } as Record<number, ReturnType<typeof http>>,
});

// Default Hardhat mnemonic accounts, exposed only on the local dev chain for zero-setup demos.
const DEV_MNEMONIC = "test test test test test test test test test test test junk";

export const LOCAL_ACCOUNTS =
  chain.id === 31337
    ? ["Owner", "Alice", "Bob"].map((label, index) => {
        const account = mnemonicToAccount(DEV_MNEMONIC, { addressIndex: index });
        return { label, index, account };
      })
    : [];

export function createLocalClients(index: number) {
  const entry = LOCAL_ACCOUNTS[index];
  if (!entry) throw new Error(`Unknown local account #${index}`);
  const transport = http(RPC_URL);
  const pub = createPublicClient({ chain, transport });
  const wallet = createWalletClient({ chain, transport, account: entry.account });
  return { pub, wallet, account: getAddress(entry.account.address), label: entry.label };
}

export interface Session {
  ctx: Ctx;
  did: string;
  label?: string;
}

export async function signIn(
  pub: PublicClient,
  wallet: WalletClient,
  rawAddress: Address,
  onProgress: Progress,
  label?: string,
): Promise<Session> {
  const account = getAddress(rawAddress);
  const nonce = generateSiweNonce();
  const domain = window.location.host || "localhost";
  const message = createSiweMessage({
    address: account,
    chainId: chain.id,
    domain,
    nonce,
    statement: "Sign in to dVault",
    uri: window.location.origin,
    version: "1",
  });

  onProgress("Sign in with Ethereum (EIP-4361)");
  const siweSig = await wallet.signMessage({ account: wallet.account ?? account, message });
  const valid = await pub.verifySiweMessage({ message, signature: siweSig, address: account, domain, nonce });
  if (!valid) throw new Error("SIWE signature verification failed");

  onProgress("Deriving encryption keys");
  const keySig = await wallet.signMessage({ account: wallet.account ?? account, message: KEY_DERIVATION_MESSAGE });
  const keys = await deriveKeys(hexToBytes(keySig));

  const ctx: Ctx = { pub, wallet, account, keys };
  const existing = await getRegisteredKeys(ctx, account);
  if (!existing || bytesToHex(existing.encPk) !== bytesToHex(keys.encPk) || bytesToHex(existing.sigPk) !== bytesToHex(keys.sigPk)) {
    onProgress("Registering public encryption key on-chain");
    await registerKeys(ctx);
  }

  return { ctx, did: `did:pkh:eip155:${chain.id}:${account.toLowerCase()}`, label };
}
