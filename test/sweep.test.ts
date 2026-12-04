import { expect } from "chai";
import { ethers } from "hardhat";
import {
  predictEvmAddress,
  predictTronAddress,
  predictTronAddressHex,
  saltFor,
  tronBase58ToHex41,
  tronHex41ToBase58,
} from "../src/address";
import { decodeRevert, energyLine, envOr } from "../scripts/tron/common";

const TENANT = "bullafric-internal";
const USDT = (n: number) => BigInt(Math.round(n * 1e6));

async function setup(tokenKind: "standard" | "tronUsdt" | "freezable" = "standard") {
  const [relayer, outsider, master] = await ethers.getSigners();

  const impl = await (await ethers.getContractFactory("Forwarder")).deploy();
  const controller = await (await ethers.getContractFactory("SweepController")).deploy(
    await impl.getAddress(),
    master.address,
  );

  const token =
    tokenKind === "tronUsdt"
      ? await (await ethers.getContractFactory("TronUsdtLike")).deploy()
      : tokenKind === "freezable"
        ? await (await ethers.getContractFactory("FreezableToken")).deploy()
        : await (await ethers.getContractFactory("MockToken")).deploy("Mock USD", "MUSD");

  const controllerAddr = await controller.getAddress();
  const implAddr = await impl.getAddress();
  const child = (i: number) => {
    const salt = saltFor(TENANT, i);
    return { salt, address: predictEvmAddress(controllerAddr, salt, implAddr) };
  };

  return { relayer, outsider, master, impl, controller, token, child };
}

describe("Child address calculation", () => {
  it("is deterministic and unique per (tenant, index)", () => {
    expect(saltFor(TENANT, 0)).to.equal(saltFor(TENANT, 0));
    expect(saltFor(TENANT, 0)).to.not.equal(saltFor(TENANT, 1));
    expect(saltFor(TENANT, 0)).to.not.equal(saltFor("other-tenant", 0));
  });

  it("round-trips Tron base58 <-> hex (USDT mainnet contract as a known vector)", () => {
    const hex = tronBase58ToHex41("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
    expect(hex).to.equal("41a614f803b6fd780986a42c78ec9c7f77e6ded13c");
    expect(tronHex41ToBase58(hex)).to.equal("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
  });

  it("matches the real TVM CREATE2 result on Nile (canary, 2026-12-04)", () => {
    // tron:deploy on Nile: controller TF2CN9E2..., implementation TSGHoLJN..., salt saltFor("canary", 0).
    // The clone landed at TNsvVphp... (tx a6dcf744...), confirming TVM's 0x41 CREATE2 prefix.
    expect(predictTronAddress("TF2CN9E2t9L4SJZVbfGKhH1wZdVCsNyeBr", saltFor("canary", 0), "TSGHoLJNB8QTxfTJExfWQARHCPDMic3WMS")).to.equal(
      "TNsvVphptEcNDAnGGMqajGc1X3L7yLVRJV",
    );
  });

  it("gives a Tron address that differs from the EVM one only by formula prefix", () => {
    const deployer = "0x" + "11".repeat(20);
    const impl = "0x" + "22".repeat(20);
    const salt = saltFor(TENANT, 7);
    const evm = predictEvmAddress(deployer, salt, impl).toLowerCase().slice(2);
    const tron = predictTronAddressHex(deployer, salt, impl);
    expect(tron.startsWith("41")).to.equal(true);
    expect(tron.slice(2)).to.not.equal(evm);
  });
});

describe("SweepController", () => {
  it("deploys each clone exactly where the off-chain calculation said", async () => {
    const { controller, child } = await setup();
    const kids = [0, 1, 2].map(child);
    await controller.deploy(
      kids.map((k) => k.salt),
      kids.map((k) => k.address),
    );
    for (const k of kids) {
      expect(await controller.forwarderOf(k.salt)).to.equal(k.address);
      expect(await ethers.provider.getCode(k.address)).to.not.equal("0x");
    }
  });

  it("accepts deposits before the forwarder exists, then sweeps 10 children to master in one tx", async () => {
    const { controller, token, master, child } = await setup();
    const kids = Array.from({ length: 10 }, (_, i) => child(i));
    for (const k of kids) await token.mint(k.address, USDT(25));

    const tx = await controller.sweep(
      kids.map((k) => k.salt),
      kids.map((k) => k.address),
      await token.getAddress(),
      USDT(1),
    );
    const receipt = await tx.wait();
    console.log(`      gas: deploy + sweep x10 = ${receipt!.gasUsed} (EVM reference; Tron Energy is measured on Nile)`);

    expect(await token.balanceOf(master.address)).to.equal(USDT(250));
    for (const k of kids) expect(await token.balanceOf(k.address)).to.equal(0n);
  });

  it("re-sweeps an already deployed child without redeploying", async () => {
    const { controller, token, master, child } = await setup();
    const k = child(0);
    const tokenAddr = await token.getAddress();
    await token.mint(k.address, USDT(10));
    await controller.sweep([k.salt], [k.address], tokenAddr, 0);

    await token.mint(k.address, USDT(5));
    const receipt = await (await controller.sweep([k.salt], [k.address], tokenAddr, 0)).wait();
    console.log(`      gas: sweep x1, already deployed = ${receipt!.gasUsed}`);
    expect(await token.balanceOf(master.address)).to.equal(USDT(15));
  });

  it("handles Tron-style USDT that returns false on a successful transfer", async () => {
    const { controller, token, master, child } = await setup("tronUsdt");
    const k = child(0);
    await token.mint(k.address, USDT(40));
    await expect(controller.sweep([k.salt], [k.address], await token.getAddress(), 0)).to.emit(controller, "Swept");
    expect(await token.balanceOf(master.address)).to.equal(USDT(40));
  });

  it("isolates a frozen child: the rest of the batch still sweeps", async () => {
    const { controller, token, master, child } = await setup("freezable");
    const kids = [0, 1, 2].map(child);
    for (const k of kids) await token.mint(k.address, USDT(10));
    await (token as any).setFrozen(kids[1].address, true);

    await expect(
      controller.sweep(
        kids.map((k) => k.salt),
        kids.map((k) => k.address),
        await token.getAddress(),
        0,
      ),
    ).to.emit(controller, "SweepFailed");

    expect(await token.balanceOf(master.address)).to.equal(USDT(20));
    expect(await token.balanceOf(kids[1].address)).to.equal(USDT(10));
  });

  it("skips (and does not deploy) children below the minimum", async () => {
    const { controller, token, child } = await setup();
    const k = child(0);
    await token.mint(k.address, USDT(0.5));
    await expect(controller.sweep([k.salt], [k.address], await token.getAddress(), USDT(1))).to.emit(
      controller,
      "SweepSkipped",
    );
    expect(await ethers.provider.getCode(k.address)).to.equal("0x");
  });

  it("reverts the whole batch on a wrong address prediction", async () => {
    const { controller, token, child } = await setup();
    const k = child(0);
    const wrong = child(1).address;
    await token.mint(wrong, USDT(10));
    await expect(
      controller.sweep([k.salt], [wrong], await token.getAddress(), 0),
    ).to.be.revertedWithCustomError(controller, "AddressMismatch");
  });

  it("AddressMismatch reports the address the clone actually landed at, and the scripts decode it", async () => {
    const { controller, token, child } = await setup();
    const k = child(0);
    const wrong = child(1).address;
    await token.mint(wrong, USDT(10));
    const args = [[k.salt], [wrong], await token.getAddress(), 0] as const;
    await expect(controller.sweep(...args))
      .to.be.revertedWithCustomError(controller, "AddressMismatch")
      .withArgs(k.salt, wrong, k.address);

    // The same revert data, as the Tron scripts receive it (contractResult[0]: hex, no 0x).
    const data: string = await controller.sweep.staticCall(...args).then(
      () => {
        throw new Error("expected revert");
      },
      (e: any) => e.data,
    );
    const b58 = (a: string) => tronHex41ToBase58("41" + a.slice(2).toLowerCase());
    expect(decodeRevert(data.slice(2))).to.equal(
      `AddressMismatch(salt ${k.salt}, expected ${b58(wrong)}, actual ${b58(k.address)})`,
    );
    expect(decodeRevert(undefined)).to.equal("(no revert data)");
  });

  it("enforces access control", async () => {
    const { controller, impl, token, outsider, child } = await setup();
    const k = child(0);
    const tokenAddr = await token.getAddress();
    await token.mint(k.address, USDT(10));

    await expect(
      (controller.connect(outsider) as any).sweep([k.salt], [k.address], tokenAddr, 0),
    ).to.be.revertedWithCustomError(controller, "NotSweeper");
    await expect((controller.connect(outsider) as any).setMaster(outsider.address)).to.be.revertedWithCustomError(
      controller,
      "NotOwner",
    );

    await controller.sweep([k.salt], [k.address], tokenAddr, 0);
    const fwd = await ethers.getContractAt("Forwarder", k.address);
    await expect((fwd.connect(outsider) as any).transferToken(tokenAddr, outsider.address, 1)).to.be.revertedWithCustomError(
      fwd,
      "NotController",
    );
    await expect(fwd.initialize(outsider.address)).to.be.revertedWithCustomError(fwd, "AlreadyInitialized");
    await expect(impl.initialize(outsider.address)).to.be.revertedWithCustomError(impl, "AlreadyInitialized");
  });
});

describe("Tron script helpers", () => {
  it("envOr treats an empty value (as copied from .env.example) as unset", () => {
    process.env.__SPIKE_TEST_EMPTY = "";
    process.env.__SPIKE_TEST_SET = "TXYZ";
    expect(envOr("__SPIKE_TEST_EMPTY", "fallback")).to.equal("fallback");
    expect(envOr("__SPIKE_TEST_UNSET", "fallback")).to.equal("fallback");
    expect(envOr("__SPIKE_TEST_SET", "fallback")).to.equal("TXYZ");
    delete process.env.__SPIKE_TEST_EMPTY;
    delete process.env.__SPIKE_TEST_SET;
  });

  it("energyLine reports bandwidth paid by burning TRX, not just staked/free bandwidth", () => {
    const line = energyLine("x", { receipt: { energy_usage_total: 1000, energy_fee: 210000, net_fee: 345000, result: "SUCCESS" } });
    expect(line).to.equal(
      "x: energy 1000, bandwidth 0 (staked/free) + 0.345 TRX burned for bandwidth, TRX burned total 0.555, result SUCCESS, tx ?",
    );
  });
});
