import { expect } from "chai";
import fs from "fs";
import os from "os";
import path from "path";
import { ethers } from "hardhat";
import {
  call,
  client,
  decodeLogs,
  decodeRevert,
  deploy,
  encode,
  energyLine,
  loadDeployments,
  saveDeployments,
  send,
  tokenBalance,
  waitForInfo,
} from "../scripts/tron/common";
import { tronHex41ToBase58 } from "../src/address";

const RELAYER_HEX = "41" + "ab".repeat(20);
const NEW_CONTRACT_HEX = "41" + "cd".repeat(20);
const OK_INFO = { id: "tx1", receipt: { result: "SUCCESS", energy_usage_total: 1 } };

/** Minimal stand-in for TronWeb: records what the helpers send, returns scripted answers. No network. */
function fakeTronWeb(o: { trigger?: any; constant?: any; sendResult?: any; infos?: any[] } = {}) {
  const seen: Record<string, any[]> = {};
  const infos = [...(o.infos ?? [OK_INFO])];
  const tw: any = {
    defaultAddress: { hex: RELAYER_HEX },
    transactionBuilder: {
      createSmartContract: async (...a: any[]) => ((seen.create = a), { txID: "tx1", contract_address: NEW_CONTRACT_HEX }),
      triggerSmartContract: async (...a: any[]) => ((seen.trigger = a), o.trigger ?? { result: { result: true }, transaction: { txID: "tx1" } }),
      triggerConstantContract: async (...a: any[]) => ((seen.constant = a), o.constant ?? { constant_result: ["2a"] }),
    },
    trx: {
      sign: async (tx: any) => ({ ...tx, signature: ["sig"] }),
      sendRawTransaction: async () => o.sendResult ?? { result: true },
      getTransactionInfo: async () => {
        const next = infos.length > 1 ? infos.shift() : infos[0];
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
  return { tw, seen };
}

/** Silences console output from the helpers during a test. */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const [log, warn] = [console.log, console.warn];
  console.log = console.warn = () => {};
  try {
    return await fn();
  } finally {
    [console.log, console.warn] = [log, warn];
  }
}

describe("Tron helpers (scripts/tron/common.ts) against a fake client", () => {
  it("deploy() sends bytecode without 0x, caller pays all Energy, constructor args as rawParameter", async () => {
    const { tw, seen } = fakeTronWeb();
    const addr = await quiet(() => deploy(tw, "SweepController", ["address", "address"], ["0x" + "11".repeat(20), "0x" + "22".repeat(20)]));
    expect(addr).to.equal(tronHex41ToBase58(NEW_CONTRACT_HEX));
    const [opts, owner] = seen.create;
    expect(owner).to.equal(RELAYER_HEX);
    expect(opts.bytecode.startsWith("0x")).to.equal(false);
    expect(opts.userFeePercentage).to.equal(100);
    expect(opts.rawParameter).to.equal(encode(["address", "address"], ["0x" + "11".repeat(20), "0x" + "22".repeat(20)]));

    const plain = fakeTronWeb();
    await quiet(() => deploy(plain.tw, "FreezableToken"));
    expect(plain.seen.create[0].rawParameter).to.equal(undefined);
  });

  it("deploy() throws when the node rejects the tx or the receipt is not SUCCESS", async () => {
    await expect(deploy(fakeTronWeb({ sendResult: { result: false, code: "SIGERROR" } }).tw, "Forwarder")).to.be.rejectedWith("Deploy Forwarder rejected");
    await expect(deploy(fakeTronWeb({ infos: [{ id: "tx1", receipt: { result: "OUT_OF_ENERGY" } }] }).tw, "Forwarder")).to.be.rejectedWith(
      "Deploy Forwarder failed",
    );
  });

  it("send() passes pre-encoded parameters and returns the receipt", async () => {
    const { tw, seen } = fakeTronWeb();
    const info = await send(tw, "TContract", "transfer(address,uint256)", ["address", "uint256"], ["0x" + "11".repeat(20), 5n]);
    expect(info).to.deep.equal(OK_INFO);
    const [contract, sig, opts, params, owner] = seen.trigger;
    expect([contract, sig, params, owner]).to.deep.equal(["TContract", "transfer(address,uint256)", [], RELAYER_HEX]);
    expect(opts.rawParameter).to.equal(encode(["address", "uint256"], ["0x" + "11".repeat(20), 5n]));
  });

  it("send() throws when the tx cannot be built or is rejected", async () => {
    await expect(send(fakeTronWeb({ trigger: { result: { result: false } } }).tw, "T", "f()", [], [])).to.be.rejectedWith("Build f() failed");
    await expect(send(fakeTronWeb({ sendResult: { result: false } }).tw, "T", "f()", [], [])).to.be.rejectedWith("f() rejected");
  });

  it("call()/tokenBalance() return the constant result, treat empty as 0, and surface simulated reverts", async () => {
    expect(await call(fakeTronWeb().tw, "T", "x()", [], [])).to.equal("0x2a");
    expect(await tokenBalance(fakeTronWeb().tw, "T", "0x" + "11".repeat(20))).to.equal(42n);
    expect(await tokenBalance(fakeTronWeb({ constant: {} }).tw, "T", "0x" + "11".repeat(20))).to.equal(0n);
    await expect(call(fakeTronWeb({ constant: { transaction: { ret: [{ ret: "REVERT" }] } } }).tw, "T", "x()", [], [])).to.be.rejectedWith(
      "x() reverted in simulation",
    );
  });

  it("waitForInfo() keeps polling through network errors and empty answers", async () => {
    const dns = Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" });
    const { tw } = fakeTronWeb({ infos: [dns, {}, OK_INFO] });
    expect(await quiet(() => waitForInfo(tw, "tx1", 1_000, 1))).to.deep.equal(OK_INFO);
  });

  it("waitForInfo() times out if the receipt never appears", async () => {
    const { tw } = fakeTronWeb({ infos: [{}] });
    await expect(waitForInfo(tw, "tx9", 20, 1)).to.be.rejectedWith("Timed out waiting for tx9");
  });

  it("client() refuses to start without a key and builds a client with one", () => {
    const saved = { key: process.env.NILE_PRIVATE_KEY, api: process.env.TRONGRID_API_KEY };
    try {
      process.env.NILE_PRIVATE_KEY = "";
      expect(() => client()).to.throw("Set NILE_PRIVATE_KEY");
      // Hardhat's public test account #0: a well-known dev key, never funded on any real network.
      process.env.NILE_PRIVATE_KEY = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
      for (const api of ["", "test-api-key"]) {
        process.env.TRONGRID_API_KEY = api;
        expect(String(client().defaultAddress.base58)).to.match(/^T/);
      }
    } finally {
      process.env.NILE_PRIVATE_KEY = saved.key;
      process.env.TRONGRID_API_KEY = saved.api;
      if (saved.key === undefined) delete process.env.NILE_PRIVATE_KEY;
      if (saved.api === undefined) delete process.env.TRONGRID_API_KEY;
    }
  });

  it("saveDeployments()/loadDeployments() round-trip; loading a missing file explains what to run", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "waas-")), "sub", "nile.json");
    expect(() => loadDeployments(file)).to.throw("Run `npm run tron:deploy` first");
    const d = { relayer: "TA", master: "TB", implementation: "TC", controller: "TD", token: "TE", tokenIsMock: true };
    saveDeployments(d, file);
    expect(loadDeployments(file)).to.deep.equal(d);
  });

  it("decodeRevert() names other controller errors and labels unknown or malformed data", async () => {
    const { iface } = { iface: (await ethers.getContractFactory("SweepController")).interface };
    expect(decodeRevert(iface.encodeErrorResult("NotSweeper", []))).to.equal("NotSweeper()");
    expect(decodeRevert("deadbeef")).to.equal("unknown revert 0xdeadbeef");
    expect(decodeRevert("0x123")).to.equal("unknown revert 0x123");
  });

  it("decodeLogs() ignores logs that are not controller events and handles empty data", () => {
    const transferTopic = ethers.id("Transfer(address,address,uint256)").slice(2);
    expect(decodeLogs({ log: [{ topics: [transferTopic], data: "" }] })).to.deep.equal([]);
    expect(decodeLogs({})).to.deep.equal([]);
  });

  it("energyLine() tolerates a receipt with no resource fields", () => {
    expect(energyLine("x", {})).to.equal("x: energy 0, bandwidth 0 (staked/free) + 0 TRX burned for bandwidth, TRX burned total 0, result ?, tx ?");
  });
});
