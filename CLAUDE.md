# CLAUDE.md

Wallet-as-a-Service platform (Bullafric). Before doing any work, read
[`ai-docs/README.md`](ai-docs/README.md) and [`ai-docs/IMPLEMENTATION_PLAN.md`](ai-docs/IMPLEMENTATION_PLAN.md).
The plan's "Design rules" are binding; ask before changing one.

**Workflow:** build every feature SDLC-style, as described in [`ai-docs/SDLC.md`](ai-docs/SDLC.md):
requirements → design (owner approves anything touching contracts, money, keys or schema) →
feature branch → tests and build → verify → review → merge only after owner approval.
Never commit straight to `main`. **Code coverage must be at least 80%** (`npm run coverage`).

## Commands

- `npm test`: Hardhat tests (run from a `C:\...` cwd on Windows; see ai-docs/README.md).
- `npm run typecheck`
- `npm run coverage`: must stay ≥ 80% (statements, branches, functions, lines) for Solidity and TypeScript.
- Nile spike, in order: `npm run tron:deploy`, `tron:fund`, `tron:sweep`; optional `tron:frozen`.
  These need `.env` (see `.env.example`) with a Nile testnet key and spend testnet TRX.

## Hard rules

- Testnet only. No mainnet keys, funds or mainnet calls unless the owner approves the specific step.
- Never print, log or commit `.env` or anything in `deployments/`.
- If `tron:deploy` reports CANARY FAILED, stop: do not fund any child address.
