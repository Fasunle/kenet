import "dotenv/config";
import fs from "fs";
import path from "path";
import { TronWeb } from "tronweb";
import { AbiCoder, Interface } from "ethers";
import { to20, tronHex41ToBase58 } from "../../src/address";

/**
 * Reads an env var, treating "" like unset. `.env.example` ships keys with empty values
 * (e.g. `MASTER_ADDRESS=`), and `process.env.X ?? fallback` would keep the empty string.
 */
export function envOr(name: string, fallback: string): string {
  const v = process.env[name]?.trim();
  return v ? v : fallback;
}

export const FEE_LIMIT_SUN = Number(envOr("FEE_LIMIT_SUN", "1500000000")); // 1,500 TRX ceiling per tx
const DEPLOYMENTS_FILE = path.join(__dirname, "../../deployments/nile.json");

export function client(): TronWeb {
  const privateKey = envOr("NILE_PRIVATE_KEY", "");
  if (!privateKey) throw new Error("Set NILE_PRIVATE_KEY in .env (relayer account, Nile testnet only)");
  return new TronWeb({
    fullHost: envOr("TRON_FULL_HOST", "https://nile.trongrid.io"),
    headers: envOr("TRONGRID_API_KEY", "") ? { "TRON-PRO-API-KEY": envOr("TRONGRID_API_KEY", "") } : undefined,
    privateKey,
  });
}

/** Reads ABI + bytecode from Hardhat artifacts (run `npm run compile` first). */
export type ContractName = "Forwarder" | "SweepController" | "TronUsdtLike" | "FreezableToken";

export function artifact(name: ContractName) {
  const file =
    name === "TronUsdtLike" || name === "FreezableToken"
      ? `artifacts/contracts/mocks/MockTokens.sol/${name}.json`
      : `artifacts/contracts/${name}.sol/${name}.json`;
  const json = JSON.parse(fs.readFileSync(path.join(__dirname, "../..", file), "utf8"));
  return { abi: json.abi, bytecode: json.bytecode as string, iface: new Interface(json.abi) };
}

export type Deployments = {
  relayer: string;
  master: string;
  implementation: string;
  controller: string;
  token: string;
  tokenIsMock: boolean;
  children?: { index: number; salt: string; address: string }[];
};

/** `file` is for tests; scripts use the default deployments/nile.json. */
export function loadDeployments(file = DEPLOYMENTS_FILE): Deployments {
  if (!fs.existsSync(file)) throw new Error("No deployments/nile.json yet. Run `npm run tron:deploy` first.");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function saveDeployments(d: Deployments, file = DEPLOYMENTS_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
}

/** ABI-encodes args with ethers. Tron addresses are converted to their 20-byte form. */
export function encode(types: string[], values: unknown[]): string {
  return AbiCoder.defaultAbiCoder().encode(types, values);
}
export const evm20 = to20;

export async function deploy(tw: TronWeb, name: ContractName, types: string[] = [], values: unknown[] = []) {
  const { abi, bytecode } = artifact(name);
  const tx = await tw.transactionBuilder.createSmartContract(
    {
      abi,
      bytecode: bytecode.replace(/^0x/, ""),
      feeLimit: FEE_LIMIT_SUN,
      callValue: 0,
      userFeePercentage: 100, // caller (our relayer) pays all Energy; see spec section 5
      originEnergyLimit: 10_000_000,
      rawParameter: types.length ? encode(types, values) : undefined,
      name,
    } as any,
    tw.defaultAddress.hex as string,
  );
  const signed = await tw.trx.sign(tx);
  const res: any = await tw.trx.sendRawTransaction(signed);
  if (!res.result) throw new Error(`Deploy ${name} rejected: ${JSON.stringify(res)}`);
  const info = await waitForInfo(tw, signed.txID);
  if (info.receipt?.result !== "SUCCESS") throw new Error(`Deploy ${name} failed: ${JSON.stringify(info.receipt)}`);
  const address = tronHex41ToBase58((signed as any).contract_address);
  console.log(`  ${name} deployed at ${address}  (energy ${info.receipt?.energy_usage_total ?? 0}, tx ${signed.txID})`);
  return address;
}

/** Sends a state-changing call with pre-encoded parameters and waits for the receipt. */
export async function send(tw: TronWeb, contract: string, signature: string, types: string[], values: unknown[]) {
  const { transaction, result } = (await tw.transactionBuilder.triggerSmartContract(
    contract,
    signature,
    { feeLimit: FEE_LIMIT_SUN, callValue: 0, rawParameter: encode(types, values) } as any,
    [],
    tw.defaultAddress.hex as string,
  )) as any;
  if (!result?.result) throw new Error(`Build ${signature} failed: ${JSON.stringify(result)}`);
  const signed = await tw.trx.sign(transaction);
  const res: any = await tw.trx.sendRawTransaction(signed);
  if (!res.result) throw new Error(`${signature} rejected: ${JSON.stringify(res)}`);
  return waitForInfo(tw, signed.txID);
}

/** Read-only call. Returns the raw hex result. */
export async function call(tw: TronWeb, contract: string, signature: string, types: string[], values: unknown[]) {
  const r: any = await tw.transactionBuilder.triggerConstantContract(
    contract,
    signature,
    { rawParameter: encode(types, values) } as any,
    [],
    tw.defaultAddress.hex as string,
  );
  // A simulated revert can still report result.result = true; check the inner code too.
  if (r?.transaction?.ret?.[0]?.ret === "REVERT") throw new Error(`${signature} reverted in simulation`);
  return "0x" + (r.constant_result?.[0] ?? "");
}

export async function tokenBalance(tw: TronWeb, token: string, holder: string): Promise<bigint> {
  const hex = await call(tw, token, "balanceOf(address)", ["address"], [evm20(holder)]);
  return BigInt(hex === "0x" ? 0 : hex);
}

export async function waitForInfo(tw: TronWeb, txid: string, timeoutMs = 180_000, pollMs = 3000): Promise<any> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    // The tx is already broadcast here; a transient network error (seen on Nile: DNS ENOTFOUND)
    // must not abort the script, or a re-run may repeat work. Keep polling until the timeout.
    const info: any = await tw.trx.getTransactionInfo(txid).catch((e: any) => {
      console.warn(`  (retrying receipt for ${txid}: ${e?.code ?? e?.message ?? e})`);
      return null;
    });
    if (info && info.id) return info;
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error(`Timed out waiting for ${txid}`);
}

/** Decodes SweepController events from a Tron transaction info's logs. */
export function decodeLogs(info: any) {
  const { iface } = artifact("SweepController");
  const out: { name: string; args: Record<string, unknown> }[] = [];
  for (const log of info.log ?? []) {
    try {
      const parsed = iface.parseLog({ topics: log.topics.map((t: string) => "0x" + t), data: "0x" + (log.data ?? "") });
      if (!parsed) continue;
      const args: Record<string, unknown> = {};
      parsed.fragment.inputs.forEach((input, i) => {
        const v = parsed.args[i];
        args[input.name] = input.type === "address" ? tronHex41ToBase58("41" + String(v).slice(2).toLowerCase()) : v;
      });
      out.push({ name: parsed.name, args });
    } catch {
      /* not ours (e.g. token Transfer events) */
    }
  }
  return out;
}

/**
 * Decodes SweepController revert data (Tron `contractResult[0]`, hex with or without 0x).
 * AddressMismatch addresses are shown in Tron base58 so `actual` can be compared with the prediction.
 */
export function decodeRevert(data: string | undefined): string {
  const hex = "0x" + (data ?? "").replace(/^0x/, "");
  if (hex === "0x") return "(no revert data)";
  try {
    const err = artifact("SweepController").iface.parseError(hex);
    if (!err) return `unknown revert ${hex}`;
    if (err.name === "AddressMismatch") {
      const [salt, expected, actual] = err.args as unknown as [string, string, string];
      const b58 = (a: string) => tronHex41ToBase58("41" + a.slice(2).toLowerCase());
      return `AddressMismatch(salt ${salt}, expected ${b58(expected)}, actual ${b58(actual)})`;
    }
    return `${err.name}(${err.args.map(String).join(", ")})`;
  } catch {
    return `unknown revert ${hex}`;
  }
}

/**
 * One-line resource summary. Bandwidth is reported both ways because when the account's free/staked
 * bandwidth runs out, Tron burns TRX instead and `net_usage` is 0 while `net_fee` carries the cost.
 */
export function energyLine(label: string, info: any) {
  const r = info.receipt ?? {};
  const energy = r.energy_usage_total ?? 0;
  const burnedTrx = ((r.energy_fee ?? 0) + (r.net_fee ?? 0)) / 1e6;
  const bandwidth = `bandwidth ${r.net_usage ?? 0} (staked/free) + ${(r.net_fee ?? 0) / 1e6} TRX burned for bandwidth`;
  return `${label}: energy ${energy}, ${bandwidth}, TRX burned total ${burnedTrx}, result ${r.result ?? "?"}, tx ${info.id ?? "?"}`;
}
