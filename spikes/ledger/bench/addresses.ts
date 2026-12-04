/**
 * Spike 0.5.1 benchmark: 10M child addresses.
 *   npm run ledger:bench:addresses            (N=10000000)
 *   N=200000 npm run ledger:bench:addresses   (quick run)
 * Writes spikes/ledger/results/addresses.json.
 */
import fs from "fs";
import path from "path";
import { addressFactory, copyRows, findByTenantIdx, findByTron, insertBatch, insertOne, matchRecipients } from "../src/addresses";
import { ADDRESS_INDEXES_SQL, createPool, resetSchema } from "../src/db";
import { summary, timed } from "./stats";

const N = Number(process.env.N || 10_000_000);
const SCHEMA = "bench_addr";
const TENANTS = 10; // rows are spread over 10 tenants
const EVM = { controller: "0x" + "11".repeat(20), implementation: "0x" + "22".repeat(20) };
const TRON = { controller: "TF2CN9E2t9L4SJZVbfGKhH1wZdVCsNyeBr", implementation: "TSGHoLJNB8QTxfTJExfWQARHCPDMic3WMS" };
// One factory per tenant: the tenant key is part of every salt, so tenants never share an address.
const makers = Array.from({ length: TENANTS }, (_, t) => addressFactory(`bench-tenant-${t + 1}`, EVM, TRON));
const rowAt = (i: number) => makers[i % TENANTS]((i % TENANTS) + 1, BigInt(Math.floor(i / TENANTS)));
const rand = (n: number) => Math.floor(Math.random() * n);
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function main() {
  const pool = createPool(SCHEMA, 20);
  const out: Record<string, unknown> = { N, tenants: TENANTS, startedAt: new Date().toISOString() };

  // 1. Pure calculation throughput (no database).
  const CALC = 200_000;
  const t0 = performance.now();
  for (let i = 0; i < CALC; i++) rowAt(i);
  out.calcPerSec = Math.round(CALC / ((performance.now() - t0) / 1000));
  log(`address calculation: ${out.calcPerSec}/s`);

  // 2. Bulk load with COPY, then build indexes.
  await resetSchema(pool, SCHEMA, false);
  const [, copyMs] = await timed(() =>
    copyRows(pool, (function* () {
      for (let i = 0; i < N; i++) {
        if (i > 0 && i % 1_000_000 === 0) log(`  copied ${i / 1_000_000}M`);
        yield rowAt(i);
      }
    })()),
  );
  const [, indexMs] = await timed(() => pool.query(ADDRESS_INDEXES_SQL));
  await pool.query("VACUUM ANALYZE child_addresses");
  const size = (await pool.query(
    `SELECT pg_relation_size('child_addresses') AS heap, pg_indexes_size('child_addresses') AS idx, pg_total_relation_size('child_addresses') AS total`,
  )).rows[0];
  out.bulk = {
    copySeconds: +(copyMs / 1000).toFixed(1),
    rowsPerSec: Math.round(N / (copyMs / 1000)),
    indexBuildSeconds: +(indexMs / 1000).toFixed(1),
    heapMB: Math.round(size.heap / 2 ** 20),
    indexesMB: Math.round(size.idx / 2 ** 20),
    totalMB: Math.round(size.total / 2 ** 20),
  };
  log("bulk:", out.bulk);

  // 3. API-style issuance on the full table: single inserts, then 10,000-address batches.
  let next = N;
  const single: number[] = [];
  for (let i = 0; i < 1_000; i++) single.push((await timed(() => insertOne(pool, rowAt(next++))))[1]);
  out.insertOneMs = summary(single);
  const batch: number[] = [];
  for (let b = 0; b < 5; b++) {
    const rows = Array.from({ length: 10_000 }, () => rowAt(next++));
    batch.push((await timed(() => insertBatch(pool, rows)))[1]);
  }
  out.insertBatch10kMs = summary(batch);
  log("insertOne:", out.insertOneMs, "batch 10k:", out.insertBatch10kMs);

  // 4. Point lookups on the full table (one connection, sequential).
  const byTron: number[] = [];
  const byIdx: number[] = [];
  for (let i = 0; i < 10_000; i++) {
    const r = rowAt(rand(N));
    byTron.push((await timed(() => findByTron(pool, r.tron)))[1]);
    byIdx.push((await timed(() => findByTenantIdx(pool, r.tenantId, r.idx)))[1]);
  }
  out.lookupByTronMs = summary(byTron);
  out.lookupByTenantIdxMs = summary(byIdx);

  // 5. Concurrent lookup throughput (pool of 20).
  const LOOKUPS = 50_000;
  const [, concMs] = await timed(async () => {
    let i = 0;
    await Promise.all(Array.from({ length: 20 }, async () => {
      while (i++ < LOOKUPS) await findByTron(pool, rowAt(rand(N)).tron);
    }));
  });
  out.lookupsPerSecConcurrent20 = Math.round(LOOKUPS / (concMs / 1000));
  log("lookups:", out.lookupByTronMs, out.lookupByTenantIdxMs, `${out.lookupsPerSecConcurrent20}/s concurrent`);

  // 6. Block matching: 500 recipients, 5 of them ours.
  const match: number[] = [];
  for (let b = 0; b < 1_000; b++) {
    const recips = Array.from({ length: 495 }, () => Buffer.from(Array.from({ length: 20 }, () => rand(256))));
    for (let k = 0; k < 5; k++) recips.push(rowAt(rand(N)).tron);
    const [found, ms] = await timed(() => matchRecipients(pool, recips));
    if (found.length !== 5) throw new Error(`matched ${found.length}, expected 5`);
    match.push(ms);
  }
  out.matchBlock500Ms = summary(match);
  log("match 500 recipients:", out.matchBlock500Ms);

  out.finishedAt = new Date().toISOString();
  const file = path.join(__dirname, "../results/addresses.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  log(`wrote ${file}`);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
