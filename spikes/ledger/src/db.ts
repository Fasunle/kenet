/**
 * Spike 0.5: database helpers. A stand-in schema, not the Phase 1 migrations (task 1.B.1).
 */
import { Pool } from "pg";

export const DEFAULT_URL = "postgres://spike:spike@localhost:55432/ledger_spike";

/** A pool whose connections use `schema` as their search_path, so tests and benchmarks don't collide. */
export function createPool(schema: string, max = 20, url = process.env.LEDGER_DATABASE_URL || DEFAULT_URL): Pool {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`Invalid schema name: ${schema}`);
  return new Pool({ connectionString: url, max, options: `-c search_path=${schema}` });
}

export const SCHEMA_SQL = `
CREATE TABLE child_addresses (
  id            bigserial PRIMARY KEY,
  tenant_id     int         NOT NULL,
  idx           bigint      NOT NULL,
  salt          bytea       NOT NULL,
  evm_address   bytea       NOT NULL,
  tron_address  bytea       NOT NULL,   -- 20 bytes; the 0x41 prefix is implied
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Amounts are integers in base units (design rule 6).
CREATE TABLE ledger_accounts (
  id      bigserial PRIMARY KEY,
  posted  numeric(78,0) NOT NULL CHECK (posted >= 0)
);

CREATE TABLE holds (
  id          bigserial PRIMARY KEY,
  account_id  bigint        NOT NULL REFERENCES ledger_accounts(id),
  amount      numeric(78,0) NOT NULL CHECK (amount > 0),
  status      text          NOT NULL DEFAULT 'active',
  created_at  timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX holds_account_active ON holds (account_id) WHERE status = 'active';
`;

/** Unique indexes for child_addresses. Separate so a bulk load can build them after COPY (faster). */
export const ADDRESS_INDEXES_SQL = `
CREATE UNIQUE INDEX IF NOT EXISTS child_addresses_tenant_idx ON child_addresses (tenant_id, idx);
CREATE UNIQUE INDEX IF NOT EXISTS child_addresses_salt ON child_addresses (salt);
CREATE UNIQUE INDEX IF NOT EXISTS child_addresses_evm ON child_addresses (evm_address);
CREATE UNIQUE INDEX IF NOT EXISTS child_addresses_tron ON child_addresses (tron_address);
`;

/** Drops and recreates `schema` with the spike tables. Pass `withAddressIndexes = false` before a bulk load. */
export async function resetSchema(pool: Pool, schema: string, withAddressIndexes = true): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema};`);
  await pool.query(SCHEMA_SQL);
  if (withAddressIndexes) await pool.query(ADDRESS_INDEXES_SQL);
}

export async function dropSchema(pool: Pool, schema: string): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
}
