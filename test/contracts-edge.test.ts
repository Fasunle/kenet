import { expect } from "chai";
import { ethers } from "hardhat";
import { predictEvmAddress, saltFor } from "../src/address";

const TENANT = "bullafric-internal";
const TRANSFER_FAILED = ethers.id("TransferFailed()").slice(0, 10);

async function setup() {
  const [owner, outsider, master, newMaster] = await ethers.getSigners();
  const impl = await (await ethers.getContractFactory("Forwarder")).deploy();
  const controller = await (await ethers.getContractFactory("SweepController")).deploy(await impl.getAddress(), master.address);
  const controllerAddr = await controller.getAddress();
  const implAddr = await impl.getAddress();
  const child = (i: number) => {
    const salt = saltFor(TENANT, i);
    return { salt, address: predictEvmAddress(controllerAddr, salt, implAddr) };
  };
  return { owner, outsider, master, newMaster, impl, controller, child };
}

describe("Forwarder balance-delta check (tokens that lie)", () => {
  for (const [mode, what] of [
    [0, "reports success but moves nothing"],
    [1, "moves only half"],
    [2, "credits the sender instead of debiting"],
  ] as const) {
    it(`rejects a token that ${what}; the child keeps its funds`, async () => {
      const { controller, master, child } = await setup();
      const token = await (await ethers.getContractFactory("MisbehavingToken")).deploy();
      await token.setMode(mode);
      const k = child(0);
      await token.mint(k.address, 1_000_000n);
      await expect(controller.sweep([k.salt], [k.address], await token.getAddress(), 0))
        .to.emit(controller, "SweepFailed")
        .withArgs(k.salt, k.address, await token.getAddress(), TRANSFER_FAILED);
      expect(await token.balanceOf(master.address)).to.equal(0n);
      expect(await token.balanceOf(k.address)).to.equal(1_000_000n);
    });
  }
});

describe("SweepController admin and input checks", () => {
  it("owner can grant and revoke sweepers; others cannot", async () => {
    const { controller, outsider, child } = await setup();
    const token = await (await ethers.getContractFactory("MockToken")).deploy("Mock USD", "MUSD");
    const k = child(0);
    await token.mint(k.address, 5n);
    const sweepAs = (s: any) => (controller.connect(s) as any).sweep([k.salt], [k.address], token.getAddress(), 0);

    await expect((controller.connect(outsider) as any).setSweeper(outsider.address, true)).to.be.revertedWithCustomError(controller, "NotOwner");
    await expect(controller.setSweeper(outsider.address, true)).to.emit(controller, "SweeperSet").withArgs(outsider.address, true);
    await expect(sweepAs(outsider)).to.emit(controller, "Swept");
    await controller.setSweeper(outsider.address, false);
    await expect(sweepAs(outsider)).to.be.revertedWithCustomError(controller, "NotSweeper");
  });

  it("setMaster redirects later sweeps to the new master", async () => {
    const { controller, master, newMaster, child } = await setup();
    const token = await (await ethers.getContractFactory("MockToken")).deploy("Mock USD", "MUSD");
    const k = child(0);
    await token.mint(k.address, 7n);
    await expect(controller.setMaster(newMaster.address)).to.emit(controller, "MasterSet").withArgs(newMaster.address);
    await controller.sweep([k.salt], [k.address], await token.getAddress(), 0);
    expect(await token.balanceOf(newMaster.address)).to.equal(7n);
    expect(await token.balanceOf(master.address)).to.equal(0n);
  });

  it("rejects mismatched salts/expected arrays in sweep and deploy", async () => {
    const { controller, child } = await setup();
    const k = child(0);
    await expect(controller.sweep([k.salt], [], ethers.ZeroAddress, 0)).to.be.revertedWithCustomError(controller, "LengthMismatch");
    await expect(controller.deploy([k.salt], [])).to.be.revertedWithCustomError(controller, "LengthMismatch");
  });

  it("deploy() skips children that already exist and reverts on a wrong prediction", async () => {
    const { controller, child } = await setup();
    const k = child(0);
    await expect(controller.deploy([k.salt], [k.address])).to.emit(controller, "ForwarderDeployed");
    await expect(controller.deploy([k.salt], [k.address])).to.not.emit(controller, "ForwarderDeployed");
    const k1 = child(1);
    await expect(controller.deploy([k1.salt], [child(2).address]))
      .to.be.revertedWithCustomError(controller, "AddressMismatch")
      .withArgs(k1.salt, child(2).address, k1.address);
  });

  it("skips a deployed child with a zero balance", async () => {
    const { controller, child } = await setup();
    const token = await (await ethers.getContractFactory("MockToken")).deploy("Mock USD", "MUSD");
    const k = child(0);
    await controller.deploy([k.salt], [k.address]);
    await expect(controller.sweep([k.salt], [k.address], await token.getAddress(), 0))
      .to.emit(controller, "SweepSkipped")
      .withArgs(k.salt, k.address, 0);
  });
});

describe("Clones", () => {
  it("reverts with CloneFailed on a CREATE2 collision (same implementation and salt)", async () => {
    const harness = await (await ethers.getContractFactory("ClonesHarness")).deploy();
    const impl = await (await ethers.getContractFactory("Forwarder")).deploy();
    const salt = saltFor(TENANT, 0);
    await harness.clone(await impl.getAddress(), salt);
    await expect(harness.clone(await impl.getAddress(), salt)).to.be.revertedWithCustomError(harness, "CloneFailed");
  });
});
