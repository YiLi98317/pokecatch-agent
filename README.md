# PokeCatch Agent

TypeScript foundation for a PokeCatch automation agent.

## Architecture

- `src/core/types.ts` — game-state and action contracts.
- `src/core/decision-engine.ts` — pure, deterministic strategy decisions.
- `src/observer.ts` — Playwright observer using a separate persistent browser profile.
- `src/index.ts` — minimal executable entry point.

The observer is strictly read-only: it opens a separate profile, captures page
metadata, visible text, console errors, and failed network responses, and writes
compact JSON to `runtime/observer-snapshot.json`. It does not click, type,
navigate after startup, call game APIs, or write browser storage.

State changes are also appended to `runtime/observer-history.ndjson` so the
auto-battle loop can be analyzed as a timeline.

## Development

```sh
npm install
npm run build
npm run observe
```

Use `npm run observe:start` to reopen the isolated profile and automatically
click only **Continue / 继续** when it is present. It never starts a new game.
