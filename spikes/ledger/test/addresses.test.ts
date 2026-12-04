import { expect } from "chai";
import { predictEvmAddress, predictTronAddressHex, saltFor } from "../../../src/address";
import { addressFactory, copyRows, findByTenantIdx, findByTron, insertBatch, insertOne, matchRecipients } from "../src/addresses";
import { createPool, dropSchema, resetSchema } from "../src/db";

const EVM = { controller: "0x" + "11".repeat(20), implementation: "0x" + "22".repeat(20) };
const TRON = { controller: "TF2CN9E2t9L4SJZVbfGKhH1wZdVCsNyeBr", implementation: "TSGHoLJNB8QTxfTJExfWQARHCPDMic3WMS" };
const SCHEMA = `t_addr_${process.pid}`;

describe("Spike 0.5 fast address factory", () => {
  for (const key of ["", "bullafric", "x".repeat(31), "y".repeat(33), "naïve-ñ"]) {
    it(`matches src/address.ts for tenant key ${JSON.stringify(key.length > 12 ? key.slice(0, 4) + "…" : key)} (${Buffer.byteLength(key)} bytes)`, () => {
      const make = addressFactory(key, EVM, TRON);
      for (const idx of [0n, 1n, 255n, 2n ** 40n + 7n]) {
        const r = make(1, idx);
        const salt = saltFor(key, idx);
        expect("0x" + r.salt.toString("hex")).to.equal(salt);
        expect("0x" + r.evm.toString("hex")).to.equal(predictEvmAddress(EVM.controller, salt, EVM.implementation).toLowerCase());
        expect("41" + r.tron.toString("hex")).to.equal(predictTronAddressHex(TRON.controller, salt, TRON.implementation));
      }
    });
  }
});

describe("Spike 0.5 child_addresses storage", function () {
  this.timeout(60_000);
  const pool = createPool(SCHEMA, 10);
  const make = addressFactory("bullafric", EVM, TRON);
  before(() => resetSchema(pool, SCHEMA));
  after(async () => {
    await dropSchema(pool, SCHEMA);
    await pool.end();
  });

  it("issues one, a batch, and a COPY bulk load; looks them up by Tron address and by (tenant, idx)", async () => {
    expect(await insertOne(pool, make(1, 0n))).to.be.a("number");
    expect(await insertBatch(pool, Array.from({ length: 100 }, (_, i) => make(1, BigInt(i + 1))))).to.equal(100);
    await copyRows(pool, (function* () {
      for (let i = 101n; i < 1101n; i++) yield make(1, i);
    })());
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM child_addresses");
    expect(rows[0].n).to.equal(1101);

    expect(await findByTron(pool, make(1, 500n).tron)).to.include({ tenant_id: 1, idx: "500" });
    expect((await findByTenantIdx(pool, 1, 7n)).tron_address.equals(make(1, 7n).tron)).to.equal(true);
    expect(await findByTron(pool, Buffer.alloc(20))).to.equal(null);
    expect(await findByTenantIdx(pool, 1, 999_999n)).to.equal(null);
  });

  it("matches only our addresses among a block's recipients", async () => {
    const ours = [make(1, 3n).tron, make(1, 900n).tron];
    const strangers = Array.from({ length: 50 }, (_, i) => Buffer.alloc(20, i + 1));
    const found = await matchRecipients(pool, [...strangers, ...ours]);
    expect(found.map((b) => b.toString("hex")).sort()).to.deep.equal(ours.map((b) => b.toString("hex")).sort());
  });

  it("refuses to issue the same (tenant, idx) twice", async () => {
    await expect(insertOne(pool, make(1, 0n))).to.be.rejectedWith(/duplicate key/);
  });

  it("rejects unsafe schema names", () => {
    expect(() => createPool("bad; drop table x")).to.throw("Invalid schema name");
  });
});
