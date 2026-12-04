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

Expected: 14 passing. Two lines print EVM gas as a reference point (about 1.06M gas for deploying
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
```

Run `tron:fund` and `tron:sweep` again to measure sweeps of children that are already deployed.

## What to record (spike results)

| Question | Pass condition | Result |
| --- | --- | --- |
| Does the off-chain Tron address match where TVM deploys the clone? | No `AddressMismatch` revert | |
| Did deposits to undeployed addresses arrive and get swept? | Master received 250 USDT | |
| Energy: deploy + sweep, 1 child | Record the number | |
| Energy: deploy + sweep, 9 children in one tx (per child) | Record the number | |
| Energy: sweep only, already deployed (per child) | Record the number | |
| Does a failing child revert the batch? | No, it emits `SweepFailed` | Covered by local tests; optional on Nile |
| Does the bytecode run on TVM unmodified (solc 0.8.20, evmVersion paris)? | Deploys and runs | |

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
