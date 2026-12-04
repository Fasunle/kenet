# Spike 1: Tron forwarder child addresses and relayer-paid sweeps

**Result: pass.** Every question passed on Nile testnet (4 Dec 2026). Child addresses can be CREATE2
clones calculated off-chain. They receive USDT before they exist and are swept by our relayer, which
pays all Energy. No per-address private keys are needed.

Code: `contracts/`, `src/address.ts`, `scripts/tron/`. How to re-run: root `README.md`.

## What was tried

1. **Local tests (Hardhat):** clone placement, Tron-style USDT that returns `false`, a frozen child in a
   batch, access control, and the `AddressMismatch` revert. 15 tests pass.
2. **Canary on Nile:** deployed one empty child and checked that it landed at the off-chain prediction.
3. **Deposits:** sent 25 USDT (Nile test USDT) to each of 10 predicted, undeployed addresses.
4. **Sweeps:** swept 1 child alone, then 9 in one transaction, with clones deployed on the way.
5. **Repeat:** funded and swept the same 10 children again, to measure children that are already deployed.
6. **Frozen child:** used a freezable mock token, froze 1 of 3 children and swept all 3 in one transaction.

Nile, Energy price 100 sun. Relayer and master were the same account.
Controller: [`TF2CN9E2t9L4SJZVbfGKhH1wZdVCsNyeBr`](https://nile.tronscan.org/#/contract/TF2CN9E2t9L4SJZVbfGKhH1wZdVCsNyeBr).

## Results

| Question | Result |
| --- | --- |
| Off-chain Tron address = where TVM deploys the clone | **Pass.** The canary and all 10 children landed at their predictions |
| Deposits to undeployed addresses arrive and get swept | **Pass.** The master received 250 USDT in each of 2 rounds |
| A failing child doesn't revert the batch | **Pass.** 2 swept, 1 `SweepFailed`, transaction succeeded |
| Bytecode runs on TVM unmodified (solc 0.8.20, paris) | **Pass.** No Tron-specific compiler needed |

| Measurement | Energy | TRX burned | Transaction |
| --- | --- | --- | --- |
| Deploy + sweep, 1 child | 108,147 | 11.35 | [c666942f…](https://nile.tronscan.org/#/transaction/c666942fc1412216e8e86258e2ce859d2446f5b6995369fec10d19d482d40f29) |
| Deploy + sweep, 9 children in one transaction | 107,123 per child | ≈10.83 per child | [8b6a1179…](https://nile.tronscan.org/#/transaction/8b6a117987da816b298b9d4f9f3ca22852a770fdba7aa824e291178137e6683d) |
| Sweep only, already deployed, 9 in one transaction | 22,912 per child | ≈2.41 per child | [3bfaa615…](https://nile.tronscan.org/#/transaction/3bfaa61519a94b58aa32d300c4b2c4ef2acb39e3097fe624437a0a5bcd9e038b) |
| Sweep only, 1 child | 23,936 | 2.93 | [210ff42b…](https://nile.tronscan.org/#/transaction/210ff42bd85116857e394b6f9b17273e878edb4388beaec6b94bdbfcb00fe05c) |
| Frozen-child batch (3 deployed, 2 swept) | 316,310 | 32.30 | [7f39e570…](https://nile.tronscan.org/#/transaction/7f39e5705a210885ca3db16d631d5c1a80993deae08ada587b3d1556fcc0def6) |

- **Deploying a clone costs about 84k Energy.** It is paid once per child that ever receives funds, not per issued address.
- **Batching mostly saves bandwidth, not Energy.** About 64 bytes per extra child, against 540 bytes for a 1-child transaction.
- **One-off deploys:** Forwarder implementation 226,732 Energy; SweepController 634,679.
- **Whole spike:** about 320 TRX (1,000 → 680), including the frozen-child test.

## Caveat: mainnet costs will be higher

Nile test USDT is cheap to transfer (29,650 Energy), and its owner pays that Energy. Mainnet USDT
transfers cost more, so mainnet sweeps will cost more by roughly that difference. The ~84k clone-deploy
cost doesn't depend on the token. Task 0.4.1 needs a mainnet USDT figure.

## Findings that change the plan

All of these are now in `ai-docs/IMPLEMENTATION_PLAN.md`.

1. **Tron CREATE2 formula confirmed:** `0x41 ++ last20(keccak256(0x41 ++ deployer20 ++ salt ++ keccak256(initCode)))`.
   No change; it is pinned by a test.
2. **Tron's `getcontract` returns nothing for CREATE2-created clones.** Tell whether a child is deployed from
   `forwarderOf(salt)` or `ForwarderDeployed` events (1.B.1, 1.E.2).
3. **`SweepFailed` doesn't say why a sweep failed.** It always carries `Forwarder.TransferFailed()`. The
   Forwarder should pass the token's reason up, so frozen children aren't retried (new task 1.C.3a, 1.G.3).
4. **USDT returned `false` on a successful transfer on Nile too.** The design rule to check balance changes holds.
5. **Nile receipts can take over 90 s, and TronGrid DNS failed briefly twice.** Scripts and workers must be
   safe to re-run (relevant to 1.E.6 and 1.F.5).
