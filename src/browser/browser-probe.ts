import type { GameState } from "../core/types.js";

export interface BrowserSnapshot {
  url: string;
  title: string;
  visibleText: string;
  localStorageKeys: string[];
  sessionStorageKeys: string[];
}

/** Collects non-mutating signals from the current page. Values are not dumped. */
export function collectBrowserSnapshot(
  page: Document = document,
  localStorageLike: Storage | undefined = globalThis.localStorage,
  sessionStorageLike: Storage | undefined = globalThis.sessionStorage,
): BrowserSnapshot {
  return {
    url: globalThis.location.href,
    title: page.title,
    visibleText: page.body?.innerText.slice(0, 20_000) ?? "",
    localStorageKeys: storageKeys(localStorageLike),
    sessionStorageKeys: storageKeys(sessionStorageLike),
  };
}

/** Initial conservative mapper; game-specific selectors will be added after inspection. */
export function snapshotToGameState(snapshot: BrowserSnapshot): GameState {
  const text = snapshot.visibleText.toLowerCase();
  const battleActive = /battle|fight|wild/.test(text);

  return {
    location: snapshot.url,
    battle: { active: battleActive },
  };
}

function storageKeys(storage: Storage | undefined): string[] {
  if (!storage) return [];

  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null) keys.push(key);
  }
  return keys.sort();
}
