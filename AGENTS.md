# Project context for future chats

Read this file at the start of work in this repository. It points to the existing project documentation and local data so future chats can inspect the real artifacts before inferring behavior from source code.

## Start here

- [`README.md`](README.md): project purpose, setup and development commands.
- [`extension/README.md`](extension/README.md): extension architecture, save backup and restore behavior, current features, and encounter index notes.
- [`extension/INSTALL.md`](extension/INSTALL.md): Chrome installation and update steps.
- [`docs/auto-catch-planner-investigation.md`](docs/auto-catch-planner-investigation.md): encounter planner findings and known limitations.
- [`docs/team-rotation-handoff.md`](docs/team-rotation-handoff.md): team rotation behavior and handoff notes.
- [`.cursor/rules/automation-retry-policy.mdc`](.cursor/rules/automation-retry-policy.mdc): browser automation retry limits.

## Local data already in this checkout

These files are local evidence, not source code. Inspect the actual JSON when asked about saved game state; do not answer save-schema questions from the extension implementation alone.

- `backups/` contains four game save JSON files: `gachamon-save-v1.backup.json`, `pokecatch-save-backup.json`, `pokecatch-save-2026-12-16T17-24-59-821Z.json`, and `pokecatch-save-2026-12-16T17-49-17-983Z.json`.
- `debug/extension-diagnostics/pokecatch-save-backup.json` is another game save snapshot. `debug/extension-diagnostics/latest.json` contains extension diagnostics, not a save.
- `runtime/observer-snapshot.json` and `runtime/observer-history.ndjson` are read-only observer output. `runtime/latest-snapshot.json`, `runtime/capture-status.json`, `runtime/capture-events.ndjson`, and `runtime/capture-observations.ndjson` are older capture/observer records. Check their timestamps before treating them as current.
- `runtime/capture.log` records a prior capture command failure.
- `.local/pokecatch-observer-profile/` is the separate persistent Chrome profile used by the observer. It contains browser profile databases and may contain account/session material; it is not the user's regular Chrome profile or a safe-to-publish artifact.
- The regular Chrome profile's game storage was observed on this machine under `~/Library/Application Support/Google/Chrome/Profile 3/Local Storage/leveldb`, with the origin key `gachamon-save-v1` for `https://pokecatch-online.app`. Profile names and paths can change. LevelDB files are binary; prefer existing JSON backups when suitable. If current cache data is required, read only the game save key and do not inspect cookies, login databases, or unrelated origin data.

The save files are real player data. Never commit, publish, upload, overwrite, restore, or copy their identifiers or contents into documentation. Backups and runtime data are Git-ignored; preserve them. Do not use the game's UI to export another copy when an existing local backup or cache can answer the question. Do not interact with a live run to inspect its save.

## Useful source map

- `extension/content.js`: save reading, UI state, message handling and game page integration.
- `extension/save-bridge.js`: observes writes to the game save key and notifies the extension.
- `extension/features/auto-catch.js`, `capture-planner.js`, `berries.js`, `team-rotation.js`: feature logic.
- `extension/sidepanel.html`, `sidepanel.js`, `sidepanel.css`: extension interface.
- `extension/encounter-index.js`, `species-rates.js`, `pokemon-names.js`: generated/static game data.
- `src/`: TypeScript observer and prototype agent; `dist/` is generated build output.

## Working notes

- Do not use computer or browser UI automation, including Computer Use, to view or control apps or browser pages unless the user explicitly asks for it or you ask and receive permission first. Use CLI and service APIs for routine repository work when available.
- The current extension operates on the live game's local save. Read-only inspection is preferred. Never write to `gachamon-save-v1` directly or restore a backup unless the user explicitly asks.
- Check `git status` before editing. Preserve the user's existing changes and do not stage ignored save, runtime, diagnostic, release, or build artifacts.
- Existing `docs/` and `debug/extension-diagnostics/*.json` paths are ignored by `.gitignore`; do not force-add or unignore them without a clear request.
- Development commands are in `README.md` and `package.json`. Do not run tests unless the user asks for testing or verification.
- When adding or substantially changing a side-panel section, place an info icon immediately after its title and put the section's explanatory/help text in its tooltip. Reuse the existing `.info-help`, `.info-icon`, and `.help-text` pattern in `sidepanel.html`/`sidepanel.css` rather than adding a separate description paragraph.
- Make every feature and section in the side panel expandable/collapsible by default, using native `<details>`/`<summary>` where practical. Keep a section open initially only when the user asks for that or preserving its current visibility is necessary for the requested change.

## Side-panel UI quality standard

These standards apply to Codex and other agents working on `extension/sidepanel.*`; they do not depend on Cursor loading `.cursor/rules/ui-quality.mdc`.

- Preserve existing game behavior. Before editing, inspect the relevant markup, styles, state rendering, and working-tree changes.
- Keep a clear type and spacing scale, consistent colors and control styles, and a hierarchy that makes capture controls easiest to find. Reuse existing tokens and patterns; avoid one-off styling and decorative nesting.
- Keep CSS readable, consolidate repeated component styles, and remove selectors made obsolete by markup changes.
- Use semantic, keyboard-accessible controls with accessible names, visible focus, and clear active, disabled, empty, and error states. Help must work without hover. Check long Chinese labels and narrow side-panel widths for overflow.
- Respect reduced motion and do not use color as the only state signal.
- Prefer state-change messages to frequent polling. Avoid work while hidden and avoid rebuilding unchanged DOM regions. Do not add frameworks, large dependencies, remote fonts, imagery, or continuous effects without a concrete user benefit.
- For UI changes, inspect active, idle, empty, error, and disabled states at a narrow width when rendered verification is available. Report what was actually verified; do not claim a rendered check without seeing the rendered UI.
