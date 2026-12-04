# Spike 0.5: ledger under load

Throwaway spike code for plan tasks 0.5.1 and 0.5.2. Results and recommendation: `docs/spikes/5-ledger-under-load.md`.

```bash
npm run ledger:db:up                 # Postgres 16 in Docker on localhost:55432
npm run ledger:test                  # correctness tests (address factory, storage, 100 parallel withdrawals)
npm run ledger:bench:holds           # row-lock vs SERIALIZABLE vs unsafe control
N=200000 npm run ledger:bench:addresses   # quick address benchmark; default N is 10,000,000
npm run ledger:db:down
```

**Windows:** Docker Desktop's port proxy adds ~40 ms to requests above ~16 KB, which distorts the
matching numbers (see `bench/match-size.ts`). The recorded 10M run was made inside the Docker network:

```bash
docker run --rm --network container:ledger-ledger-db-1 -v "$PWD:/app:ro" \
  -v "$PWD/spikes/ledger/results:/app/spikes/ledger/results" -w /app \
  -e LEDGER_DATABASE_URL=postgres://spike:spike@127.0.0.1:5432/ledger_spike \
  node:22-alpine node -r ts-node/register/transpile-only spikes/ledger/bench/addresses.ts
```
