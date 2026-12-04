# Spike 0.5: Ledger under load

**Result: pass.**
- **10M addresses:** Postgres handles 10 million child addresses comfortably.
- **Concurrent withdrawals:** 100 parallel withdrawals on one balance never overdrew it.
- **Recommendation: row locks** (`SELECT … FOR UPDATE` on the account row), not SERIALIZABLE.
  Task 1.B.3 builds on this choice, so it needs owner approval.

Code: `spikes/ledger/` (how to run: `spikes/ledger/README.md`). Raw numbers: `spikes/ledger/results/*.json`.
Environment: Postgres 16.16 in Docker with default settings (128 MB shared buffers), on a laptop with
16 CPUs and ~8 GB of memory for Docker. Treat the numbers as relative; production RDS will differ.

## 0.5.2: 100 parallel withdrawals on one balance

**Setup:** balance 1,000; 100 simultaneous holds of 30 each, so at most 33 can fit. Five rounds per
configuration, at pool sizes 20 and 80. Available balance = `posted − sum(active holds)`, in
`NUMERIC(78,0)` / `bigint`.

| Strategy | Overdrawn rounds | Successes (max 33) | Retries per round, pool 20 / 80 | Wall time per 100, pool 20 / 80 |
| --- | --- | --- | --- | --- |
| **Row lock** (READ COMMITTED + `FOR UPDATE`) | **0 of 20** | 33 | **0 / 0** | 200 / 244 ms |
| **SERIALIZABLE** (retry on 40001) | **0 of 20** | 33 | 239 / 1,077 | 247 / 784 ms |
| Unsafe control (no lock) | **20 of 20** | 41–80 | 0 | 49 / 52 ms |

**100 withdrawals on 100 different accounts** (no real conflicts):

| Strategy | Retries per round, pool 20 / 80 | Wall time, pool 20 / 80 |
| --- | --- | --- |
| Row lock | **0 / 0** | 57 / 60 ms (same as unsafe) |
| SERIALIZABLE | 214 / 678 | 293 / 632 ms |

What this shows:

- **Both safe strategies are correct.** Neither ever overdrew. The unsafe control overdrew in every
  hot-account round, so the test really does detect the bug. With an extra 5 ms gap between check and
  insert, both safe strategies still held.
- **SERIALIZABLE aborts transactions that don't really conflict.** Even when every withdrawal hit a
  different account, it caused hundreds of aborts and retries per round. Postgres's conflict detection
  locks more broadly than the rows actually touched. On small tables, which is the likely cause here, it
  can cover the whole table. Retries grow with concurrency (1,077 per round at pool 80), which wastes
  database work exactly when load is highest.
- **Row locks only make real conflicts wait.** Independent accounts run in parallel at the same speed as
  no locking at all. A single hot account processes one hold at a time, about 2 ms each here, so roughly
  500 holds per second per account on this laptop.

### Recommendation for 1.B.3 (needs approval)

- **Use row locks.** `placeHold` takes `SELECT … FOR UPDATE` on the account row in READ COMMITTED, checks
  the available balance, then inserts the hold, all in one short transaction.
- **Multi-account journals** lock their accounts in ascending id order, to avoid deadlocks.
- **Keep retries for deadlocks** (40P01) as a safety net. The spike code already does this.
- **Watch hot accounts.** A tenant's master or treasury account is a serialization point. If one ever
  needs more than a few hundred holds per second, split it into sub-accounts. Not needed for the
  Bullafric pilot.

## 0.5.1: 10 million child addresses

**Setup:** 10,000,000 rows across 10 tenants. Each row has `tenant_id, idx, salt, evm_address,
tron_address`, with unique indexes on `(tenant_id, idx)`, `salt`, `evm_address` and `tron_address`.
Addresses use the same formula as `src/address.ts` (a test checks they agree). The benchmark ran inside
the Docker network, the production-like path (see "Things that affect the plan" below).

| Measure | Result |
| --- | --- |
| Address calculation (Node, one core) | 34,161 per second |
| Bulk load with `COPY`, 10M rows | 1,137 s (8,795 rows/s); indexes then built in 42 s |
| Storage | **3.2 GB**: 1,347 MB table + 1,853 MB indexes (~320 bytes per address) |
| Issue one address (API path), on the 10M table | p50 **1.3 ms**, p99 3.5 ms |
| Issue a batch of 10,000 (API maximum) | p50 1.1 s, max 1.4 s |
| Look up by Tron address | p50 **0.32 ms**, p99 0.66 ms |
| Look up by `(tenant, idx)` | p50 0.32 ms, p99 0.67 ms |
| Concurrent lookups, 20 connections | 5,215 per second |
| Match one block's 500 Transfer recipients (5 ours) | p50 **3.8 ms**, p99 6.8 ms |

What this shows:

- **Issuance is a cheap database insert**, as the design intends: about 1 ms per address, about 1 s per
  10,000 batch.
- **Lookups and matching stay fast at 10M rows.** Matching a 500-recipient block takes under 7 ms at p99,
  far inside spike 0.2.2's "under 1 s from block arrival" target. Postgres alone could do the matching;
  spike 0.2 can still compare Redis or in-memory sets for headroom.
- **Storage is about 320 bytes per address, mostly indexes.** The `salt` index is probably redundant:
  the salt is derived from `(tenant, idx)`, which is already unique. Dropping it, or not storing the salt
  at all because it can be recalculated, would save roughly a quarter of the index space. That's a
  decision for 1.B.1.
- **Bulk loading at ~8,800 rows/s is slow, but it doesn't matter.** Addresses are issued on demand, not
  in bulk. A one-off migration of 10M rows takes about 20 minutes. The bottleneck wasn't address
  calculation (34k/s); I didn't profile further.

## Things that affect the plan

1. **Locking strategy:** row locks (above). This is the decision 1.B.3 depends on.
2. **`child_addresses` storage:** about 3.2 GB per 10M addresses with four unique indexes; consider
   dropping the redundant `salt` index (1.B.1).
3. **Docker Desktop on Windows adds ~40 ms to requests over ~16 KB.** That's the port proxy, not
   Postgres: the same 500-address match takes 44 ms through it and 1.1 ms inside the Docker network
   (`spikes/ledger/bench/match-size.ts`). The local dev stack (1.A.3) should run services inside the
   Docker network, or benchmarks will mislead.
