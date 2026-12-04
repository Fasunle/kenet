# ai-docs

Working documents for Claude Code (and people working with it) on the WaaS platform.
Human-facing docs (spike results, runbooks, ADRs) go in `docs/` as the plan describes; this folder
holds what an AI session needs in order to pick up the work correctly.

## Read in this order

1. [`SDLC.md`](SDLC.md): how every feature is built, from requirements to merge. Follow it for every task.
2. [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md): the plan for the whole build. Start with
   "How to use this file" and "Design rules". Pick the first unticked task whose dependencies are ticked.
3. The root [`README.md`](../README.md): Spike 1 (Tron forwarders): how to run it and the measured results.

## Rules that are easy to miss

- **Design rules** in the plan (section 2) are not to be changed without asking.
- **Testnet only** unless a task says "mainnet" and the owner has approved that specific step.
  This includes read-only calls to mainnet nodes.
- **Never print or commit secrets.** `.env` and `deployments/` are gitignored.
- **Code coverage ≥ 80%** on every metric (`npm run coverage`); see `SDLC.md` for scope.
- **Tick a task only when its "Done when" check passes**, and add a line to the plan's progress log.
- **If a task is wrong or too big, stop and say so.** Don't change scope quietly.

`features/` holds one design doc per task (SDLC stage 2).

## Facts learned so far (verified, not assumptions)

- Tron CREATE2: `address = 0x41 ++ last20(keccak256(0x41 ++ deployer20 ++ salt ++ keccak256(initCode)))`.
  Verified on Nile; pinned by a test in `test/sweep.test.ts`.
- Tron keeps no contract metadata for CREATE2-created clones: `getcontract` returns nothing for them.
  Use the controller's `forwarderOf(salt)` (or `ForwarderDeployed` events) to tell whether a child is deployed.
- Nile test USDT returns `false` on successful transfers, like mainnet USDT. Its Energy is paid by the
  token owner, so Nile Energy numbers for USDT transfers are lower than mainnet.
- `SweepFailed.reason` is always `Forwarder.TransferFailed()`; the token's own revert reason is not passed up.
- Ledger holds use **row locks** (`SELECT … FOR UPDATE`, READ COMMITTED), not SERIALIZABLE. Owner-approved
  decision from spike 0.5.2; see `docs/spikes/5-ledger-under-load.md`.
- Windows: run `npm test` from a `C:\...` working directory. With `c:\...`, Node loads `chai` twice and
  chai-matcher assertions fail.
- Nile receipts can take over 90 s and TronGrid DNS can fail briefly; scripts must be safe to re-run.
