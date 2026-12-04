# WaaS Tron spike: forwarder child addresses + relayer-paid sweeps

Phase 0, prototype 1 from the architecture spec. It answers one question:
**can a child address be a CREATE2 contract that receives USDT before it exists, then gets
swept by our relayer, which pays all the gas, on Tron?**

If yes, we never create or store a private key per child address. That is what makes
10 million addresses cheap.

## What's here

| Path | What it is |
| --- | --- |
| `contracts/Forwarder.sol` | The child address. Holds funds; only the controller can move them. Ignores the token's bool return (Tron USDT returns `false` on success) and checks balances instead. |
| `contracts/SweepController.sol` | Deploys forwarders on first use (EIP-1167 clone via CREATE2) and sweeps them to one fixed master. Per-child `try/catch`, so one frozen child can't sink a batch. Reverts with `AddressMismatch` if a clone lands anywhere other than the off-chain prediction. |
| `contracts/Clones.sol` | Minimal deterministic clone; the init code matches `src/address.ts`. |
| `contracts/mocks/MockTokens.sol` | Test tokens: standard, Tron-USDT-like (returns false), freezable (issuer blacklist). |
| `src/address.ts` | Off-chain address calculation for EVM and Tron, salts, and Tron base58 conversion. |
| `test/sweep.test.ts` | Local tests (Hardhat). |
| `scripts/tron/*` | The three Nile steps: deploy, fund children, sweep. |

## 1. Run the local tests (no network needed)

```bash
npm install --legacy-peer-deps
npm test
```

Windows: run from a shell whose working directory starts with an uppercase drive letter (`C:\...`).
If the cwd is `c:\...` (VS Code's integrated terminal can do this), Node loads `chai` twice and
`.to.emit` / `.revertedWithCustomError` fail with "Invalid Chai property".

Expected: 40 passing. `npm run coverage` checks coverage stays at or above 80%. Two lines print EVM gas as a reference point (about 1.06M gas for deploying
and sweeping 10 children in one tx; about 56k to re-sweep an already deployed child).

## 2. Run on Tron Nile testnet

1. Create a Nile account (TronLink → switch to Nile) and get test TRX from the Nile faucet.
   For realistic numbers, also get Nile test USDT and set `USDT_ADDRESS`; otherwise a mock
   token is deployed for you.
2. `cp .env.example .env` and set `NILE_PRIVATE_KEY` (testnet key only).
3. Run, in order:

```bash
npm run tron:deploy   # Forwarder implementation + SweepController (+ mock USDT if needed)
npm run tron:fund     # compute 10 child addresses off-chain, send 25 USDT to each (nothing deployed)
npm run tron:sweep    # sweep 1 child, then the other 9 in one tx; prints Energy for each
npm run tron:frozen   # optional: 3 children of a freezable mock, 1 frozen; batch must still succeed
```

Run `tron:fund` and `tron:sweep` again to measure sweeps of children that are already deployed.

## What to record (spike results)

Measured on Nile, 2026-12-04, with Nile test USDT `TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf`, energy price 100 sun.
Contracts: Forwarder implementation [`TSGHoLJN…`](https://nile.tronscan.org/#/contract/TSGHoLJNB8QTxfTJExfWQARHCPDMic3WMS),
SweepController [`TF2CN9E2…`](https://nile.tronscan.org/#/contract/TF2CN9E2t9L4SJZVbfGKhH1wZdVCsNyeBr). Relayer = master.

| Question | Pass condition | Result |
| --- | --- | --- |
| Does the off-chain Tron address match where TVM deploys the clone? | No `AddressMismatch` revert | **Pass.** Canary landed at the predicted `TNsvVphptEcNDAnGGMqajGc1X3L7yLVRJV` ([a6dcf744…](https://nile.tronscan.org/#/transaction/a6dcf744896763848b3f196e28c94a428753eabc46ef0015aca5ce8bc8c0c3cd)); all 10 children deployed at their predictions. The `0x41` formula is correct; pinned as a test. |
| Did deposits to undeployed addresses arrive and get swept? | Master received 250 USDT | **Pass.** 250 USDT, then 250 again in round 2. 0 failed, 0 skipped. |
| Energy: deploy + sweep, 1 child | Record the number | **108,147** Energy; 540 bytes bandwidth (0.54 TRX); 11.35 TRX burned total. [c666942f…](https://nile.tronscan.org/#/transaction/c666942fc1412216e8e86258e2ce859d2446f5b6995369fec10d19d482d40f29) |
| Energy: deploy + sweep, 9 children in one tx (per child) | Record the number | **107,123** per child (964,107 total); 1,052 bytes bandwidth (1.05 TRX); 97.46 TRX total, ≈10.83 TRX per child. [8b6a1179…](https://nile.tronscan.org/#/transaction/8b6a117987da816b298b9d4f9f3ca22852a770fdba7aa824e291178137e6683d) |
| Energy: sweep only, already deployed (per child) | Record the number | **22,912** per child in a 9-child batch (206,208 total; 21.67 TRX, ≈2.41 TRX per child) [3bfaa615…](https://nile.tronscan.org/#/transaction/3bfaa61519a94b58aa32d300c4b2c4ef2acb39e3097fe624437a0a5bcd9e038b). 1 child alone: 23,936 (2.93 TRX) [210ff42b…](https://nile.tronscan.org/#/transaction/210ff42bd85116857e394b6f9b17273e878edb4388beaec6b94bdbfcb00fe05c). |
| Does a failing child revert the batch? | No, it emits `SweepFailed` | **Pass** (`npm run tron:frozen`). 3 undeployed children of a freezable mock, #1 frozen: tx SUCCESS, deployed 3, swept 2, failed 1; master +20, frozen child kept 10. 316,310 Energy, 32.3 TRX ([7f39e570…](https://nile.tronscan.org/#/transaction/7f39e5705a210885ca3db16d631d5c1a80993deae08ada587b3d1556fcc0def6)). The reason is `Forwarder.TransferFailed()`: the token's own revert message is not passed up. |
| Does the bytecode run on TVM unmodified (solc 0.8.20, evmVersion paris)? | Deploys and runs | **Pass.** Hardhat's stock solc 0.8.20 output; no Tron solc needed. |

Other measurements:

- One-off deploys: Forwarder implementation 226,732 Energy ([195f067c…](https://nile.tronscan.org/#/transaction/195f067cd7a3e8e64db0600d65f5aa86f175ab756fcac2a87b15a781f7c93e4b)), SweepController 634,679 ([1f200146…](https://nile.tronscan.org/#/transaction/1f20014615a50c03abc83e20f6026285ccbe6e236799692f34691316a22a66c5)), canary clone 85,350 ([a6dcf744…](https://nile.tronscan.org/#/transaction/a6dcf744896763848b3f196e28c94a428753eabc46ef0015aca5ce8bc8c0c3cd)).
- Deploying a clone on first sweep costs about 84k Energy (108,147 − 23,936), matching the canary. It is paid once per address that ever receives a deposit, not per issued address.
- Batching barely changes per-child Energy; it saves bandwidth (about 64 bytes per extra child against 540 for a 1-child tx).
- The whole run (deploys, 20 deposits, 4 sweeps) used about 241 TRX.
- Nile USDT returns `false` on a successful transfer (`contractResult` all zeros), like mainnet USDT. The balance-delta check handled it.

Caveat on the USDT numbers: on Nile test USDT a direct transfer costs 29,650 Energy, paid by the token's owner (`origin_energy_usage`), so depositors paid only bandwidth. Mainnet USDT costs more per transfer (commonly about 65k Energy to an existing holder). Sweep Energy on mainnet will therefore be higher than the figures above by roughly the difference. The clone-deploy part (~84k) does not depend on the token.

### If the Tron address doesn't match

The hypothesis in `src/address.ts` is that TVM's CREATE2 uses the `0x41` prefix where the EVM
uses `0xff`. `tron:deploy` tests this **before any money moves**: it deploys one empty "canary"
child and stops with `CANARY FAILED` if the clone lands anywhere other than the prediction.
In that case, decode the `AddressMismatch(salt, expected, actual)` revert data to see the
address TVM produced, fix `predictTronAddressHex`, and redeploy. Don't run `tron:fund` until
the canary passes: tokens sent to a wrongly predicted address are unrecoverable.

Production keeps the same rule: run the canary check once per chain before issuing addresses on it.

### If deployment fails on TVM

Recompile with Tron's own solc build (TronBox or tron-solc, same 0.8.x version) and redeploy.
This is a known compatibility point, and finding out is part of the spike.

## Out of scope for this spike (comes in Phase 1)

`payout()` with EIP-712 authorizer signatures, on-chain daily caps, GUARDIAN pause, an ADMIN
Safe with timelock, native-coin (TRX) sweeps, Turnkey signing, and the external audit.
