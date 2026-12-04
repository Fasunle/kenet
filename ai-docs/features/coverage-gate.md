# Feature: 80% code coverage gate

Branch: `feat/coverage-gate` (stacked on `docs/plan-review-and-sdlc`, which adds the SDLC docs this rule extends).

## Requirements

- Owner rule (2026-12-04): **at least 80% code coverage**.
- Interpreted as statements, branches, functions and lines, each ≥ 80%, checked by one command that
  fails below the threshold: `npm run coverage`.
- Applies to Solidity contracts and TypeScript library code.

## Scope

| Measured | Not measured, and why |
| --- | --- |
| `contracts/*.sol` (Forwarder, SweepController, Clones) | `contracts/mocks/`: test fixtures, not shipped |
| `src/**` (address calculation) | `scripts/tron/1-…4-*.ts`: thin network entry points, verified by Nile runs |
| `scripts/tron/common.ts` (Tron helpers the entry points use) | |

## Baseline (before this change)

- Solidity: statements 95.4, **branches 68.2**, functions 90.5, lines 92.1.
- TypeScript: statements 58.9, branches 61.1, functions 56.5, lines 58.9. `common.ts` network helpers
  had no tests.

## Design

- **Tools:** `solidity-coverage` for contracts and `c8` for TypeScript (V8 coverage, works with ts-node).
- **Gate:** `npm run coverage` runs both. c8 enforces its own thresholds. A small
  `scripts/check-coverage.js` enforces them on the Solidity summary, because solidity-coverage has no
  threshold option.
- **New tests** cover real behaviour, not just lines:
  - Forwarder rejects tokens that report success but move nothing, move less, or increase the
    sender's balance. A `MisbehavingToken` mock is added.
  - SweepController admin paths: `setSweeper` grant and revoke, `setMaster` redirecting sweeps,
    `LengthMismatch` on `sweep` and `deploy`, `deploy` skipping children that already exist, and
    `deploy` reverting on a wrong prediction.
  - `Clones.CloneFailed` on a CREATE2 collision, through a `ClonesHarness` mock. The controller
    itself can't reach this branch.
  - Tron helpers (`deploy`, `send`, `call`, `tokenBalance`, `waitForInfo`, `client`, deployment
    file I/O) against a fake TronWeb client, with no network calls.
  - Address input validation: 41-hex and base58 inputs, bad addresses, bad checksums.
- **Small code change:** `loadDeployments` / `saveDeployments` take an optional file path, so tests use
  a temp file and never touch the real `deployments/nile.json`.
- **Safety check:** after a coverage run, the Hardhat artifacts must not contain instrumented bytecode,
  because the Nile scripts deploy from them.

## Test plan / Done when

- `npm run coverage` passes with every metric ≥ 80 for both Solidity and TypeScript.
- `npm test` and `npm run typecheck` still pass.
- After `npm run coverage`, `npm run compile` gives the same Forwarder bytecode as before.

## Results

Verified 2026-12-04. `npm run coverage` exits 0, and exits 1 when the threshold is raised to 99%.

| | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| Solidity (before → after) | 95.4 → **100** | 68.2 → **97.5** | 90.5 → **100** | 92.1 → **100** |
| TypeScript (before → after) | 58.9 → **96.6** | 61.1 → **94.3** | 56.5 → **100** | 58.9 → **96.6** |

- Tests: 15 → 40, all passing; typecheck clean.
- Bytecode safety: Forwarder and SweepController artifacts are identical after `npm run coverage`,
  after `hardhat compile --force`, and on the base branch (sha256 prefixes `88d9796f…`, `331b76d9…`).
- The one uncovered SweepController branch is `bal < minAmount` with `bal == 0` short-circuiting. That is
  fine at 97.5%.
- Self-review: production code changed only by two optional parameters (`file`, `pollMs`) whose
  defaults keep script behaviour unchanged.
