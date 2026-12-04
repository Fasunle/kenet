/**
 * Step 2: compute N child addresses OFF-CHAIN (nothing deployed yet) and send test USDT to each.
 * This is the "deposit arrives before the contract exists" case.
 *
 *   npm run tron:fund            # 10 children, 25 USDT each
 *   CHILDREN=3 AMOUNT=5 npm run tron:fund
 */
import { predictTronAddress, saltFor } from "../../src/address";
import { call, client, energyLine, envOr, evm20, loadDeployments, saveDeployments, send, tokenBalance } from "./common";

const TENANT = envOr("TENANT_ID", "bullafric-spike");

async function main() {
  const tw = client();
  const d = loadDeployments();
  const n = Number(envOr("CHILDREN", "10"));
  const amount = BigInt(Math.round(Number(envOr("AMOUNT", "25")) * 1e6));

  const children = Array.from({ length: n }, (_, index) => {
    const salt = saltFor(TENANT, index);
    return { index, salt, address: predictTronAddress(d.controller, salt, d.implementation) };
  });

  console.log(`Funding ${n} undeployed child addresses with ${Number(amount) / 1e6} USDT each:`);
  for (const c of children) {
    // Re-run safety: if a previous run timed out mid-way, don't fund the same child twice.
    if ((await tokenBalance(tw, d.token, c.address)) >= amount) {
      console.log(`  #${c.index} ${c.address}  already holds >= ${Number(amount) / 1e6} USDT, skipping`);
      continue;
    }
    const info = await send(tw, d.token, "transfer(address,uint256)", ["address", "uint256"], [evm20(c.address), amount]);
    // Not tw.trx.getContract(): Tron keeps no contract metadata for CREATE2-created clones, so it
    // reports every forwarder as undeployed. The controller's own registry is the source of truth.
    const deployed = BigInt(await call(tw, d.controller, "forwarderOf(bytes32)", ["bytes32"], [c.salt])) !== 0n;
    console.log(
      `  #${c.index} ${c.address}  balance ${(await tokenBalance(tw, d.token, c.address)) / 1_000_000n} USDT, deployed: ${deployed ? "yes" : "no"}`,
    );
    console.log(`     ${energyLine("deposit tx", info)}`);
  }

  saveDeployments({ ...d, children });
  console.log("\nSaved children to deployments/nile.json. Next: npm run tron:sweep");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
