/**
 * Spike 0.5.2 benchmark: row-lock vs SERIALIZABLE vs unsafe control.
 *   npm run ledger:bench:holds
 * Hot: 100 withdrawals of 30 against one balance of 1,000 (at most 33 fit).
 * Spread: 100 withdrawals of 30, each on its own account (no real conflicts).
 * Writes spikes/ledger/results/holds.json.
 */
import fs from "fs";
import path from "path";
import { activeHeld, createAccount, placeHold, race, Strategy } from "../src/holds";
import { createPool, resetSchema } from "../src/db";
import { summary } from "./stats";

const SCHEMA = "bench_holds";
const ROUNDS = Number(process.env.ROUNDS || 5);

async function main() {
  const rows: Record<string, unknown>[] = [];
  for (const poolSize of [20, 80]) {
    const pool = createPool(SCHEMA, poolSize);
    await resetSchema(pool, SCHEMA);
    for (const strategy of ["row-lock", "serializable", "unsafe"] as Strategy[]) {
      for (const raceDelayMs of [0, 5]) {
        for (const scenario of ["hot", "spread"] as const) {
          const lat: number[] = [];
          let overdraws = 0, successes = 0, retries = 0, exhausted = 0, wall = 0;
          for (let r = 0; r < ROUNDS; r++) {
            if (scenario === "hot") {
              const acct = await createAccount(pool, 1_000n);
              const { results, wallMs } = await race(pool, acct, 100, 30n, strategy, { raceDelayMs });
              if ((await activeHeld(pool, acct)) > 1_000n) overdraws++;
              results.forEach((x) => (lat.push(x.ms), (retries += x.retries), (successes += +x.ok), (exhausted += +(x.reason === "retries-exhausted"))));
              wall += wallMs;
            } else {
              const accts = await Promise.all(Array.from({ length: 100 }, () => createAccount(pool, 1_000n)));
              const t = performance.now();
              const results = await Promise.all(accts.map((a) => placeHold(pool, a, 30n, strategy, { raceDelayMs })));
              wall += performance.now() - t;
              results.forEach((x) => (lat.push(x.ms), (retries += x.retries), (successes += +x.ok), (exhausted += +(x.reason === "retries-exhausted"))));
            }
          }
          const row = {
            poolSize, strategy, raceDelayMs, scenario, rounds: ROUNDS,
            overdrawRounds: overdraws,
            successesPerRound: successes / ROUNDS,
            retriesPerRound: retries / ROUNDS,
            retriesExhaustedPerRound: exhausted / ROUNDS,
            wallMsPerRound: +(wall / ROUNDS).toFixed(1),
            latencyMs: summary(lat),
          };
          rows.push(row);
          console.log(JSON.stringify(row));
        }
      }
    }
    await pool.end();
  }
  const file = path.join(__dirname, "../results/holds.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
  console.log(`wrote ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
