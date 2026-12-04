// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.20;

interface IERC20Balance {
    function balanceOf(address account) external view returns (uint256);
}

/// @title Forwarder
/// @notice A child deposit address. Deployed as an EIP-1167 clone by SweepController
///         at a CREATE2 address that is known before deployment, so deposits can arrive
///         before the contract exists. It holds funds; only its controller can move them.
/// @dev    Spike version: token transfers only. Native-coin handling comes later.
contract Forwarder {
    address public controller;

    error AlreadyInitialized();
    error NotController();
    error TransferFailed();

    /// @dev Locks the implementation contract itself. Clones skip the constructor,
    ///      so every clone starts with controller == address(0) until initialize().
    constructor() {
        controller = address(1);
    }

    function initialize(address controller_) external {
        if (controller != address(0)) revert AlreadyInitialized();
        controller = controller_;
    }

    /// @notice Moves `amount` of `token` from this forwarder to `to`.
    /// @dev Does NOT trust the token's bool return value: USDT on Tron returns false
    ///      even when the transfer succeeds. Success = the call did not revert AND this
    ///      contract's balance fell by exactly `amount`.
    function transferToken(address token, address to, uint256 amount) external {
        if (msg.sender != controller) revert NotController();
        uint256 balanceBefore = IERC20Balance(token).balanceOf(address(this));
        // 0xa9059cbb = transfer(address,uint256)
        (bool ok, ) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok) revert TransferFailed();
        uint256 balanceAfter = IERC20Balance(token).balanceOf(address(this));
        if (balanceAfter > balanceBefore || balanceBefore - balanceAfter != amount) revert TransferFailed();
    }
}
