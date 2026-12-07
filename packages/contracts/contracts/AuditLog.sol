// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// Append-only audit trail. Entries live in event logs; only the registry may write.
contract AuditLog is AccessControl {
    bytes32 public constant WRITER_ROLE = keccak256("WRITER_ROLE");

    enum Action {
        Registered,
        Granted,
        Revoked,
        KeyRotated,
        Accessed
    }

    event AuditEntry(
        uint256 indexed docId, Action indexed action, address indexed actor, address subject, uint64 timestamp
    );

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function record(uint256 docId, Action action, address actor, address subject) external onlyRole(WRITER_ROLE) {
        emit AuditEntry(docId, action, actor, subject, uint64(block.timestamp));
    }
}
