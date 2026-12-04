/**
 * Step 1: deploy the Forwarder implementation and the SweepController on Nile.
 * If USDT_ADDRESS is not set, also deploys a TronUsdtLike mock token and mints to the relayer.
 *
 *   npm run tron:deploy
 */
import { predictTronAddress, saltFor } from "../../src/address";
import { client, decodeRevert, deploy, energyLine, envOr, evm20, saveDeployments, send } from "./common";

async function main() {
  const tw = client();
  const relayer = tw.defaultAddress.base58 as string;
  const master = envOr("MASTER_ADDRESS", relayer);
  console.log(`Relayer ${relayer}\nMaster  ${master}${master === relayer ? "  (same as relayer; set MASTER_ADDRESS to separate)" : ""}`);

  const implementation = await deploy(tw, "Forwarder");
  const controller = await deploy(tw, "SweepController", ["address", "address"], [evm20(implementation), evm20(master)]);

  let token = envOr("USDT_ADDRESS", "");
  const tokenIsMock = !token;
  if (tokenIsMock) {
    token = await deploy(tw, "TronUsdtLike");
    await send(tw, token, "mint(address,uint256)", ["address", "uint256"], [evm20(relayer), 1_000_000n * 1_000_000n]);
    console.log("  Minted 1,000,000 mock USDT to the relayer");
  }

  // Canary: deploy one empty child and check it lands where src/address.ts predicts,
  // BEFORE any funds are sent to predicted addresses. A wrong formula reverts here with
  // AddressMismatch and costs only a little Energy.
  const canarySalt = saltFor("canary", 0);
  const predicted = predictTronAddress(controller, canarySalt, implementation);
  const info = await send(tw, controller, "deploy(bytes32[],address[])", ["bytes32[]", "address[]"], [[canarySalt], [evm20(predicted)]]);
  if (info.receipt?.result !== "SUCCESS") {
    console.error(`\nCANARY FAILED: clone did not land at ${predicted}. receipt: ${info.receipt?.result}`);
    console.error(`  contractResult: ${info.contractResult?.[0] ?? "(none)"}`);
    console.error(`  decoded: ${decodeRevert(info.contractResult?.[0])}`);
    console.error(`  controller ${controller}, implementation ${implementation}, salt ${canarySalt}`);
    console.error("Do NOT run tron:fund. Decode the AddressMismatch revert data and fix predictTronAddressHex in src/address.ts.");
    process.exit(2);
  }
  console.log(`  ${energyLine("Canary deploy (1 empty child)", info)}`);
  console.log(`  Address formula verified on TVM: ${predicted}`);

  saveDeployments({ relayer, master, implementation, controller, token, tokenIsMock });
  console.log("\nSaved deployments/nile.json. Next: npm run tron:fund");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
