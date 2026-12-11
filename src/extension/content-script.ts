// This file is intentionally self-contained: Chrome content_scripts are loaded
// as classic scripts, so they cannot rely on ES module imports without bundling.
const visibleText = document.body?.innerText.slice(0, 20_000) ?? "";
const localStorageKeys = Object.keys(globalThis.localStorage ?? {}).sort();
const sessionStorageKeys = Object.keys(globalThis.sessionStorage ?? {}).sort();
const snapshot = {
  capturedAt: new Date().toISOString(),
  url: globalThis.location.href,
  title: document.title,
  visibleText,
  localStorageKeys,
  sessionStorageKeys,
};

declare const chrome: {
  runtime: {
    sendMessage: (message: unknown, callback?: (response?: unknown) => void) => void;
  };
};

console.info("[pokecatch-agent] content script loaded", {
  url: snapshot.url,
  title: snapshot.title,
  visibleTextCharacters: visibleText.length,
  localStorageKeys,
  sessionStorageKeys,
  proposedAction: { type: "inspect" },
});

chrome.runtime.sendMessage({ type: "snapshot", snapshot }, (response) => {
  if (response && typeof response === "object" && "error" in response) {
    console.warn("[pokecatch-agent] local bridge unavailable", response);
  }
});
