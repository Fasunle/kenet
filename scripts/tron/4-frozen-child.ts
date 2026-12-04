/**
 * Step 4 (optional): does one failing child sink a batch on TVM?
 * Deploys a FreezableToken mock (issuer-blacklist stand-in), mints to 3 fresh undeployed
 * children, freezes the middle one, then sweeps all 3 in one tx.
 * Expected: deployed 3, swept 2, failed 1 (SweepFailed), tx SUCCESS, frozen child keeps its balance.
 *
 *   npm run tron:frozen
 *
 * Uses the controller from deployments/nile.json. Minting is free on the mock, so no USDT is spent.
 */
import { predictTronAddress, saltFor } from "../../src/address";
import { client, decodeLogs, deploy, energyLine, envOr, evm20, loadDeployments, send, tokenBalance } from "./common";

async function main() {
  const tw = client();
  const d = loadDeployments();
  const tenant = `${envOr("TENANT_ID", "bullafric-spike")}-frozen-${Date.now()}`; // fresh salts every run
  const amount = 10_000_000n; // 10 tokens (6 decimals)

  const token = await deploy(tw, "FreezableToken");
  const kids = [0, 1, 2].map((index) => {
    const salt = saltFor(tenant, index);
    return { index, salt, address: predictTronAddress(d.controller, salt, d.implementation) };
  });

  for (const k of kids) await send(tw, token, "mint(address,uint256)", ["address", "uint256"], [evm20(k.address), amount]);
  const frozen = kids[1];
  await send(tw, token, "setFrozen(address,bool)", ["address", "bool"], [evm20(frozen.address), true]);
  console.log(`Minted 10 to each of 3 undeployed children; froze #1 ${frozen.address}`);

  const before = await tokenBalance(tw, token, d.master);
  const info = await send(
    tw,
    d.controller,
    "sweep(bytes32[],address[],address,uint256)",
    ["bytes32[]", "address[]", "address", "uint256"],
    [kids.map((k) => k.salt), kids.map((k) => evm20(k.address)), evm20(token), 1n],
  );
  console.log(`\n${energyLine("Sweep 3 children, 1 frozen", info)}`);

  const events = decodeLogs(info);
  const count = (n: string) => events.filter((e) => e.name === n).length;
  console.log(`  deployed ${count("ForwarderDeployed")}, swept ${count("Swept")}, skipped ${count("SweepSkipped")}, failed ${count("SweepFailed")}`);
  for (const e of events.filter((e) => e.name === "SweepFailed")) {
    const reason = String(e.args.reason);
    // Error(string) = 0x08c379a0; decode the revert string if present.
    let text = reason;
    // Forwarder uses a low-level token call, so the token's own revert reason is not passed up.
    if (reason === "0x90b8ec18") text = "Forwarder.TransferFailed() (token reason not propagated)";
    else if (reason.startsWith("0x08c379a0")) {
      const { AbiCoder } = await import("ethers");
      text = `Error("${AbiCoder.defaultAbiCoder().decode(["string"], "0x" + reason.slice(10))[0]}")`;
    }
    console.log(`  SweepFailed forwarder ${e.args.forwarder}: ${text}`);
  }

  const received = (await tokenBalance(tw, token, d.master)) - before;
  const frozenLeft = await tokenBalance(tw, token, frozen.address);
  console.log(`  master received ${received / 1_000_000n}, frozen child still holds ${frozenLeft / 1_000_000n}`);

  const pass =
    info.receipt?.result === "SUCCESS" &&
    count("ForwarderDeployed") === 3 &&
    count("Swept") === 2 &&
    count("SweepFailed") === 1 &&
    received === 2n * amount &&
    frozenLeft === amount;
  console.log(pass ? "\nPASS: a failing child does not revert the batch on TVM." : "\nFAIL: see output above.");
  if (!pass) process.exit(3);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
