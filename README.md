# dVault — Decentralized P2P Encrypted Document Storage & Sharing Network

Implementation of the [SRS](software_requirements_specification_srs_p2p_encrypted_document_storage_sharing_network.md).

## Architecture

- **`packages/contracts`** — Solidity 0.8.28 smart contracts (`IdentityRegistry`, `DocumentRegistry`, `AuditLog`) with OpenZeppelin `AccessControl` and Hardhat + viem tests.
- **`packages/crypto`** — Client-side cryptography: 256 KB chunked AES-256-GCM file encryption, encrypted file metadata, HKDF key derivation from wallet signatures, and Umbral threshold proxy re-encryption (`@nucypher/umbral-pre`).
- **`services/storage-node`** — Local Helia + libp2p + Bitswap IPFS pinning nodes (3 instances, ports `5001–5003`) replicating encrypted chunks across all peers.
- **`services/pre-node`** — Umbral Proxy Re-Encryption nodes (3 instances, ports `7001–7003`, 2-of-3 threshold) that verify fragment signatures and check `DocumentRegistry.hasAccess` on-chain before re-encrypting capsules.
- **`apps/web`** — React + TypeScript + Tailwind + wagmi + viem frontend supporting browser wallets (MetaMask / injected) and zero-setup local Hardhat demo accounts.

## Quick start (local)

Requirements: Node.js 22+ (no Docker or external IPFS daemon needed).

```bash
npm install
npm run dev
```

`npm run dev` starts a local Hardhat chain (`:8545`), deploys the contracts, starts 3 Helia storage nodes (`:5001–5003`) and 3 Umbral PRE nodes (`:7001–7003`), and starts the Vite dev server at `http://localhost:5173`.

## Demo walkthrough (UC-01 to UC-07)

1. **Register Alice (UC-01):** Open `http://localhost:5173`, sign in as **Alice** (or connect a second MetaMask account). Signing the EIP-4361 SIWE message and key derivation message registers Alice's Umbral public key in `IdentityRegistry`. Sign out.
2. **Upload as Owner (UC-02, UC-07):** Sign in as **Owner** and drop any file into **My Vault**. The browser encrypts the file in 256 KB AES-GCM chunks, encrypts the filename/type, pins it across all 3 Helia nodes, and registers the CID, capsule, and plaintext SHA-256 on-chain.
3. **Share via PRE (UC-03):** Open the document → **Permissions** tab → click **Alice** (or paste her address, or multiple addresses for batch sharing), pick an expiry, and click **Share via PRE**. Key fragments are split 2-of-3 across the PRE nodes and `grantAccessBatch` updates the on-chain ACL.
4. **Download & decrypt as Alice (UC-05):** Sign out, sign in as **Alice**, open **Shared with me** → select the document → **Download & Decrypt**. At least 2 PRE nodes check `hasAccess` on-chain and return capsule fragments; Alice decrypts locally and verifies the SHA-256 hash.
5. **Revoke & rotate (UC-04):** Sign back in as **Owner**, open **Permissions**, click **Revoke** next to Alice (and optionally **Rotate Key** for forward secrecy). Alice can no longer obtain capsule fragments from PRE nodes.
6. **Audit trail (UC-06):** Open the **Audit Trail** tab to inspect the immutable chronological history (`Uploaded`, `Access granted`, `Access revoked`, `Key rotated`, `Downloaded`) with transaction hashes and timestamps.

## Tests

```bash
npm test
npm run build
```

`npm test` runs:
1. Smart contract tests (`packages/contracts`)
2. Cryptography unit tests (`packages/crypto`)
3. End-to-end PRE node + on-chain ACL integration tests (`services/pre-node`)

## Using Pinata (real IPFS instead of local storage nodes)

Create `apps/web/.env` from `apps/web/.env.example` and set your Pinata API JWT:

```env
VITE_PINATA_JWT=eyJ...
VITE_PINATA_GATEWAY=https://gateway.pinata.cloud
```

Restart the web app (`npm run dev`). Encrypted blobs will be pinned to Pinata (under the placeholder name `encrypted.bin`, so real filenames stay hidden) and fetched via the Pinata gateway.

## Deploying to Polygon Amoy

```bash
AMOY_RPC_URL="https://rpc-amoy.polygon.technology" \
AMOY_PRIVATE_KEY="0x..." \
npx hardhat run scripts/deploy.ts --network amoy
```

Then build the web app with `VITE_NETWORK=amoy`, `VITE_STORAGE_NODES=...`, and `VITE_PRE_NODES=...`.

## Known limitations

- **Self-hosted PRE nodes:** 3 local Node.js Umbral nodes substitute for a public Threshold/TACo network (honest-majority trust among the 3 nodes).
- **Revocation scope:** Revoking access blocks future re-encryption requests, but recipients who already downloaded the file retain their local copy (use **Rotate Key** for new versions / forward secrecy).
- **Duplicate detection trade-offs:** On-chain `fileHash` (`SHA-256`) catches exact copies even when renamed, but a 1-byte edit changes the hash; storing raw plaintext hashes on-chain also allows anyone who already possesses a file to check whether it is registered (`findByHash`).
- **Pinata JWT in browser env:** `VITE_PINATA_JWT` is bundled into the client for local demos; in a public deployment, Pinata uploads should be proxied through a backend so the JWT is not exposed.
- **In-memory encryption:** Browser file encryption currently buffers the full file in RAM; multi-GB files would need streaming `ReadableStream` encryption.
- **Direct event-log indexing:** Audit trails and document lists query RPC event logs directly via Viem rather than an indexed subgraph (The Graph), which can be slow over large block ranges on public networks.
- **Local demo accounts:** Hardhat mnemonic accounts (`Owner`, `Alice`, `Bob`) are exposed in the UI whenever `chain.id === 31337`.
