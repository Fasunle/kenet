// Fails (exit 1) if any total metric in an istanbul json-summary is below the threshold.
// solidity-coverage has no threshold option, so `npm run coverage:sol` uses this.
//   node scripts/check-coverage.js <coverage-summary.json> <minPercent>
const fs = require("fs");

const [file, min] = [process.argv[2], Number(process.argv[3] ?? 80)];
const total = JSON.parse(fs.readFileSync(file, "utf8")).total;
let failed = false;
for (const metric of ["statements", "branches", "functions", "lines"]) {
  const pct = total[metric].pct;
  const ok = pct >= min;
  failed ||= !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${metric.padEnd(10)} ${pct}% (min ${min}%)`);
}
if (failed) {
  console.error(`Coverage below ${min}% in ${file}`);
  process.exit(1);
}
