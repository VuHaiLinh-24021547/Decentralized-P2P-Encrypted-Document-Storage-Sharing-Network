# Software Requirements Specification (SRS)
## Project: Decentralized P2P Encrypted Document Storage & Sharing Network (dVault)

**Version:** 1.0  
**Date:** December 7, 2026  
**Status:** Draft  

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
    subgraph Client_Layer ["1. Client Layer (Web3 DApp / Desktop)"]
        UI[User Interface]
        Crypto[Local Crypto Engine: AES-256 & PRE]
        Wallet[Web3 Wallet: MetaMask / WalletConnect]
    end

    subgraph Blockchain_Layer ["2. Blockchain & Trust Layer (Polygon / Ethereum)"]
        SC_Auth[Identity & DID Contract]
        SC_ACL[Access Control & Sharing Contract]
        SC_Audit[Immutable Audit Log Contract]
    end

    subgraph Storage_Layer ["3. Decentralized P2P Storage Layer"]
        IPFS[IPFS / Libp2p Network]
        Pinning[Incentivized Pinning Nodes / Filecoin]
        PRE_Nodes[Decentralized Re-Encryption Nodes - NuCypher/Threshold]
    end

    UI --> Crypto
    UI --> Wallet
    Crypto -->|Encrypted Chunks| IPFS
    IPFS <--> Pinning
    Wallet -->|Sign Transactions| SC_Auth
    Wallet -->|Grant/Revoke Access| SC_ACL
    SC_ACL --> SC_Audit
    Crypto <-->|Re-encryption Keys| PRE_Nodes
    PRE_Nodes -.->|Verify Permissions| SC_ACL
```

### 2.2 Architectural Layers
1. **Client Layer:** Responsible for client-side key generation, file chunking, symmetric encryption (AES-256-GCM), and wallet signing. No plaintext data ever leaves the client device.
2. **Blockchain Layer:** Acts as the decentralized control plane. It stores Content Identifiers (CIDs), cryptographic hashes, ownership records, and executes access control logic without storing actual files.
3. **Storage & Proxy Layer:** 
   * **IPFS:** Stores encrypted file shards across distributed peers.
   * **Threshold Proxy Re-Encryption (PRE) Network:** Enables secure file sharing without revealing the owner's private key or requiring the owner to stay online to re-encrypt files for recipients.

---

## 3. Technology Stack

| Layer | Technology / Protocol | Justification |
| :--- | :--- | :--- |
| **Frontend / Client** | React.js, TypeScript, Tailwind CSS, Electron (Desktop) | Cross-platform support, responsive UI, and strong typing for cryptographic operations. |
| **Web3 Integration** | Ethers.js / Viem, Wagmi, RainbowKit | Seamless wallet connection and smart contract interaction. |
| **Blockchain Network** | Polygon PoS / Arbitrum (EVM Compatible) | Low gas fees and fast transaction finality for frequent ACL updates. |
| **Smart Contracts** | Solidity (v0.8.20+), Hardhat, OpenZeppelin | Industry standard for secure, audited smart contract development. |
| **P2P Storage** | IPFS (Kubo / Helia), Libp2p | Content-addressed storage ensuring data integrity and censorship resistance. |
| **Persistence / Incentives**| Filecoin / Pinata / Web3.Storage | Ensures high availability and prevents garbage collection of pinned files. |
| **Cryptography** | Web Crypto API (AES-256-GCM), Threshold Network (Umbral PRE) | Client-side E2EE and trustless re-encryption for multi-party document sharing. |
| **Metadata Indexing** | The Graph (Subgraphs) | Fast querying of blockchain events (shared files, access logs) without full-node sync. |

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
* **Description:** Users authenticate into the system using their cryptographic key pair via a Web3 wallet (Sign-In with Ethereum - EIP-4361).
* **Preconditions:** User has a Web3 wallet installed.
* **Main Flow:**
  1. User clicks "Connect Wallet".
  2. System generates a unique cryptographic nonce.
  3. User signs the message using their private key.
  4. System verifies the signature and establishes a local session, deriving a public encryption key.
* **Postconditions:** User is authenticated with their Decentralized Identifier (DID).

---

#### **UC-02: Encrypt & Upload Document**
* **Actors:** Document Owner
* **Description:** Owner encrypts a document locally, uploads it to the IPFS P2P network, and registers its metadata on the blockchain.
* **Preconditions:** User is authenticated (UC-01) and holds sufficient native tokens for gas fees.
* **Main Flow:**
  1. Owner selects a local file ($F$).
  2. Client generates a random symmetric Data Encryption Key ($DEK$) and encrypts $F \rightarrow E(F)_{DEK}$ using AES-256-GCM.
  3. Client encrypts $DEK$ using the Owner's public key ($PK_{owner}$).
  4. Client uploads $E(F)_{DEK}$ to IPFS and receives a unique Content Identifier ($CID$).
  5. Owner submits a transaction to the Smart Contract containing: `{CID, Encrypted_DEK, File_Hash, Timestamp}`.
  6. Smart Contract emits a `DocumentRegistered` event.
* **Postconditions:** Encrypted file is distributed on IPFS; ownership is immutably recorded on-chain.

---

#### **UC-03: Share Document via Proxy Re-Encryption (PRE)**
* **Actors:** Document Owner
* **Description:** Owner grants read access to a specific Recipient without exposing the plaintext file or their own private key.
* **Preconditions:** Document is uploaded (UC-02); Owner knows the Recipient's wallet address / public key ($PK_{recipient}$).
* **Main Flow:**
  1. Owner selects the document and inputs the Recipient's address.
  2. Client generates a **Re-Encryption Key** ($RK_{Owner \rightarrow Recipient}$) using Owner's private key and Recipient's public key.
  3. Client splits $RK$ into $N$ fragments and distributes them to the decentralized PRE nodes.
  4. Owner executes `grantAccess(CID, RecipientAddress, ExpirationTime)` on the Smart Contract.
  5. Smart Contract updates the Access Control List (ACL) and logs the event.
* **Postconditions:** Recipient is authorized on-chain to request re-encryption and download the document.

---

#### **UC-04: Revoke Document Access**
* **Actors:** Document Owner
* **Description:** Owner revokes previously granted access from a Recipient.
* **Preconditions:** Recipient currently has active access (UC-03).
* **Main Flow:**
  1. Owner navigates to document permissions and selects "Revoke" next to the Recipient's address.
  2. Owner signs and sends `revokeAccess(CID, RecipientAddress)` transaction to the Smart Contract.
  3. Smart Contract removes the Recipient from the ACL.
  4. PRE nodes check on-chain ACL state and refuse future re-encryption requests for that Recipient.
* **Postconditions:** Recipient can no longer obtain the decryption capsule for the file. *(Note: For strict forward secrecy, Owner may optionally re-encrypt with a new DEK).*

---

#### **UC-05: Download & Decrypt Document**
* **Actors:** Document Recipient (or Owner)
* **Description:** Authorized user retrieves encrypted chunks from IPFS and decrypts the file locally.
* **Preconditions:** User is authenticated (UC-01) and listed in the Smart Contract's ACL for the target $CID$.
* **Main Flow:**
  1. Recipient selects a shared document from their dashboard.
  2. Client queries the Smart Contract to verify access permissions.
  3. Client fetches the encrypted file $E(F)_{DEK}$ from IPFS peers using the $CID$.
  4. Client requests re-encryption fragments from PRE nodes. PRE nodes verify on-chain ACL before transforming the capsule for $PK_{recipient}$.
  5. Client combines fragments, decrypts $DEK$ using $SK_{recipient}$, and decrypts $E(F)_{DEK} \rightarrow F$.
  6. Client verifies SHA-256 hash of $F$ against the on-chain `File_Hash`.
* **Postconditions:** Plaintext document is rendered/saved locally on the Recipient's device.

---

#### **UC-06: Audit Access History**
* **Actors:** Document Owner, Auditor
* **Description:** Inspect immutable logs of all uploads, shares, revocations, and access events.
* **Main Flow:**
  1. User opens the "Audit Trail" tab for a document.
  2. Client queries The Graph Subgraph / Blockchain event logs (`DocumentRegistered`, `AccessGranted`, `AccessRevoked`).
  3. System displays chronological history with transaction hashes, timestamps, and wallet addresses.

---

## 5. Non-Functional Requirements

### 5.1 Security & Privacy
* **Zero-Knowledge Architecture:** Neither storage nodes nor blockchain validators can view file contents or filenames (metadata is encrypted).
* **Cryptographic Standards:** AES-256-GCM for symmetric encryption; Secp256k1 / Ed25519 for asymmetric signatures; SHA-256 for content addressing.
* **Sybil & DDoS Resistance:** Smart contract state mutations require gas fees, preventing spam attacks on the registry.

### 5.2 Availability & Reliability
* **Data Redundancy:** Files uploaded to IPFS must be pinned across at least 3 geographically distributed nodes or backed by Filecoin storage deals to guarantee $\ge 99.9\%$ availability.

### 5.3 Performance & Scalability
* **Off-Chain Heavy Lifting:** Files up to 5 GB are chunked into 256 KB blocks and streamed directly via P2P protocols (Bitswap), avoiding blockchain throughput bottlenecks.
* **Gas Optimization:** Batch-sharing operations must be supported in Smart Contracts to reduce transaction overhead.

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