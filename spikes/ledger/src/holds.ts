/**
 * Spike 0.5.2: placing a hold (reserving funds for a withdrawal) under concurrency.
 * available = posted − sum(active holds). A hold is placed only if amount ≤ available.
 *
 * Strategies compared:
 *  - "row-lock":     READ COMMITTED + SELECT … FOR UPDATE on the account row. Holds queue on the lock.
 *  - "serializable": SERIALIZABLE, no explicit lock; Postgres aborts conflicting transactions (40001)
 *                    and we retry.
 *  - "unsafe":       READ COMMITTED, no lock. Negative control: shows the test can detect an overdraw.
 */
import { Pool, PoolClient } from "pg";

export type Strategy = "row-lock" | "serializable" | "unsafe";
export type HoldResult = { ok: boolean; reason?: "insufficient" | "retries-exhausted"; retries: number; ms: number };

export async function createAccount(pool: Pool, posted: bigint): Promise<number> {
  const res = await pool.query("INSERT INTO ledger_accounts (posted) VALUES ($1) RETURNING id", [posted.toString()]);
  return Number(res.rows[0].id);
}

export async function activeHeld(pool: Pool, accountId: number): Promise<bigint> {
  const res = await pool.query("SELECT coalesce(sum(amount), 0)::text AS s FROM holds WHERE account_id = $1 AND status = 'active'", [accountId]);
  return BigInt(res.rows[0].s);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One attempt inside an open transaction. `raceDelayMs` widens the gap between the balance check and the
 * insert, to stress every strategy the same way (and to make the unsafe control fail reliably).
 */
async function attempt(c: PoolClient, accountId: number, amount: bigint, lock: boolean, raceDelayMs: number): Promise<boolean> {
  const acct = await c.query(`SELECT posted::text AS posted FROM ledger_accounts WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [accountId]);
  if (acct.rowCount === 0) throw new Error(`No account ${accountId}`);
  const held = await c.query("SELECT coalesce(sum(amount), 0)::text AS s FROM holds WHERE account_id = $1 AND status = 'active'", [accountId]);
  const available = BigInt(acct.rows[0].posted) - BigInt(held.rows[0].s);
  if (raceDelayMs > 0) await sleep(raceDelayMs);
  if (amount > available) return false;
  await c.query("INSERT INTO holds (account_id, amount) VALUES ($1, $2)", [accountId, amount.toString()]);
  return true;
}

export async function placeHold(
  pool: Pool,
  accountId: number,
  amount: bigint,
  strategy: Strategy,
  opts: { raceDelayMs?: number; maxRetries?: number } = {},
): Promise<HoldResult> {
  const { raceDelayMs = 0, maxRetries = 50 } = opts;
  const start = performance.now();
  const isolation = strategy === "serializable" ? "SERIALIZABLE" : "READ COMMITTED";
  let retries = 0;
  const c = await pool.connect();
  try {
    for (;;) {
      try {
        await c.query(`BEGIN ISOLATION LEVEL ${isolation}`);
        const ok = await attempt(c, accountId, amount, strategy === "row-lock", raceDelayMs);
        await c.query(ok ? "COMMIT" : "ROLLBACK");
        return { ok, reason: ok ? undefined : "insufficient", retries, ms: performance.now() - start };
      } catch (e: any) {
        await c.query("ROLLBACK");
        // 40001 serialization_failure, 40P01 deadlock_detected: safe to retry the whole transaction.
        if ((e?.code === "40001" || e?.code === "40P01") && retries < maxRetries) {
          retries++;
          await sleep(Math.random() * 5 * Math.min(retries, 10)); // jittered backoff
          continue;
        }
        if (e?.code === "40001" || e?.code === "40P01") return { ok: false, reason: "retries-exhausted", retries, ms: performance.now() - start };
        throw e;
      }
    }
  } finally {
    c.release();
  }
}

/** Fires `n` holds of `amount` at one account all at once. */
export async function race(pool: Pool, accountId: number, n: number, amount: bigint, strategy: Strategy, opts: { raceDelayMs?: number; maxRetries?: number } = {}) {
  const start = performance.now();
  const results = await Promise.all(Array.from({ length: n }, () => placeHold(pool, accountId, amount, strategy, opts)));
  return { results, wallMs: performance.now() - start };
}
