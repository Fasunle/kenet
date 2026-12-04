// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.20;

import {Clones} from "./Clones.sol";
import {Forwarder, IERC20Balance} from "./Forwarder.sol";

/// @title SweepController (spike)
/// @notice Deploys child forwarders on first use and sweeps their token balances to one
///         fixed master address. Sweepers (relayers) pay the gas or Energy; children never do.
/// @dev Spike scope only. Production adds: payout() with EIP-712 authorizer signatures,
///      per-asset daily caps, GUARDIAN pause, and an ADMIN Safe behind a timelock.
contract SweepController {
    address public immutable implementation;
    address public owner;
    address public master;

    mapping(address => bool) public isSweeper;
    mapping(bytes32 => address) public forwarderOf;

    event SweeperSet(address indexed sweeper, bool allowed);
    event MasterSet(address indexed master);
    event ForwarderDeployed(bytes32 indexed salt, address indexed forwarder);
    event Swept(bytes32 indexed salt, address indexed forwarder, address indexed token, uint256 amount);
    event SweepSkipped(bytes32 indexed salt, address indexed forwarder, uint256 balance);
    event SweepFailed(bytes32 indexed salt, address indexed forwarder, address indexed token, bytes reason);

    error NotOwner();
    error NotSweeper();
    error LengthMismatch();
    /// @dev Raised when the clone lands somewhere other than the off-chain prediction.
    ///      On Tron this is the signal that the CREATE2 formula in src/address.ts is wrong.
    error AddressMismatch(bytes32 salt, address expected, address actual);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlySweeper() {
        if (!isSweeper[msg.sender]) revert NotSweeper();
        _;
    }

    constructor(address implementation_, address master_) {
        implementation = implementation_;
        owner = msg.sender;
        master = master_;
        isSweeper[msg.sender] = true;
        emit SweeperSet(msg.sender, true);
        emit MasterSet(master_);
    }

    function setSweeper(address sweeper, bool allowed) external onlyOwner {
        isSweeper[sweeper] = allowed;
        emit SweeperSet(sweeper, allowed);
    }

    function setMaster(address master_) external onlyOwner {
        master = master_;
        emit MasterSet(master_);
    }

    /// @notice Sweep `token` from each child to the master.
    /// @param salts     Child salts.
    /// @param expected  Off-chain predicted address for each salt (same order).
    /// @param token     Token to sweep.
    /// @param minAmount Children holding less than this are skipped and NOT deployed.
    /// @dev One failing child (e.g. frozen by the token issuer) emits SweepFailed and the
    ///      batch continues. A wrong address prediction reverts the whole batch on purpose.
    function sweep(bytes32[] calldata salts, address[] calldata expected, address token, uint256 minAmount)
        external
        onlySweeper
    {
        if (salts.length != expected.length) revert LengthMismatch();
        address to = master;

        for (uint256 i = 0; i < salts.length; i++) {
            bytes32 salt = salts[i];
            address f = forwarderOf[salt];
            address target = f == address(0) ? expected[i] : f;

            uint256 bal = IERC20Balance(token).balanceOf(target);
            if (bal == 0 || bal < minAmount) {
                emit SweepSkipped(salt, target, bal);
                continue;
            }

            if (f == address(0)) {
                f = _deploy(salt, expected[i]);
            }

            try Forwarder(f).transferToken(token, to, bal) {
                emit Swept(salt, f, token, bal);
            } catch (bytes memory reason) {
                emit SweepFailed(salt, f, token, reason);
            }
        }
    }

    /// @notice Pre-deploy forwarders without sweeping (e.g. warm-up or tests).
    function deploy(bytes32[] calldata salts, address[] calldata expected) external onlySweeper {
        if (salts.length != expected.length) revert LengthMismatch();
        for (uint256 i = 0; i < salts.length; i++) {
            if (forwarderOf[salts[i]] == address(0)) _deploy(salts[i], expected[i]);
        }
    }

    function _deploy(bytes32 salt, address expected) internal returns (address f) {
        f = Clones.cloneDeterministic(implementation, salt);
        if (f != expected) revert AddressMismatch(salt, expected, f);
        Forwarder(f).initialize(address(this));
        forwarderOf[salt] = f;
        emit ForwarderDeployed(salt, f);
    }
}
