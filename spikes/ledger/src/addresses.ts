/**
 * Spike 0.5: fast child-address rows for bulk issuance.
 * Same formulas as src/address.ts (saltFor, predictEvmAddress, predictTronAddressHex), but on bytes
 * with the clone init-code hash computed once per controller. A test checks they agree.
 */
import { keccak_256 } from "@noble/hashes/sha3";
import { Pool } from "pg";
import { from as copyFrom } from "pg-copy-streams";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { cloneInitCodeHash, to20 } from "../../../src/address";

export type ChildRow = { tenantId: number; idx: bigint; salt: Buffer; evm: Buffer; tron: Buffer };

const hex = (h: string) => Buffer.from(h.replace(/^0x/, ""), "hex");

/** Builds rows for one controller deployment (one EVM and one Tron controller). */
export function addressFactory(tenantKey: string, evm: { controller: string; implementation: string }, tron: { controller: string; implementation: string }) {
  const evmPrefix = Buffer.concat([Buffer.from([0xff]), hex(to20(evm.controller))]);
  const evmCodeHash = hex(cloneInitCodeHash(evm.implementation));
  const tronPrefix = Buffer.concat([Buffer.from([0x41]), hex(to20(tron.controller))]);
  const tronCodeHash = hex(cloneInitCodeHash(tron.implementation));

  // abi.encode(string tenantKey, uint256 idx): head (offset 0x40, idx), then length and padded bytes.
  const keyBytes = Buffer.from(tenantKey, "utf8");
  const paddedLen = Math.ceil(keyBytes.length / 32) * 32;
  const template = Buffer.alloc(32 * 3 + paddedLen);
  template.writeUInt8(0x40, 31);
  template.writeUInt32BE(keyBytes.length, 92);
  keyBytes.copy(template, 96);

  const create2 = (prefix: Buffer, salt: Buffer, codeHash: Buffer) =>
    Buffer.from(keccak_256(Buffer.concat([prefix, salt, codeHash]))).subarray(12);

  return (tenantId: number, idx: bigint): ChildRow => {
    const enc = Buffer.from(template);
    enc.writeBigUInt64BE(idx, 56); // low 8 bytes of the uint256 word at offset 32
    const salt = Buffer.from(keccak_256(enc));
    return { tenantId, idx, salt, evm: create2(evmPrefix, salt, evmCodeHash), tron: create2(tronPrefix, salt, tronCodeHash) };
  };
}

const bytea = (b: Buffer) => "\\\\x" + b.toString("hex");

/** Bulk-loads rows with COPY. `rows` can be any (async) iterable, so 10M rows never sit in memory. */
export async function copyRows(pool: Pool, rows: Iterable<ChildRow> | AsyncIterable<ChildRow>): Promise<void> {
  const client = await pool.connect();
  try {
    const sink = client.query(copyFrom("COPY child_addresses (tenant_id, idx, salt, evm_address, tron_address) FROM STDIN"));
    const lines = Readable.from(
      (async function* () {
        for await (const r of rows) yield `${r.tenantId}\t${r.idx}\t${bytea(r.salt)}\t${bytea(r.evm)}\t${bytea(r.tron)}\n`;
      })(),
    );
    await pipeline(lines, sink);
  } finally {
    client.release();
  }
}

/** API-style issuance of one address. */
export async function insertOne(pool: Pool, r: ChildRow): Promise<number> {
  const res = await pool.query(
    "INSERT INTO child_addresses (tenant_id, idx, salt, evm_address, tron_address) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [r.tenantId, r.idx.toString(), r.salt, r.evm, r.tron],
  );
  return Number(res.rows[0].id);
}

/** API-style batch issuance (one statement, any size up to the API maximum of 10,000). */
export async function insertBatch(pool: Pool, rows: ChildRow[]): Promise<number> {
  const res = await pool.query(
    `INSERT INTO child_addresses (tenant_id, idx, salt, evm_address, tron_address)
     SELECT * FROM unnest($1::int[], $2::bigint[], $3::bytea[], $4::bytea[], $5::bytea[])`,
    [rows.map((r) => r.tenantId), rows.map((r) => r.idx.toString()), rows.map((r) => r.salt), rows.map((r) => r.evm), rows.map((r) => r.tron)],
  );
  return res.rowCount ?? 0;
}

export async function findByTron(pool: Pool, tron: Buffer) {
  const res = await pool.query("SELECT id, tenant_id, idx FROM child_addresses WHERE tron_address = $1", [tron]);
  return res.rows[0] ?? null;
}

export async function findByTenantIdx(pool: Pool, tenantId: number, idx: bigint) {
  const res = await pool.query("SELECT id, tron_address FROM child_addresses WHERE tenant_id = $1 AND idx = $2", [tenantId, idx.toString()]);
  return res.rows[0] ?? null;
}

/** Matches a block's Transfer recipients against our addresses. Returns the ones that are ours. */
export async function matchRecipients(pool: Pool, recipients: Buffer[]): Promise<Buffer[]> {
  const res = await pool.query("SELECT tron_address FROM child_addresses WHERE tron_address = ANY($1::bytea[])", [recipients]);
  return res.rows.map((r) => r.tron_address as Buffer);
}
