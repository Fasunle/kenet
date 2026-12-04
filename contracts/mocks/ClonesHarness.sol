// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.20;

import {Clones} from "../Clones.sol";

/// @notice Test-only: exposes Clones.cloneDeterministic so a CREATE2 collision (CloneFailed)
///         can be tested. SweepController never reaches that branch because it tracks deployed salts.
contract ClonesHarness {
    event Cloned(address instance);

    function clone(address implementation, bytes32 salt) external returns (address instance) {
        instance = Clones.cloneDeterministic(implementation, salt);
        emit Cloned(instance);
    }
}
