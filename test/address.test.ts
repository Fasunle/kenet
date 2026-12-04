import { expect } from "chai";
import { to20, tronBase58ToHex41, tronHex41ToBase58 } from "../src/address";

describe("Address input handling", () => {
  const hex20 = "a614f803b6fd780986a42c78ec9c7f77e6ded13c"; // mainnet USDT contract, a known vector
  const b58 = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";

  it("to20 accepts base58, 41-hex, 0x-hex and bare hex, all to the same 20 bytes", () => {
    for (const a of [b58, "41" + hex20, "0x" + hex20, hex20, "0x" + hex20.toUpperCase()]) expect(to20(a)).to.equal("0x" + hex20);
  });

  it("to20 rejects anything else", () => {
    expect(() => to20("0x1234")).to.throw("Unrecognised address");
    expect(() => to20("42" + hex20)).to.throw("Unrecognised address");
  });

  it("tronHex41ToBase58 rejects non-Tron hex", () => {
    expect(() => tronHex41ToBase58("42" + hex20)).to.throw("Not a Tron hex address");
    expect(() => tronHex41ToBase58(hex20)).to.throw("Not a Tron hex address");
  });

  it("tronBase58ToHex41 rejects a bad checksum", () => {
    const tampered = b58.slice(0, -1) + (b58.endsWith("t") ? "u" : "t");
    expect(() => tronBase58ToHex41(tampered)).to.throw("Bad Tron checksum");
  });
});
