# PokeCatch Agent

TypeScript foundation for a PokeCatch automation agent.

## Architecture

- `src/core/types.ts` — game-state and action contracts.
- `src/core/decision-engine.ts` — pure, deterministic strategy decisions.
- `src/browser/browser-probe.ts` — read-only page and storage inspection.
- `src/runtime/dry-run.ts` — safe inspection entry point; no game actions.
- `src/index.ts` — minimal executable entry point.

The browser probe currently captures page metadata, visible text, and storage
keys without exposing storage values. Its mapper is intentionally conservative;
the next step is to inspect the live game and replace heuristics with selectors
or a supported runtime API. The decision engine should not know how the browser
is controlled.

## Development

```sh
npm install
npm run build
npm start
```

To load the read-only Chrome probe, open `chrome://extensions`, enable
Developer mode, choose **Load unpacked**, and select the generated `dist/`
folder. The extension is restricted to `https://pokecatch-online.app/*`.

To save inspection snapshots locally, run this in another terminal:

```sh
npm run bridge
```

The extension writes the latest read-only snapshot to
`runtime/latest-snapshot.json` through a localhost-only bridge.
