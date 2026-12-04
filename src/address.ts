/**
 * Off-chain child-address calculation for CREATE2 forwarders (EIP-1167 clones).
 *
 * Issuing a child address in production = compute it here and INSERT a row.
 * No key, no Turnkey call, no on-chain transaction.
 *
 *   EVM : address = last20( keccak256( 0xff ++ deployer ++ salt ++ keccak256(initCode) ) )
 *   Tron: address = 0x41 ++ last20( keccak256( 0x41 ++ deployer ++ salt ++ keccak256(initCode) ) )
 *
 * The Tron formula is the hypothesis this spike verifies on Nile: TVM replaces the 0xff
 * prefix with Tron's 0x41 address prefix. SweepController reverts with AddressMismatch if
 * the clone lands anywhere else, so a wrong formula can never lose funds silently.
 */
import { AbiCoder, concat, encodeBase58, decodeBase58, getAddress, getBytes, hexlify, keccak256, sha256, toBeHex, zeroPadValue } from "ethers";

const CLONE_PREFIX = "0x3d602d80600a3d3981f3363d3d373d3d3d363d73";
const CLONE_SUFFIX = "0x5af43d82803e903d91602b57fd5bf3";

/** 20-byte address as 0x-prefixed lowercase hex (accepts 0x..., 41..., or Tron base58). */
export function to20(addr: string): string {
  if (addr.startsWith("T")) return "0x" + tronBase58ToHex41(addr).slice(2);
  const h = addr.toLowerCase().replace(/^0x/, "");
  if (h.length === 42 && h.startsWith("41")) return "0x" + h.slice(2);
  if (h.length === 40) return "0x" + h;
  throw new Error(`Unrecognised address: ${addr}`);
}

export function cloneInitCodeHash(implementation: string): string {
  return keccak256(concat([CLONE_PREFIX, to20(implementation), CLONE_SUFFIX]));
}

/** Deterministic salt for a tenant's n-th child address. */
export function saltFor(tenantId: string, index: bigint | number): string {
  return keccak256(AbiCoder.defaultAbiCoder().encode(["string", "uint256"], [tenantId, BigInt(index)]));
}

export function predictEvmAddress(deployer: string, salt: string, implementation: string): string {
  const h = keccak256(concat(["0xff", to20(deployer), salt, cloneInitCodeHash(implementation)]));
  return getAddress("0x" + h.slice(-40));
}

/** Returns Tron hex form "41" + 40 hex chars. */
export function predictTronAddressHex(deployer: string, salt: string, implementation: string): string {
  const h = keccak256(concat(["0x41", to20(deployer), salt, cloneInitCodeHash(implementation)]));
  return "41" + h.slice(-40);
}

export function predictTronAddress(deployer: string, salt: string, implementation: string): string {
  return tronHex41ToBase58(predictTronAddressHex(deployer, salt, implementation));
}

/** "41..." (42 hex chars) -> "T..." base58check. */
export function tronHex41ToBase58(hex41: string): string {
  const payload = getBytes("0x" + hex41.replace(/^0x/, ""));
  if (payload.length !== 21 || payload[0] !== 0x41) throw new Error(`Not a Tron hex address: ${hex41}`);
  const checksum = getBytes(sha256(sha256(payload))).slice(0, 4);
  return encodeBase58(concat([payload, checksum]));
}

/** "T..." base58check -> "41..." (42 hex chars). Verifies the checksum. */
export function tronBase58ToHex41(b58: string): string {
  const raw = getBytes(zeroPadValue(toBeHex(decodeBase58(b58)), 25));
  const payload = raw.slice(0, 21);
  const checksum = raw.slice(21);
  const expected = getBytes(sha256(sha256(payload))).slice(0, 4);
  if (hexlify(checksum) !== hexlify(expected)) throw new Error(`Bad Tron checksum: ${b58}`);
  return hexlify(payload).slice(2);
}
