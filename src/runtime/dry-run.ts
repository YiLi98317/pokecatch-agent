import { collectBrowserSnapshot, snapshotToGameState } from "../browser/browser-probe.js";
import { chooseAction } from "../core/decision-engine.js";

/**
 * Safe inspection entry point for a browser content script.
 * It never clicks, types, navigates, or mutates browser storage.
 */
export function inspectCurrentPage(): void {
  const snapshot = collectBrowserSnapshot();
  const state = snapshotToGameState(snapshot);
  const action = chooseAction(state);

  console.info("[pokecatch-agent] dry-run inspection", {
    snapshot: {
      url: snapshot.url,
      title: snapshot.title,
      visibleTextCharacters: snapshot.visibleText.length,
      localStorageKeys: snapshot.localStorageKeys,
      sessionStorageKeys: snapshot.sessionStorageKeys,
    },
    state,
    proposedAction: action,
  });
}
