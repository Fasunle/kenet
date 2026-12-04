/**
 * Spike 0.5.1 network check: matching latency vs request size.
 * Run from the Windows host it shows a ~40 ms step above ~16 KB requests, caused by Docker Desktop's
 * port proxy. Run inside the Docker network (see spikes/ledger/README.md) the step disappears.
 *   npm run ledger:bench:match-size   (needs the bench_addr schema from ledger:bench:addresses)
 */
import { createPool } from "../src/db";

(async () => {
  const pool = createPool("bench_addr", 2);
  for (const n of [1, 10, 20, 30, 40, 60, 100, 500]) {
    const recips = Array.from({ length: n }, (_, i) => Buffer.alloc(20, i % 256));
    const ms: number[] = [];
    for (let i = 0; i < 15; i++) {
      const s = performance.now();
      await pool.query("SELECT tron_address FROM child_addresses WHERE tron_address = ANY($1::bytea[])", [recips]);
      ms.push(performance.now() - s);
    }
    ms.sort((a, b) => a - b);
    console.log(`n=${String(n).padStart(3)}  ~${String(n * 45).padStart(5)} bytes  p50 ${ms[7].toFixed(2)} ms`);
  }
  await pool.end();
})();
