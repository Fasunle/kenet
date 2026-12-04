/**
 * Step 3: the relayer sweeps the funded children to the master.
 * First a single child (deploy + sweep), then the rest in one batch.
 * Prints Energy per transaction: the numbers the spike exists to measure.
 *
 *   npm run tron:sweep
 *
 * If this reverts with AddressMismatch, the Tron CREATE2 formula in src/address.ts is wrong:
 * no funds move, and the revert data shows the address TVM actually produced.
 */
import { client, decodeLogs, decodeRevert, energyLine, evm20, loadDeployments, send, tokenBalance } from "./common";

async function sweep(label: string, salts: string[], addresses: string[]) {
  const tw = client();
  const d = loadDeployments();
  const info = await send(
    tw,
    d.controller,
    "sweep(bytes32[],address[],address,uint256)",
    ["bytes32[]", "address[]", "address", "uint256"],
    [salts, addresses.map(evm20), evm20(d.token), 1n],
  );
  console.log(`\n${energyLine(label, info)}`);
  if (info.receipt?.result !== "SUCCESS") {
    console.log(`  Reverted. contractResult: ${info.contractResult?.[0] ?? "(none)"}`);
    console.log(`  decoded: ${decodeRevert(info.contractResult?.[0])}`);
    console.log("  If this is AddressMismatch, the Tron address formula needs correcting.");
    return info;
  }
  const events = decodeLogs(info);
  const count = (n: string) => events.filter((e) => e.name === n).length;
  console.log(`  deployed ${count("ForwarderDeployed")}, swept ${count("Swept")}, skipped ${count("SweepSkipped")}, failed ${count("SweepFailed")}`);
  if (salts.length > 0) {
    const perChild = Math.round((info.receipt?.energy_usage_total ?? 0) / salts.length);
    console.log(`  ~${perChild} energy per child in this batch`);
  }
  return info;
}

async function main() {
  const tw = client();
  const d = loadDeployments();
  const kids = d.children ?? [];
  if (kids.length === 0) throw new Error("No children. Run `npm run tron:fund` first.");

  const before = await tokenBalance(tw, d.token, d.master);

  // 1) One child alone. First run: deploy + sweep. Later runs: sweep only (see the "deployed" count).
  await sweep("Sweep 1 child", [kids[0].salt], [kids[0].address]);

  // 2) The rest in one batch.
  const rest = kids.slice(1);
  if (rest.length) {
    await sweep(
      `Sweep ${rest.length} children in one tx`,
      rest.map((k) => k.salt),
      rest.map((k) => k.address),
    );
  }

  const after = await tokenBalance(tw, d.token, d.master);
  console.log(`\nMaster received ${(after - before) / 1_000_000n} USDT`);
  for (const k of kids) {
    const bal = await tokenBalance(tw, d.token, k.address);
    if (bal !== 0n) console.log(`  child #${k.index} still holds ${bal} (check SweepFailed events)`);
  }
  console.log("\nRecord these numbers in the spike results (README > What to record). Re-fund and re-run to measure already-deployed sweeps.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
