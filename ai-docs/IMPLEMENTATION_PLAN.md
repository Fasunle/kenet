# WaaS Platform: Implementation Plan

Wallet-as-a-Service (Blockradar-style) for stablecoin deposits, sweeps, withdrawals and refunds,
where the platform pays all gas. The first customer is internal: Bullafric funds users' NGN
wallets with USDT on Tron.

This file is the working plan for the whole build. It is written to be read by people and by
Claude Code. Work top to bottom. Tick a task (`[x]`) only when its **Done when** check passes.

**Status (4 Dec 2026):** Phase 0, Spike 1 done on Nile; every question passed (results in the root `README.md`). Next: the other Phase 0 spikes (0.2–0.6); they do not depend on each other.

---

## How to use this file (for Claude Code)

1. Find the first unticked task whose **Depends on** tasks are all ticked. Do that one.
2. Follow [`SDLC.md`](SDLC.md) for every task. Read the "Design rules" section before writing any code. Do not change a rule without asking.
3. Keep each task to one branch and one pull request. Write tests first where the task touches money.
   Until the repo has a GitHub remote, a task is one local branch with small commits, merged after review.
4. When a task is done, tick it here in the same pull request and add one line under "Progress log".
5. If a task turns out to be wrong or too big, stop and say so. Don't quietly change scope.
6. Never use mainnet keys or real funds unless a task says "mainnet" explicitly and I have approved it.

---

## 1. What we're building, in one page

**Addresses.** Each customer gets a child address. A child is **not** a wallet with a private key.
It is a CREATE2 *forwarder* contract (an EIP-1167 clone) whose address is calculated off-chain
from a salt. Issuing an address is a database insert: no key, no transaction. The contract is
deployed only at its first sweep or payout. Each child has one EVM address (the same on every EVM
chain, because the Controller is deployed at the same address on each chain; see 0.6) and one Tron
address, both from the same salt.

**Gas.** Platform *relayer* accounts send every transaction and pay the gas (ETH/BNB/POL on EVM,
Energy from staked or rented TRX on Tron). Children never hold gas.

**Moving money.**
- *Sweep:* a relayer calls `Controller.sweep(...)`; funds can only go to the tenant's master wallet.
- *Payout* (withdrawal or refund): needs an EIP-712 signature from the payout-authorizer key
  (in Turnkey), a fresh nonce and an amount under the on-chain daily cap, then a relayer submits it.

**Money truth.** A double-entry ledger in Postgres. Balances change only from confirmed on-chain
events. Deposits are credited after N confirmations; if a block is dropped, the credit is reversed.

**Flow of a deposit.** Listener sees USDT `Transfer` to a child → `deposit.pending` → screening
→ N confirmations → ledger credit → `deposit.success` webhook → later swept to master.

**Flow of a refund.** API call with idempotency key → ledger hold → policy + screening →
authorizer signs → relayer submits → confirmed → ledger posts → `refund.success` webhook.

**Markets and order.** Tron first (Bullafric internal), then BNB Chain, Base, Polygon and Ethereum,
then external tenants in African countries, then the US.

---

## 2. Design rules (do not break without asking)

1. No private key per child address. Ever.
2. The business backend never touches a key. Only the Signing Service calls Turnkey, and it signs
   only payloads it rebuilds itself from an approved `transactions` row.
3. Ledger entries are append-only. Corrections are `reversal` or `adjustment` entries; adjustments need two approvers.
4. Every journal balances to zero (enforced in the database at commit).
5. An event is written to the outbox **in the same database transaction** as the ledger posting it describes.
6. Amounts are integers in base units (`NUMERIC(78,0)` in SQL, `bigint` in TypeScript). Never floats.
   The API uses decimal strings.
7. Never trust a token's `transfer` return value. USDT on Tron returns `false` on success. Check balances.
8. Every write endpoint takes an `Idempotency-Key`. Every workflow id is the `transaction_id`.
9. Before issuing addresses on a new chain, run the canary: deploy one empty child and confirm it
   lands at the predicted address.
10. Sweeps can only reach the registered master. Payouts need the authorizer signature and fit the daily cap.
11. Testnet first for everything. Mainnet steps are explicit tasks that need my approval.

---

## 3. Target repository layout

The spike lives in `contracts/` today. Phase 1 turns the repo into an npm-workspaces monorepo:

```text
waas/
├─ contracts/                 Solidity: Forwarder, Controller, Clones; Hardhat tests; deploy scripts
├─ apps/
│  ├─ api/                    NestJS public REST API (auth, idempotency, endpoints)
│  ├─ workers/                Temporal workers: deposit, withdrawal, refund, sweep workflows
│  ├─ listener-tron/          Tron block/event ingestion, address matching, confirmations, reorgs
│  ├─ listener-evm/           Same for EVM chains (Phase 2)
│  ├─ signer/                 Signing Service (isolated; only caller of Turnkey)
│  ├─ dispatcher/             Outbox reader + webhook delivery
│  └─ recon/                  Reconciliation jobs
├─ packages/
│  ├─ db/                     SQL migrations, typed queries, test fixtures
│  ├─ ledger/                 Journals, holds, balances (pure logic + repository)
│  ├─ policy/                 Policy engine rules
│  ├─ addresses/              CREATE2 calculation (from spike src/address.ts), salts, encoding
│  ├─ chain-tron/             TronWeb adapter: send, call, Energy accounting
│  ├─ chain-evm/              viem adapter (Phase 2)
│  ├─ compliance/             ComplianceProvider interface + TRM implementation
│  └─ common/                 Config, logging, tracing, errors, money types
├─ infra/terraform/           AWS: VPC, EKS, RDS, ElastiCache, Secrets, S3 Object Lock
├─ docs/                      Spec extracts, runbooks, spike results, ADRs
├─ ai-docs/                  Docs for Claude Code: this plan (ai-docs/IMPLEMENTATION_PLAN.md), working notes
└─ CLAUDE.md                  Loaded by Claude Code; points to ai-docs/
```

**Stack:** TypeScript (Node 22), NestJS, PostgreSQL 16, Temporal, Redis, TronWeb, viem, Hardhat +
Foundry for fuzzing, Turnkey, TRM Labs, AWS (EKS, RDS, ElastiCache, MSK later), OpenTelemetry + Grafana,
GitHub Actions + Argo CD, Terraform.

---

## 4. Phases at a glance

| Phase | Goal | Weeks (estimate) | Gate to move on |
| --- | --- | --- | --- |
| 0 | Prove the six riskiest pieces | 1–3 | All six spikes have written results; spec updated if any failed |
| 1 | Tron USDT MVP running Bullafric NGN funding | 4–15 | External audit passed; 14 days of clean reconciliation on mainnet with small caps |
| 2 | Add BNB Chain, Base, Polygon, Ethereum | 16–23 | EVM audit passed; canary gives the same address on all four chains |
| 3 | Open to external tenants; full compliance | 24–31 | Counsel confirms licence path per market; SOC 2 Type I ready |
| 4 | Scale | 32+ | Ongoing |

Estimates assume 4–5 backend/blockchain engineers. Most of the backend is built once, in Phase 1;
later phases add chains, tenants and volume.

---

## Phase 0: Spikes (weeks 1–3)

Each spike writes its results to `docs/spikes/<n>-<name>.md`: what was tried, numbers, pass/fail,
and any change the spec needs. Spikes 0.2–0.6 do not depend on each other or on 0.1; run them in any
order or in parallel.

### 0.1 Tron forwarders (code: `contracts/`, `scripts/tron/`)
- [x] **0.1.1** Set up the spike locally. *Done when:* `npm install` works.
- [x] **0.1.2** Local tests pass. *Done when:* `npm test` shows 11 passing. (Now 15: tests were added for the review fixes.)
- [x] **0.1.3** Deploy on Nile with the canary. *Depends on:* 0.1.2. *Done when:* `npm run tron:deploy`
  prints "Address formula verified on TVM". **If the canary fails, stop. Do not fund children.**
  Fix `predictTronAddressHex` from the revert data and add a test with the real vector.
- [x] **0.1.4** Fund and sweep. *Depends on:* 0.1.3. *Done when:* `tron:fund` + `tron:sweep` move all
  funds to master; a second fund + sweep measures already-deployed sweeps.
- [x] **0.1.5** Record results. *Done when:* the README table is filled (Energy for 1 child,
  per child in a batch, per child already deployed; bandwidth; TRX burned; tronscan links).
  Results file: [`docs/spikes/1-tron-forwarders.md`](../docs/spikes/1-tron-forwarders.md).

### 0.2 Tron deposit indexing
- [ ] **0.2.1** Run a java-tron full node on Nile (document size and sync time; estimate mainnet).
- [ ] **0.2.2** Stream every USDT `Transfer` event; match recipients against a 10M-address set
  (Redis set or in-memory). *Done when:* matches print in under 1s of block arrival.
- [ ] **0.2.3** Measure catch-up after a 1-hour stop. *Done when:* blocks/second is recorded.
- [ ] **0.2.4** Simulate a dropped block. *Done when:* a dropped block before 19 confirmations removes the
  pending deposit without a credit, and the reversal path for an already-credited deposit is shown working.
  Note: on Tron a block 19 deep is solidified (final), so reversing a credited deposit is a safety path that
  should never trigger in practice. Compare counting 19 blocks with reading the node's solidified-block API.

### 0.3 Turnkey
- [ ] **0.3.1** Sign a Tron transaction id and an EIP-712 `Payout` with Turnkey keys.
- [ ] **0.3.2** A Turnkey policy caps payout amount and allowed contract. *Done when:* an over-cap request is refused.
- [ ] **0.3.3** Measure signing latency (p50/p99) and throughput.

### 0.4 Energy economics
- [ ] **0.4.1** Cost model: staked TRX vs rented Energy at 1k / 10k / 100k transfers per day (spreadsheet in `docs/spikes`).
  Inputs from Spike 1: ~84k Energy to deploy a clone (once per child that ever receives funds); ~23k per
  already-deployed child in a batch sweep. Both were measured with Nile test USDT, whose transfers are cheap
  and paid by its owner, so add the mainnet USDT transfer cost. Source it from a read-only mainnet estimate
  (needs approval) or published figures, marked as estimates. Also derive the minimum deposit worth sweeping.
- [ ] **0.4.2** Shortlist one Energy rental provider; test its API and failure behaviour.

### 0.5 Ledger under load
- [x] **0.5.1** Load 10M `child_addresses` rows; time issuance, lookup and matching.
  Results: [`docs/spikes/5-ledger-under-load.md`](../docs/spikes/5-ledger-under-load.md).
- [x] **0.5.2** Concurrent holds on one balance. *Done when:* a test with 100 parallel withdrawals
  never overdraws (compare row locks vs SERIALIZABLE; pick one).
  **Decision (approved 2026-12-04): row locks** (`SELECT … FOR UPDATE` on the account row, READ COMMITTED).

### 0.6 One EVM address across chains
- [ ] **0.6.1** Confirm a deterministic deployer exists on BNB Chain, Base, Polygon, Ethereum.
- [ ] **0.6.2** Deploy factory + controller at one address on each testnet and run the canary.

**Phase 0 gate:** all six result files written; spec updated where a spike disagreed.

---

## Phase 1: Tron USDT MVP for Bullafric (weeks 4–15)

Order: foundation (weeks 4–6) → deposits end to end (6–9) → sweeps and payouts (9–12) →
hardening, audit, mainnet pilot (12–15).

### 1.A Foundation

- [ ] **1.A.1 Monorepo.** Convert to npm workspaces with the layout in section 3; move spike code
  into `contracts/` and `packages/addresses/`. *Done when:* `npm test` runs all workspaces in CI.
- [ ] **1.A.2 Common package.** Config loader (env + Secrets Manager), structured logging, OpenTelemetry
  tracing with `transaction_id` on every span, error types, `Money` type over `bigint`.
- [ ] **1.A.3 Local stack.** `docker compose` with Postgres 16, Redis, Temporal, and a Tron node or
  TronGrid Nile config. *Done when:* `npm run dev` brings everything up.
- [ ] **1.A.4 Infra.** Terraform for AWS: VPC, EKS, RDS (Multi-AZ), ElastiCache, Secrets Manager, KMS,
  S3 Object Lock bucket, CloudTrail. Staging first. *Done when:* `terraform apply` builds staging.
- [ ] **1.A.5 CI/CD.** GitHub Actions (lint, typecheck, test, build images), Argo CD deploy to staging.
- [ ] **1.A.6 Observability.** Grafana dashboards (API latency, queue depth, listener lag, relayer
  balances), Sentry, PagerDuty routing.

### 1.B Database and ledger

- [ ] **1.B.1 Migrations** for: `tenants`, `chains`, `assets`, `master_wallets`, `child_addresses`,
  `forwarder_deployments` (filled from `ForwarderDeployed` events), `relayer_accounts`, `gas_sponsorship_policies`, `transactions`,
  `ledger_accounts`, `ledger_entries` (partitioned monthly), `outbox_events`, `webhook_endpoints`,
  `webhook_deliveries`, `reconciliation_runs`, `reconciliation_breaks`, `audit_log`.
  *Done when:* migrations run up and down cleanly in CI.
- [ ] **1.B.2 Journal balance check.** Deferred constraint trigger: `SUM(amount) = 0` per `journal_id` at commit.
  *Done when:* an unbalanced insert fails the commit in a test.
- [ ] **1.B.3 Ledger package.** `post(journal)`, `hold(account, amount, txId)`, `release(holdId)`,
  `captureHold(holdId, journal)`, `balance(account)`, `available(account)`. Unique
  `(transaction_id, posting_kind)` makes retries no-ops. *Depends on:* 0.5.2 decision (row locks; lock accounts in ascending id order; retry on deadlock).
  *Done when:* property tests show no sequence of operations can overdraw or unbalance.
- [ ] **1.B.4 Permissions.** The app DB role has INSERT only on `ledger_entries` and `audit_log`.
- [ ] **1.B.5 Audit log.** Append-only with hash chain (`hash(prev_hash || row)`); hourly export to
  S3 Object Lock; daily chain verification job.

### 1.C Contracts (production version)

- [ ] **1.C.1 `payout()`.** EIP-712 `Payout{source, token, to, amount, nonce, deadline}` signed by
  `PAYOUT_AUTHORIZER`; nonce stored; deadline checked. Source can be a child forwarder.
- [ ] **1.C.2 Caps and roles.** Per-asset daily payout cap; `GUARDIAN` pause; `ADMIN` behind a 48-hour
  timelock for master, caps and roles; `SWEEPER` role for relayers.
- [ ] **1.C.3 Native TRX sweep** and a rescue path for unsupported tokens (needs ADMIN).
- [ ] **1.C.3a Failure reasons.** The Forwarder passes the token's revert data up, so `SweepFailed.reason`
  shows why a child failed (today it is always `Forwarder.TransferFailed()`). *Done when:* a test shows a
  frozen child's `SweepFailed` carries the token's own reason.
- [ ] **1.C.4 Tests.** Unit tests for every revert path; Foundry fuzz tests on sweep and payout;
  invariant: no call sequence moves funds anywhere except master or a correctly signed payout.
- [ ] **1.C.5 External audit.** Book the auditor by week 6; freeze 1.C.1–1.C.4 by week 10 so the audit
  runs on final code. *Done when:* every finding is fixed or accepted in writing.
- [ ] **1.C.6 Mainnet deploy (needs approval).** Deploy, run the canary, record addresses in `chains`.

### 1.D Keys and signing

- [ ] **1.D.1 Turnkey setup.** Organisation, users, quorum rules; keys: 2 relayers (sweep, payout),
  1 payout authorizer, 2 master co-signers. Policies: authorizer may sign only for the Controller's
  EIP-712 domain and below the per-tx cap.
- [ ] **1.D.2 Signing Service (`apps/signer`).** Own namespace and network policy; mTLS; only the
  workers can call it. Input: a `transaction_id`. It loads the row, checks `policy_approved`, rebuilds
  the payload, signs it, logs request and result to `audit_log`.
  *Done when:* a test shows a tampered amount or destination is refused.
- [ ] **1.D.3 Master wallets.** Tron multi-sig account (2-of-3: two Turnkey keys + one offline platform key).
- [ ] **1.D.4 Key ceremony.** Offline platform key and ADMIN keys created and stored; written record in `docs/runbooks`.

### 1.E Chain data (Tron)

- [ ] **1.E.1 Node.** java-tron full node on mainnet (EC2 + EBS), with TronGrid as fallback.
- [ ] **1.E.2 Chain adapter (`packages/chain-tron`).** Send, call, simulate (`triggerconstantcontract`
  checked for REVERT), read Energy and Bandwidth used (including bandwidth paid by burning TRX, `net_fee`), base58/hex conversion.
  Decide whether a child is deployed from `forwarderOf(salt)` or `ForwarderDeployed` events: Tron's
  `getcontract` returns nothing for CREATE2-created clones.
- [ ] **1.E.3 Listener (`apps/listener-tron`).** Reads blocks in order; stores block hash + parent hash;
  extracts USDT `Transfer` events; matches recipients against the child address set; writes
  `transactions` (deposit, `pending_confirmations`) with unique `(chain_id, tx_hash, log_index)`.
- [ ] **1.E.4 Confirmations.** After 19 blocks (solidified, i.e. final on Tron): ledger credit + `deposit.success`
  in one DB transaction.
- [ ] **1.E.5 Dropped blocks.** Normally this only affects pending (not yet credited) deposits. On a parent-hash mismatch, walk back, mark affected deposits, post
  reversals for credited ones, emit `deposit.reversed`, re-scan. *Done when:* a replayed fork in a test
  produces the right postings.
- [ ] **1.E.6 RPC router.** Health checks, block-lag detection, failover node → TronGrid.

### 1.F Core backend

- [ ] **1.F.1 API skeleton (`apps/api`).** NestJS; API key + HMAC request signing; per-tenant rate
  limits; idempotency middleware (store key + response for 24h; 409 on same key, different body).
- [ ] **1.F.2 Account service.** Tenants; master wallets with `refund_source`, `gas_payer`,
  `gas_markup_bps`; child issuance via `packages/addresses` (single and batch up to 10,000).
- [ ] **1.F.3 Endpoints.** `POST/PATCH /v1/master-wallets`, `GET .../balances`, `POST /v1/addresses`,
  `POST /v1/addresses:batch`, `GET /v1/addresses/{id}`, `POST /v1/withdrawals`, `POST /v1/refunds`,
  `GET /v1/transactions`, `GET /v1/transactions/{id}`, `POST /v1/transactions/{id}:cancel`,
  `/v1/gas-policies` CRUD, `/v1/webhooks` CRUD + replay, `GET /v1/fees/estimate`. OpenAPI spec generated.
- [ ] **1.F.4 Policy engine (`packages/policy`).** Rules in order: chain/asset enabled → value threshold →
  gas ceiling → budget → velocity (Redis token buckets) → allowlists → gas payer. Returns the rule id on denial.
- [ ] **1.F.5 Workflows (`apps/workers`, Temporal).**
  - Deposit: screen sender → wait confirmations → credit → emit.
  - Withdrawal/refund: hold → policy → screen destination → sign → submit → confirm → post → emit; release hold on failure.
  - Sweep: see 1.G.
  *Done when:* killing a worker mid-flow and restarting finishes each flow exactly once (test).
- [ ] **1.F.6 Refund rules.** Refunds tied to `deposit_id`; total refunded ≤ deposit; default destination
  = deposit sender; refunds of `on_hold` deposits need a compliance approver; fallback to master if the
  child was already swept.

### 1.G Gas and sweeps

- [ ] **1.G.1 Relayer manager.** Monitors native balance, Energy and Bandwidth per relayer; tops up from
  treasury; fails over to the second relayer; nonce/lock handling.
- [ ] **1.G.2 Energy.** Stake TRX for baseline Energy/Bandwidth (sized from 0.4.1); rent Energy for peaks;
  burn TRX as last resort with a budget alarm.
- [ ] **1.G.3 Sweeping service.** Triggers: threshold, schedule (every 15 min on Tron), master liquidity,
  tenant refund-window delay. Batch builder sized by Energy budget. Per-child failure → classify by `SweepFailed.reason` (1.C.3a): issuer
  freeze → no retry, `auto_sweep = false` + ops case; other failures → retry 3 times → `auto_sweep = false` + ops case. Postings only from confirmed per-child `Swept` events.
- [ ] **1.G.4 Gas accounting.** Postings for each `gas_payer` mode: platform expense, tenant fee
  (+ markup), or deducted from the amount.

### 1.H Events and reconciliation

- [ ] **1.H.1 Outbox + dispatcher (`apps/dispatcher`).** HMAC-signed POSTs (`t=<ts>,v1=<sig>`), stable
  `event_id`, exponential backoff ~10 attempts over 24h, dead letters, replay endpoint, auto-disable
  failing endpoints with an email alert.
- [ ] **1.H.2 Event match (`apps/recon`).** Every confirmed `Payout`/`Swept` event must match an approved
  ledger row; an unmatched outbound event pauses the Controller (GUARDIAN) and pages on-call. Check `Swept.amount` against
  the master's actual balance change: `Swept` records what left the child, which differs from what arrived if
  USDT's transfer fee is ever switched on.
- [ ] **1.H.3 Balance reconciliation.** Hourly masters and relayers; daily active children; weekly all
  children with history; daily solvency (liabilities ≤ holdings). Pinned block number; reads from two sources.
- [ ] **1.H.4 Breaks queue.** In-flight auto-explained; the rest become `reconciliation_breaks`; zero
  tolerance for tokens; escalate after 24h.

### 1.I Compliance (MVP level)

- [ ] **1.I.1 `ComplianceProvider` interface** + TRM Labs implementation; screen deposit senders and payout
  destinations; high risk → `on_hold`.
- [ ] **1.I.2 Look-alike destination check** (address-poisoning guard) on payouts.

### 1.J Bullafric integration and pilot

- [ ] **1.J.1 NGN wallet** consumes `deposit.success` (credit NGN) and `deposit.reversed` (claw back or receivable).
- [ ] **1.J.2 Refund/withdrawal calls** from the NGN funding flow, with idempotency keys.
- [ ] **1.J.3 Runbooks.** Stuck transaction, relayer out of Energy, break investigation, pause/unpause, key rotation,
  master wallet frozen by the token issuer.
- [ ] **1.J.4 Mainnet pilot (needs approval).** Staff funds only, low daily caps; widen caps weekly.

**Phase 1 gate:** audit passed (1.C.5) and 14 consecutive days of clean reconciliation on mainnet.

---

## Phase 2: EVM chains (weeks 16–23)

- [ ] **2.1** Deploy factory + controller at one address on BNB Chain, Base, Polygon, Ethereum (testnets, then mainnet with approval); canary on each.
- [ ] **2.2** `packages/chain-evm` with viem behind the same interface as `chain-tron`.
- [ ] **2.3** `apps/listener-evm`: `eth_getLogs` per token contract, matched on `evm_address`; per-chain confirmations; large Ethereum deposits wait for finality.
- [ ] **2.4** RPC router: Alchemy primary, QuickNode secondary; health checks; quorum reads for recon.
- [ ] **2.5** Master wallets as Safes with Turnkey co-signers.
- [ ] **2.6** Per-chain sweep thresholds, gas ceilings, relayer funding and monitoring.
- [ ] **2.7** Audit of EVM deployment differences.

**Phase 2 gate:** EVM audit passed; same child address confirmed on all four chains.

---

## Phase 3: External tenants and full compliance (weeks 24–31)

- [ ] **3.1** Tenant onboarding with KYB; per-tenant API keys and IP allowlists.
- [ ] **3.2** Tenant dashboard: balances, transactions, approvals above threshold, settings changes needing approval.
- [ ] **3.3** Self-serve gas policies and webhooks.
- [ ] **3.4** Full risk scoring, case management, travel-rule data exchange.
- [ ] **3.5** Licensing with counsel: SEC Nigeria registration path, other African markets.
- [ ] **3.6** Penetration test and fixes.
- [ ] **3.7** SOC 2 Type I readiness: policies, access reviews, evidence collection.

**Phase 3 gate:** licence path confirmed per market; SOC 2 Type I ready.

---

## Phase 4: Scale (week 32 onward)

- [ ] **4.1** Kafka (MSK) for raw chain events; horizontal listeners.
- [ ] **4.2** Energy optimisation: dynamic staking, off-peak batch sweeps.
- [ ] **4.3** Ledger partition archiving.
- [ ] **4.4** SOC 2 Type II and ISO 27001.
- [ ] **4.5** US launch after money-transmission licensing.
- [ ] **4.6** Optional mode for tenants holding their own keys (EIP-7702 + paymaster).

---

## 5. Biggest risks and what catches them

| Risk | Caught by |
| --- | --- |
| Tron CREATE2 formula wrong → funds at unreachable addresses | Canary (0.1.3, every new chain), `AddressMismatch` revert |
| Double credit from a dropped block | 19 confirmations, reversal path (1.E.5), unique deposit key |
| Double spend from concurrent payouts | Ledger holds (1.B.3), Temporal workflow id, on-chain nonce |
| Stolen relayer key | Sweeps only reach masters; payouts need authorizer signature |
| Stolen authorizer key | On-chain daily cap, event match auto-pause (1.H.2) |
| Energy costs higher than modelled | Spike 0.4, per-tenant budgets, gas ceilings |
| Issuer (Tether) freezes a child | Per-child `try/catch`: the batch continues (verified on Nile); `SweepFailed` + ops case (1.G.3) |
| Issuer freezes a master: every sweep fails; changing master waits 48h on the timelock | Runbook (1.J.3). Open question: pre-approve a standby master so the switch is fast |
| Contract bug | Small immutable forwarder, fuzz/invariant tests, external audit, timelocked admin |
| Regulatory | Counsel before external tenants (3.5) and before US (4.5) |

---

## Progress log

- 2026-12-04: Spike 1 set up locally (0.1.1).
- 2026-12-04: 0.1.2–0.1.5 done. Canary passed: TVM CREATE2 = `0x41` prefix, as predicted. Energy per child:
  ~108k deploy + sweep, ~23k sweep only (Nile test USDT; mainnet USDT costs more). A frozen child
  does not revert a batch on TVM (`npm run tron:frozen`). Results table in the root `README.md`.
- 2026-12-04: Plan moved to `ai-docs/`; review applied (failure reasons 1.C.3a, issuer-freeze risks, mainnet
  Energy inputs for 0.4.1, confirmation semantics, audit booking, deployed-check source). Spike 1 results
  written to `docs/spikes/1-tron-forwarders.md`.
- 2026-12-04: Spike 0.5 run. 0.5.1 done (10M addresses: issue 1.3 ms, lookup 0.32 ms, match 500 recipients
  3.8 ms, 3.2 GB). 0.5.2 test passes; row locks recommended over SERIALIZABLE (no false conflicts), pending approval.
- 2026-12-04: Owner approved row locks for ledger holds (0.5.2 ticked). Merged plan review, coverage gate and Spike 0.5 to `main`.
