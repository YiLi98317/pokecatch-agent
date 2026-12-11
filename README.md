# PokeCatch Agent

TypeScript foundation for a PokeCatch automation agent.

## Architecture

- `src/core/types.ts` — game-state and action contracts.
- `src/core/decision-engine.ts` — pure, deterministic strategy decisions.
- `src/index.ts` — minimal executable entry point.

The next adapter should read the game state from the browser (DOM, page state,
or an explicitly permitted integration) and translate it into `GameState`. The
decision engine should not know how the browser is controlled.

## Development

```sh
npm install
npm run build
npm start
```
