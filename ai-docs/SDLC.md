# How features are built (SDLC)

Every task in `IMPLEMENTATION_PLAN.md`, and every change outside it, goes through these stages in order.
Don't skip a stage. If a stage shows the task is wrong or too big, stop and say so.

| # | Stage | What happens | Output |
| --- | --- | --- | --- |
| 1 | **Requirements** | Restate the task, its "Done when" check, the design rules it touches, and open questions. Ask before guessing. | Short requirements note (in the design doc) |
| 2 | **Design** | Approach, files and contracts touched, data or ABI changes, risks, test plan. For contracts, money paths, keys, schema or design-rule changes, **the owner approves before any code is written**. | `ai-docs/features/<task-id>-<slug>.md` |
| 3 | **Branch** | One branch per task, cut from `main`: `feat/<task-id>-<slug>`, `fix/<slug>` or `docs/<slug>`. Never commit straight to `main`. | Branch |
| 4 | **Build** | Tests first where money moves. Small commits with clear messages. Stay inside the design; scope changes go back to stage 2. | Commits |
| 5 | **Verify** | `npm test`, `npm run typecheck` and `npm run coverage` pass. **Coverage must stay ≥ 80%** for statements, branches, functions and lines, for both Solidity and TypeScript; new code comes with tests that keep it there. Testnet run where the task needs one (testnet only). Record real numbers and tx links. | Test output; results in the design doc |
| 6 | **Review** | Self-review the diff for correctness bugs (`/code-review`), fix the findings, then hand over to the owner with a summary: what changed, why, how it was verified, what's left. | Review summary |
| 7 | **Merge** | Only after the owner approves. Tick the task in the plan and add a progress-log line in the same branch. | Merged to `main` |
| 8 | **Release** | Anything mainnet, or with real funds or keys, is its own approved step (design rule 11). | Approval, then deploy notes |

## Conventions

- **Coverage scope:** `contracts/*.sol` (not `contracts/mocks/`), `src/**`, and `scripts/tron/common.ts`.
  Network entry-point scripts are verified by testnet runs instead. Widening the exclusions needs the owner's OK.

- **Design docs** live in `ai-docs/features/`, one per task, kept short. They are updated with results at stage 5.
- **Spike results** for people go in `docs/spikes/` (the plan requires them).
- **Until there is a GitHub remote,** "pull request" means the branch plus the review summary. The owner
  merges, or tells Claude to.
- **Commit messages** say what changed and why. They end with the attribution line the session gives.
