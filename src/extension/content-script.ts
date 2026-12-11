// This file is intentionally self-contained: Chrome content_scripts are loaded
// as classic scripts, so they cannot rely on ES module imports without bundling.
const visibleText = document.body?.innerText.slice(0, 20_000) ?? "";
const localStorageKeys = Object.keys(globalThis.localStorage ?? {}).sort();
const sessionStorageKeys = Object.keys(globalThis.sessionStorage ?? {}).sort();

console.info("[pokecatch-agent] content script loaded", {
  url: globalThis.location.href,
  title: document.title,
  visibleTextCharacters: visibleText.length,
  localStorageKeys,
  sessionStorageKeys,
  proposedAction: { type: "inspect" },
});
