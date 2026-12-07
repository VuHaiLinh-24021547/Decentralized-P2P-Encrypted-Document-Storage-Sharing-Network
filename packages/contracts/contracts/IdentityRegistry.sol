// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Maps wallet addresses to Umbral public keys so owners can share by address alone.
/// The account's DID is did:pkh:eip155:<chainId>:<address>, derived client-side.
contract IdentityRegistry {
    struct Keys {
        bytes encryptionKey; // compressed secp256k1, 33 bytes
        bytes signingKey; // compressed secp256k1, 33 bytes, signs key fragments
    }

    mapping(address => Keys) private _keys;

    event KeysRegistered(address indexed account, bytes encryptionKey, bytes signingKey);

    error InvalidKeyLength();

    function registerKeys(bytes calldata encryptionKey, bytes calldata signingKey) external {
        if (encryptionKey.length != 33 || signingKey.length != 33) revert InvalidKeyLength();
        _keys[msg.sender] = Keys(encryptionKey, signingKey);
        emit KeysRegistered(msg.sender, encryptionKey, signingKey);
    }

    function keysOf(address account) external view returns (bytes memory encryptionKey, bytes memory signingKey) {
        Keys storage k = _keys[account];
        return (k.encryptionKey, k.signingKey);
    }
}
