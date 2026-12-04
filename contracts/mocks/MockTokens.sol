// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.20;

/// @notice Test-only tokens. Never deploy to mainnet.
contract MockToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;

    event Transfer(address indexed from, address indexed to, uint256 value);

    constructor(string memory name_, string memory symbol_) {
        name = name_;
        symbol = symbol_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function _move(address from, address to, uint256 amount) internal virtual {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }

    function transfer(address to, uint256 amount) external virtual returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }
}

/// @notice Mimics USDT on Tron: the transfer succeeds but returns false.
contract TronUsdtLike is MockToken {
    constructor() MockToken("Tron USDT-like", "USDTL") {}

    function transfer(address to, uint256 amount) external override returns (bool) {
        _move(msg.sender, to, amount);
        return false;
    }
}

/// @notice Mimics an issuer freeze (USDT blacklist): frozen holders cannot send.
contract FreezableToken is MockToken {
    mapping(address => bool) public frozen;

    constructor() MockToken("Freezable USD", "FUSD") {}

    function setFrozen(address who, bool isFrozen) external {
        frozen[who] = isFrozen;
    }

    function _move(address from, address to, uint256 amount) internal override {
        require(!frozen[from], "frozen");
        super._move(from, to, amount);
    }
}

/// @notice Token whose transfer() lies, to exercise Forwarder's balance-delta check.
///         mode 0: returns true, moves nothing. 1: moves half. 2: credits the sender instead.
contract MisbehavingToken is MockToken {
    uint8 public mode;

    constructor() MockToken("Misbehaving USD", "MISB") {}

    function setMode(uint8 mode_) external {
        mode = mode_;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        if (mode == 1) {
            _move(msg.sender, to, amount / 2);
        } else if (mode == 2) {
            balanceOf[msg.sender] += amount;
        }
        return true;
    }
}
