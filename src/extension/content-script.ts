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

console.info("[pokecatch-agent] content script loaded", {
  url: snapshot.url,
  title: snapshot.title,
  visibleTextCharacters: visibleText.length,
  localStorageKeys,
  sessionStorageKeys,
  proposedAction: { type: "inspect" },
});

void fetch("http://127.0.0.1:8765/snapshot", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(snapshot),
}).catch((error: unknown) => {
  console.warn("[pokecatch-agent] local bridge unavailable", error);
});
