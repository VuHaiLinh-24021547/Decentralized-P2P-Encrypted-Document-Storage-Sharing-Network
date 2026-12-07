// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AuditLog} from "./AuditLog.sol";

/// Document metadata and per-document ACL. File bytes never touch the chain.
contract DocumentRegistry {
    struct Document {
        address owner;
        uint64 createdAt;
        bytes32 fileHash; // SHA-256 of the plaintext
        string cid; // IPFS CID of the encrypted file
        bytes encMeta; // AES-GCM(DEK, {name, type, size})
        bytes capsule; // Umbral capsule for the DEK
        bytes encDek; // Umbral ciphertext of the DEK
    }

    uint64 private constant NO_EXPIRY = type(uint64).max;

    AuditLog public immutable audit;
    Document[] private _docs;
    /// docId => grantee => expiry timestamp (0 = no access).
    mapping(uint256 => mapping(address => uint64)) public accessExpiry;
    /// fileHash => docId + 1 (0 means unregistered).
    mapping(bytes32 => uint256) private _hashDocPlusOne;

    event DocumentRegistered(uint256 indexed docId, address indexed owner, string cid, bytes32 fileHash);
    event AccessGranted(uint256 indexed docId, address indexed owner, address indexed to, uint64 expiresAt);
    event AccessRevoked(uint256 indexed docId, address indexed owner, address indexed from);
    event KeyRotated(uint256 indexed docId, string cid);

    error NotOwner();
    error UnknownDocument();
    error NoAccess();
    error LengthMismatch();
    error InvalidGrantee();
    error DuplicateFile(uint256 existingDocId, address existingOwner);

    constructor(AuditLog audit_) {
        audit = audit_;
    }

    modifier onlyOwner(uint256 docId) {
        if (docId >= _docs.length) revert UnknownDocument();
        if (_docs[docId].owner != msg.sender) revert NotOwner();
        _;
    }

    function registerDocument(
        string calldata cid,
        bytes calldata encMeta,
        bytes calldata capsule,
        bytes calldata encDek,
        bytes32 fileHash
    ) external returns (uint256 docId) {
        uint256 existing = _hashDocPlusOne[fileHash];
        if (existing != 0) revert DuplicateFile(existing - 1, _docs[existing - 1].owner);
        docId = _docs.length;
        _hashDocPlusOne[fileHash] = docId + 1;
        _docs.push(Document(msg.sender, uint64(block.timestamp), fileHash, cid, encMeta, capsule, encDek));
        emit DocumentRegistered(docId, msg.sender, cid, fileHash);
        audit.record(docId, AuditLog.Action.Registered, msg.sender, address(0));
    }

    /// expiresAt = 0 means the grant never expires.
    function grantAccess(uint256 docId, address to, uint64 expiresAt) public onlyOwner(docId) {
        if (to == address(0) || to == msg.sender) revert InvalidGrantee();
        uint64 expiry = expiresAt == 0 ? NO_EXPIRY : expiresAt;
        accessExpiry[docId][to] = expiry;
        emit AccessGranted(docId, msg.sender, to, expiry);
        audit.record(docId, AuditLog.Action.Granted, msg.sender, to);
    }

    function grantAccessBatch(uint256 docId, address[] calldata to, uint64[] calldata expiresAt) external {
        if (to.length != expiresAt.length) revert LengthMismatch();
        for (uint256 i; i < to.length; i++) {
            grantAccess(docId, to[i], expiresAt[i]);
        }
    }

    function revokeAccess(uint256 docId, address from) external onlyOwner(docId) {
        delete accessExpiry[docId][from];
        emit AccessRevoked(docId, msg.sender, from);
        audit.record(docId, AuditLog.Action.Revoked, msg.sender, from);
    }

    /// Re-encrypted file under a fresh DEK, so revoked users holding the old DEK learn nothing new.
    function rotateKey(uint256 docId, string calldata cid, bytes calldata encMeta, bytes calldata capsule, bytes calldata encDek)
        external
        onlyOwner(docId)
    {
        Document storage d = _docs[docId];
        d.cid = cid;
        d.encMeta = encMeta;
        d.capsule = capsule;
        d.encDek = encDek;
        emit KeyRotated(docId, cid);
        audit.record(docId, AuditLog.Action.KeyRotated, msg.sender, address(0));
    }

    /// Lets a reader leave an on-chain trace of a download (costs the reader gas, so it is optional).
    function logAccess(uint256 docId) external {
        if (!hasAccess(docId, msg.sender)) revert NoAccess();
        audit.record(docId, AuditLog.Action.Accessed, msg.sender, address(0));
    }

    function hasAccess(uint256 docId, address who) public view returns (bool) {
        if (docId >= _docs.length) return false;
        return _docs[docId].owner == who || accessExpiry[docId][who] > block.timestamp;
    }

    function getDocument(uint256 docId) external view returns (Document memory) {
        if (docId >= _docs.length) revert UnknownDocument();
        return _docs[docId];
    }

    function findByHash(bytes32 fileHash) external view returns (bool exists, uint256 docId, address owner) {
        uint256 stored = _hashDocPlusOne[fileHash];
        if (stored == 0) return (false, 0, address(0));
        docId = stored - 1;
        return (true, docId, _docs[docId].owner);
    }

    function documentCount() external view returns (uint256) {
        return _docs.length;
    }
}
