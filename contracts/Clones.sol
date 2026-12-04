// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

/// @notice Minimal EIP-1167 deterministic clone, same bytecode layout as OpenZeppelin v5 Clones.
/// @dev Vendored (not imported) so the exact init code is visible: the off-chain address
///      calculator in src/address.ts hashes this same 55-byte init code.
///      Init code = 0x3d602d80600a3d3981f3363d3d373d3d3d363d73 ++ implementation ++ 0x5af43d82803e903d91602b57fd5bf3
///      We deliberately do NOT predict addresses on-chain: Solidity-side prediction hard-codes
///      the 0xff CREATE2 prefix, which is wrong on Tron (TVM uses 0x41).
library Clones {
    error CloneFailed();

    function cloneDeterministic(address implementation, bytes32 salt) internal returns (address instance) {
        assembly {
            mstore(0x00, or(shr(0xe8, shl(0x60, implementation)), 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000))
            mstore(0x20, or(shl(0x78, implementation), 0x5af43d82803e903d91602b57fd5bf3))
            instance := create2(0, 0x09, 0x37, salt)
        }
        if (instance == address(0)) revert CloneFailed();
    }
}
