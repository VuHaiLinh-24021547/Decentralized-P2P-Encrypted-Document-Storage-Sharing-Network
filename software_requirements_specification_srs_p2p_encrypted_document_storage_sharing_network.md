# Software Requirements Specification (SRS)
## Project: Decentralized P2P Encrypted Document Storage & Sharing Network (dVault)

**Version:** 1.1  
**Date:** December 7, 2026  
**Status:** Implemented  

---

## Table of Contents
1. [Introduction](#1-introduction)
2. [System Architecture](#2-system-architecture)
3. [Technology Stack](#3-technology-stack)
4. [Use Case Specifications & Diagrams](#4-use-case-specifications--diagrams)
5. [Non-Functional Requirements](#5-non-functional-requirements)
6. [References & Resources](#6-references--resources)

---

## 1. Introduction

### 1.1 Purpose
The purpose of this document is to define the functional and non-functional requirements for **dVault**, a Peer-to-Peer (P2P) Encrypted Document Storage and Sharing Network powered by Blockchain technology. It serves as a comprehensive guide for developers, system architects, security auditors, and stakeholders.

### 1.2 Scope
**dVault** eliminates reliance on centralized cloud storage providers by distributing encrypted file chunks across a decentralized P2P network (IPFS/Filecoin). Ownership, access control lists (ACLs), file metadata, and audit trails are immutably managed via Smart Contracts on an Ethereum-compatible blockchain. End-to-end encryption (E2EE) and Proxy Re-Encryption (PRE) ensure zero-knowledge privacy.

### 1.3 Definitions & Acronyms
* **P2P:** Peer-to-Peer
* **IPFS:** InterPlanetary File System
* **CID:** Content Identifier (Cryptographic hash of a file on IPFS)
* **E2EE:** End-to-End Encryption
* **PRE:** Proxy Re-Encryption
* **DID:** Decentralized Identifier
* **Smart Contract:** Self-executing code deployed on a blockchain.

---

## 2. System Architecture

The system follows a **Hybrid Decentralized Architecture**, separating heavy data storage (Off-Chain) from trust, identity, and access control logic (On-Chain).

### 2.1 Architectural Diagram

```mermaid
graph TD
    subgraph Client_Layer ["1. Client Layer (Web3 DApp - React + Vite)"]
        UI[User Interface]
        Crypto[Local Crypto Engine: Chunked AES-256-GCM & Umbral PRE]
        Wallet[Web3 Wallet: Injected / Local Hardhat Accounts]
    end

    subgraph Blockchain_Layer ["2. Blockchain & Trust Layer (Hardhat Local / Polygon Amoy)"]
        SC_Auth[IdentityRegistry Contract]
        SC_ACL[DocumentRegistry & ACL Contract]
        SC_Audit[AuditLog Contract]
    end

    subgraph Storage_Layer ["3. Decentralized P2P Storage & PRE Layer"]
        IPFS[Helia / Libp2p Pinning Nodes x3 or Pinata IPFS]
        PRE_Nodes[Umbral PRE Nodes x3 - 2-of-3 Threshold]
    end

    UI --> Crypto
    UI --> Wallet
    Crypto -->|Encrypted 256 KB Chunks| IPFS
    Wallet -->|Register Keys / SIWE| SC_Auth
    Wallet -->|Register / Share / Revoke / Rotate| SC_ACL
    SC_ACL --> SC_Audit
    Crypto <-->|Key & Capsule Fragments| PRE_Nodes
    PRE_Nodes -.->|Verify hasAccess & Keys| SC_ACL
    PRE_Nodes -.->|Verify Registered Keys| SC_Auth
```

### 2.2 Architectural Layers
1. **Client Layer (`apps/web`, `packages/crypto`):** Responsible for EIP-4361 SIWE authentication, HKDF-SHA256 Umbral key derivation from wallet signatures, 256 KB chunked AES-256-GCM file encryption, metadata encryption, and wallet signing. No plaintext data or filenames ever leave the client device.
2. **Blockchain Layer (`packages/contracts`):** Acts as the decentralized control plane. `IdentityRegistry` maps wallet addresses to 33-byte compressed Umbral encryption and signing public keys. `DocumentRegistry` stores CIDs, encrypted metadata, Umbral capsules/encrypted DEKs, plaintext SHA-256 hashes (enforcing first-uploader uniqueness), and per-document ACLs with expiration. `AuditLog` records an append-only event trail restricted via OpenZeppelin `AccessControl`.
3. **Storage & Proxy Layer (`services/storage-node`, `services/pre-node`):** 
   * **IPFS Storage:** Either 3 local Helia + libp2p/Bitswap pinning nodes (ports `5001–5003`, replicating encrypted blocks across peers) or Pinata IPFS pinning & gateway (`VITE_PINATA_JWT`, uploaded under placeholder name `encrypted.bin`).
   * **Umbral Proxy Re-Encryption (PRE) Nodes:** 3 self-hosted Node.js PRE services (ports `7001–7003`, 2-of-3 threshold) that verify fragment signatures against on-chain keys and enforce `DocumentRegistry.hasAccess` before returning re-encrypted capsule fragments.

---

## 3. Technology Stack

| Layer | Technology / Protocol | Justification |
| :--- | :--- | :--- |
| **Frontend / Client** | React 19, TypeScript, Tailwind CSS v4, Vite 8 | Fast browser DApp with strong typing for cryptographic and contract operations. |
| **Web3 Integration** | Viem, Wagmi (Injected connector + local Hardhat demo accounts) | Lightweight wallet connection, EIP-4361 SIWE verification, and typed smart contract calls. |
| **Blockchain Network** | Hardhat Local EVM (`localhost`, 31337) & Polygon Amoy (`amoy`, 80002) | Zero-setup local development and low-cost EVM testnet deployment. |
| **Smart Contracts** | Solidity `0.8.28`, Hardhat 3, OpenZeppelin `AccessControl` | Audited role-based access control, custom errors, and fast node:test + viem verification. |
| **P2P Storage** | Helia + libp2p + Bitswap (3 local pinning nodes) / Pinata IPFS | Content-addressed storage with local 3x replication or hosted Pinata pinning and gateway retrieval. |
| **Cryptography** | Web Crypto API (AES-256-GCM, HKDF-SHA256, SHA-256), `@nucypher/umbral-pre` (WASM) | Client-side E2EE and 2-of-3 threshold proxy re-encryption without exposing owner private keys. |
| **Metadata Indexing** | Viem `getContractEvents` (on-chain event logs) | Direct chronological querying of `DocumentRegistered`, `AccessGranted`, and `AuditEntry` logs without extra indexing infrastructure (The Graph subgraph left as future work). |

---

## 4. Use Case Specifications & Diagrams

### 4.1 Global Use Case Diagram

```mermaid
flowchart LR
    Owner((Document Owner))
    Recipient((Document Recipient))
    Node((P2P Storage Node))

    subgraph dVault_System ["dVault P2P Blockchain System"]
        UC1([UC-1: Authenticate via Web3 Wallet])
        UC2([UC-2: Encrypt & Upload Document])
        UC3([UC-3: Share Document via PRE])
        UC4([UC-4: Revoke Document Access])
        UC5([UC-5: Download & Decrypt Document])
        UC6([UC-6: Audit Access History])
        UC7([UC-7: Pin & Replicate Encrypted Shards])
    end

    Owner --> UC1
    Owner --> UC2
    Owner --> UC3
    Owner --> UC4
    Owner --> UC6

    Recipient --> UC1
    Recipient --> UC5
    Recipient --> UC6

    Node --> UC7
    UC2 -.->|includes| UC7
```

---

### 4.2 Detailed Use Case Specifications

#### **UC-01: Authenticate via Web3 Wallet (DID)**
* **Actors:** Document Owner, Document Recipient
* **Description:** Users authenticate using their Ethereum wallet (Sign-In with Ethereum — EIP-4361), derive their Umbral encryption and signing keys deterministically, and register their public keys on-chain.
* **Preconditions:** User has an injected Web3 wallet (e.g., MetaMask) or selects a local Hardhat demo account on `localhost`.
* **Main Flow:**
  1. User clicks "Connect Browser Wallet" (or a local demo account).
  2. System generates a unique cryptographic nonce and EIP-4361 SIWE message (`viem/siwe`).
  3. User signs the SIWE message; system verifies the signature locally.
  4. User signs a fixed key-derivation message; client runs HKDF-SHA256 to derive Umbral encryption and signing key pairs (held only in memory).
  5. If the account's public keys are not yet in `IdentityRegistry`, client submits `registerKeys(encryptionKey, signingKey)`.
* **Postconditions:** User is authenticated with their DID (`did:pkh:eip155:<chainId>:<address>`) and can receive shared documents by wallet address.

---

#### **UC-02: Encrypt & Upload Document (with Duplicate Detection)**
* **Actors:** Document Owner
* **Description:** Owner checks for prior registration, encrypts a document and its metadata locally, uploads encrypted chunks to IPFS (local Helia nodes or Pinata), and registers the record on-chain.
* **Preconditions:** User is authenticated (UC-01) and holds native tokens for gas fees.
* **Main Flow:**
  1. Owner selects or drops a local file ($F$).
  2. Client computes `File_Hash = SHA-256(F)` and queries `DocumentRegistry.findByHash(File_Hash)`. If already registered, upload is blocked and the original owner and document ID are reported.
  3. Client generates a random 256-bit $DEK$, splits $F$ into 256 KB chunks, and encrypts each chunk with AES-256-GCM using a unique nonce (`prefix ‖ chunkIndex`) and a last-chunk AAD flag against truncation.
  4. Client encrypts file metadata `{name, type, size}` with the same $DEK$ (`encMeta`).
  5. Client uploads the encrypted blob to IPFS — either pinned across all 3 local Helia nodes or pinned to Pinata under placeholder name `encrypted.bin` — receiving $CID$.
  6. Client wraps $DEK$ using Umbral `encrypt(PK_owner, DEK)` to obtain `{capsule, encDek}`.
  7. Owner submits `registerDocument(CID, encMeta, capsule, encDek, File_Hash)` to `DocumentRegistry`. The contract reverts with `DuplicateFile` if `File_Hash` already exists; otherwise it emits `DocumentRegistered` and writes `AuditLog.Action.Registered`.
* **Postconditions:** Encrypted file is pinned on IPFS; ownership and content-hash uniqueness are immutably recorded on-chain.

---

#### **UC-03: Share Document via Proxy Re-Encryption (PRE)**
* **Actors:** Document Owner
* **Description:** Owner grants read access (optionally with expiration and batch recipients) without exposing the plaintext file or their private key.
* **Preconditions:** Document is uploaded (UC-02); Recipient has signed in at least once so their public key exists in `IdentityRegistry`.
* **Main Flow:**
  1. Owner opens the document's **Permissions** tab, enters one or more Recipient addresses, and selects an expiration (`Never`, `1h`, `24h`, `7d`).
  2. Client fetches each Recipient's Umbral public key ($PK_{recipient}$) from `IdentityRegistry`.
  3. Client generates $N=3$ signed Umbral key fragments with threshold $M=2$ (`makeKFrags`) and posts one fragment to each PRE node (`POST /kfrags`). Each PRE node verifies the fragment signature against the owner's registered signing key before storing it.
  4. Owner executes `grantAccessBatch(docId, recipients[], expiresAt[])` on `DocumentRegistry`.
  5. `DocumentRegistry` updates the ACL, emits `AccessGranted`, and records `AuditLog.Action.Granted`.
* **Postconditions:** Recipients are authorized on-chain to request re-encryption and decrypt the document until `expiresAt`.

---

#### **UC-04: Revoke Document Access & Rotate Key**
* **Actors:** Document Owner
* **Description:** Owner revokes previously granted access from a Recipient and may optionally rotate the document's symmetric key for forward secrecy.
* **Preconditions:** Recipient currently has active access (UC-03).
* **Main Flow:**
  1. Owner opens **Permissions** and clicks "Revoke" next to the Recipient's address.
  2. Owner submits `revokeAccess(docId, RecipientAddress)` to `DocumentRegistry`.
  3. `DocumentRegistry` deletes the Recipient's expiry entry, emits `AccessRevoked`, and records `AuditLog.Action.Revoked`.
  4. PRE nodes check `hasAccess(docId, recipient)` on-chain and immediately return `403` for future `/reencrypt` requests from that Recipient.
  5. *(Optional — Forward Secrecy):* Owner clicks **Rotate Key**, which re-encrypts the file under a fresh $DEK$, uploads a new ciphertext to IPFS, and calls `rotateKey(docId, newCid, newEncMeta, newCapsule, newEncDek)`.
* **Postconditions:** Revoked Recipient can no longer obtain capsule fragments from PRE nodes.

---

#### **UC-05: Download & Decrypt Document**
* **Actors:** Document Recipient (or Owner)
* **Description:** Authorized user retrieves encrypted bytes from IPFS, recovers the $DEK$, decrypts locally, and verifies integrity against the on-chain hash.
* **Preconditions:** User is authenticated (UC-01) and authorized (`hasAccess(docId, user) == true`).
* **Main Flow:**
  1. User selects a document from **My Vault** or **Shared with me** and clicks **Download & Decrypt**.
  2. Client verifies `hasAccess(docId, user)` on `DocumentRegistry`.
  3. If Owner, client unwraps $DEK$ directly via `decryptOriginal`. If Recipient, client requests capsule fragments from the 3 PRE nodes (`POST /reencrypt`); each node checks `hasAccess` on-chain before re-encrypting. Once $\ge 2$ valid fragments arrive, client recovers $DEK$ via `decryptReencrypted`.
  4. Client fetches the encrypted blob from the Helia storage nodes or Pinata gateway using $CID$.
  5. Client decrypts the 256 KB AES-256-GCM chunks, verifies `SHA-256(plaintext) == File_Hash`, and decrypts `encMeta` to restore the original filename and MIME type.
  6. *(Optional)* If "Record download in on-chain audit log" is checked, client calls `logAccess(docId)` to emit `AuditLog.Action.Accessed`.
* **Postconditions:** Verified plaintext file is saved locally under its original filename.

---

#### **UC-06: Audit Access History**
* **Actors:** Document Owner, Authorized Recipient
* **Description:** Inspect immutable on-chain logs of all uploads, grants, revocations, key rotations, and logged downloads for a document.
* **Main Flow:**
  1. User opens the **Audit Trail** tab for a document.
  2. Client queries `AuditLog` `AuditEntry` events via Viem `getContractEvents` filtered by `docId`.
  3. System displays chronological history (`Uploaded`, `Access granted`, `Access revoked`, `Key rotated`, `Downloaded`) with actor/subject addresses, timestamps, and transaction hashes (with block explorer links on Polygon Amoy).

---

#### **UC-07: Pin & Replicate Encrypted Shards**
* **Actors:** P2P Storage Node (Helia) / Pinata Pinning Service
* **Description:** Persist encrypted file blocks across storage peers and report pinning status.
* **Main Flow:**
  1. **Local Helia mode:** Receiving node chunks uploaded bytes into 256 KB UnixFS blocks, pins the CID locally, and instructs peer nodes (`POST /pin`) to dial over libp2p/Bitswap and pin the same CID. Upload succeeds only when $\ge 3$ replicas confirm. Client queries `GET /pinned/:cid` to display replica count.
  2. **Pinata mode:** Client pins the encrypted blob via `pinFileToIPFS` under placeholder name `encrypted.bin` and verifies pin status via `pinList`.
* **Postconditions:** Encrypted blocks remain pinned and retrievable by CID.

---

## 5. Non-Functional Requirements

### 5.1 Security & Privacy
* **Zero-Knowledge Architecture:** Neither storage nodes (Helia / Pinata) nor blockchain validators can view file contents or filenames (metadata is AES-256-GCM encrypted; Pinata uploads use placeholder name `encrypted.bin`).
* **Duplicate / First-Uploader Protection:** `DocumentRegistry` enforces uniqueness of plaintext `SHA-256` (`fileHash`), blocking exact duplicate uploads and recording the original owner. *(Trade-off: catches exact copies even when renamed, not modified copies; someone already holding a file can query `findByHash` to confirm registration.)*
* **Cryptographic Standards:** 256 KB chunked AES-256-GCM (with last-chunk AAD) for symmetric encryption; Secp256k1 (EIP-4361 / Umbral PRE) for asymmetric signatures and 2-of-3 re-encryption; HKDF-SHA256 for key derivation; SHA-256 for content integrity.
* **Sybil & DDoS Resistance:** Smart contract state mutations require gas fees, preventing spam attacks on the registry.

### 5.2 Availability & Reliability
* **Data Redundancy:** Local Helia mode pins uploaded files across 3 independent storage nodes over libp2p/Bitswap (requiring $\ge 3$ replicas); Pinata mode delegates persistence and public gateway availability to Pinata IPFS.

### 5.3 Performance & Scalability
* **Off-Chain Heavy Lifting:** Files are encrypted in 256 KB AES-GCM chunks and stored as 256 KB UnixFS blocks on IPFS, keeping file bytes off-chain. *(Current implementation buffers files in browser memory; multi-GB files would require streaming `ReadableStream` encryption.)*
* **Gas Optimization:** `DocumentRegistry` packs `owner` and `createdAt` into a single storage slot, stores `fileHash` as `bytes32`, uses custom errors, and supports batch sharing (`grantAccessBatch`).

---

## 6. References & Resources

To build and validate this project, developers should refer to the following foundational papers, protocols, and open-source repositories:

### 6.1 Foundational Research & Whitepapers
1. **IPFS:** Benet, J. (2014). *IPFS - Content Addressed, Versioned, P2P File System*. [arXiv:1407.3561](https://arxiv.org/abs/1407.3561)
2. **Proxy Re-Encryption (Umbral):** Nuñez, D. (2018). *Umbral: A Threshold Proxy Re-Encryption Scheme*. [NuCypher / Threshold Network Whitepaper](https://github.com/nucypher/umbral-doc/blob/master/umbral-doc.pdf)
3. **Filecoin:** Protocol Labs (2017). *Filecoin: A Decentralized Storage Network*. [Filecoin Whitepaper](https://filecoin.io/filecoin.pdf)
4. **Decentralized Identifiers (DIDs):** W3C Recommendation. *Decentralized Identifiers (DIDs) v1.0*. [W3C DID Spec](https://www.w3.org/TR/did-core/)

### 6.2 Standards & EIPs (Ethereum Improvement Proposals)
* **EIP-4361:** *Sign-In with Ethereum (SIWE)* – Standard for off-chain authentication using Ethereum accounts.
* **EIP-712:** *Typed structured data hashing and signing* – Used for secure, human-readable signature prompts in wallets.
* **EIP-5630:** *Encryption / Decryption API* – Standardizing wallet-based encryption capabilities.

### 6.3 Open-Source Libraries & Developer Documentation
* **Helia (JS IPFS):** Next-generation modular IPFS implementation for browsers and Node.js – [https://helia.io/](https://helia.io/)
* **Threshold Network (TACo - Threshold Access Control):** Decentralized PRE SDK for Web3 applications – [https://docs.threshold.network/](https://docs.threshold.network/)
* **OpenZeppelin Contracts:** Audited Smart Contract libraries for Access Control (`AccessControl.sol`) – [https://docs.openzeppelin.com/](https://docs.openzeppelin.com/)
* **Libp2p Documentation:** Modular network stack for P2P applications – [https://docs.libp2p.io/](https://docs.libp2p.io/)