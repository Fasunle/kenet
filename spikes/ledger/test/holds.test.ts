import { expect } from "chai";
import { activeHeld, createAccount, placeHold, race, Strategy } from "../src/holds";
import { createPool, dropSchema, resetSchema } from "../src/db";

const SCHEMA = `t_holds_${process.pid}`;
const BALANCE = 1_000n;
const AMOUNT = 30n; // at most 33 of 100 can fit

describe("Spike 0.5.2: 100 parallel withdrawals on one balance", function () {
  this.timeout(120_000);
  const pool = createPool(SCHEMA, 40);
  before(() => resetSchema(pool, SCHEMA));
  after(async () => {
    await dropSchema(pool, SCHEMA);
    await pool.end();
  });

  for (const strategy of ["row-lock", "serializable"] as Strategy[]) {
    for (const raceDelayMs of [0, 5]) {
      it(`${strategy} (race delay ${raceDelayMs}ms) never overdraws and uses all available funds`, async () => {
        const account = await createAccount(pool, BALANCE);
        const { results } = await race(pool, account, 100, AMOUNT, strategy, { raceDelayMs });
        const ok = results.filter((r) => r.ok).length;
        expect(await activeHeld(pool, account)).to.equal(BigInt(ok) * AMOUNT);
        expect(BigInt(ok) * AMOUNT <= BALANCE).to.equal(true);
        expect(ok).to.equal(33);
        expect(results.filter((r) => r.reason === "retries-exhausted")).to.have.length(0);
      });
    }
  }

  it("unsafe (no lock) control DOES overdraw, proving the test can catch it", async () => {
    const account = await createAccount(pool, BALANCE);
    await race(pool, account, 100, AMOUNT, "unsafe", { raceDelayMs: 20 });
    expect((await activeHeld(pool, account)) > BALANCE).to.equal(true);
  });

  it("refuses a hold larger than the available balance", async () => {
    const account = await createAccount(pool, 10n);
    expect(await placeHold(pool, account, 11n, "row-lock")).to.include({ ok: false, reason: "insufficient" });
  });

  it("reports retries-exhausted instead of failing silently when SERIALIZABLE cannot commit", async () => {
    const account = await createAccount(pool, BALANCE);
    const { results } = await race(pool, account, 30, 1n, "serializable", { raceDelayMs: 5, maxRetries: 0 });
    expect(results.some((r) => r.reason === "retries-exhausted")).to.equal(true);
    expect(await activeHeld(pool, account)).to.equal(BigInt(results.filter((r) => r.ok).length));
  });

  it("throws on an unknown account", async () => {
    await expect(placeHold(pool, 999_999_999, 1n, "row-lock")).to.be.rejectedWith("No account");
  });
});
