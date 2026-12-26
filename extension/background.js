chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// Installed web-app windows do not show Chrome side panels. Open the same
// controls in a popup window, bound to the game tab that requested them.
const controlWindows = new Map();
chrome.windows.onRemoved.addListener(windowId => {
  for (const [tabId, id] of controlWindows) {
    if (id === windowId) controlWindows.delete(tabId);
  }
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GET_CALLING_GAME_TAB") {
    const tabId = sender.tab?.id;
    const url = sender.url || sender.tab?.url || "";
    sendResponse(url.startsWith("https://pokecatch-online.app/") && tabId != null ? { ok: true, tabId } : { ok: false });
    return false;
  }
  if (message?.type !== "OPEN_GAME_CONTROLS") return;
  const tabId = sender.tab?.id;
  if (!tabId || !(sender.url || sender.tab.url || "").startsWith("https://pokecatch-online.app/")) {
    sendResponse({ ok: false, error: "只能从 Poke'Catch 游戏页面打开助手。" });
    return;
  }
  (async () => {
    const existingId = controlWindows.get(tabId);
    if (existingId) {
      try {
        await chrome.windows.update(existingId, { focused: true });
        return { ok: true };
      } catch { controlWindows.delete(tabId); }
    }
    const url = chrome.runtime.getURL(`sidepanel.html?gameTabId=${tabId}`);
    const window = await chrome.windows.create({ url, type: "popup", width: 440, height: 760 });
    if (window?.id) controlWindows.set(tabId, window.id);
    return { ok: true };
  })().then(sendResponse, error => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
});

// Store each event durably until it has been appended to the authorized file.
// IndexedDB and file handles are shared with the extension side panel.
const openDb = (name, version, upgrade) => new Promise((resolve, reject) => {
  const request = indexedDB.open(name, version);
  request.onupgradeneeded = () => upgrade(request.result);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const requestResult = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const transactionDone = tx => new Promise((resolve, reject) => {
  tx.oncomplete = resolve;
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
});
let traceWrites = Promise.resolve();
async function appendTrace(entry) {
  const queue = await openDb("pokecatch-trace", 1, db => db.createObjectStore("entries", { autoIncrement: true }));
  try {
    if (entry) {
      const tx = queue.transaction("entries", "readwrite");
      tx.objectStore("entries").add(entry);
      await transactionDone(tx);
    }
    const handles = await openDb("pokecatch-diagnostics", 1, db => db.createObjectStore("handles"));
    let directory;
    try {
      directory = await requestResult(handles.transaction("handles", "readonly").objectStore("handles").get("projectDirectory"));
    } finally { handles.close(); }
    if (!directory || await directory.queryPermission({ mode: "readwrite" }) !== "granted") {
      await chrome.storage.local.set({ pokeCatchTraceNeedsAuthorization: true });
      return;
    }
    await chrome.storage.local.set({ pokeCatchTraceNeedsAuthorization: false });
    const read = queue.transaction("entries", "readonly").objectStore("entries");
    const keys = await requestResult(read.getAllKeys());
    if (!keys.length) return;
    const values = await requestResult(queue.transaction("entries", "readonly").objectStore("entries").getAll());
    const file = await directory.getFileHandle("capture-trace.ndjson", { create: true });
    const current = await file.getFile();
    const writer = await file.createWritable({ keepExistingData: true });
    try {
      await writer.seek(current.size);
      await writer.write(values.map(value => JSON.stringify(value)).join("\n") + "\n");
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
    const remove = queue.transaction("entries", "readwrite");
    for (const key of keys) remove.objectStore("entries").delete(key);
    await transactionDone(remove);
  } finally { queue.close(); }
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "POKECATCH_TRACE" && message?.type !== "POKECATCH_TRACE_FLUSH") return;
  if (message.type === "POKECATCH_TRACE" && !sender.tab && sender.id !== chrome.runtime.id) return;
  const entry = message.type === "POKECATCH_TRACE"
    ? { at: new Date().toISOString(), source: sender.tab ? "game" : "sidepanel", tabId: sender.tab?.id ?? null, ...message.entry } : null;
  traceWrites = traceWrites.catch(() => {}).then(() => appendTrace(entry));
  traceWrites.then(() => sendResponse({ ok: true }), async error => {
    await chrome.storage.local.set({ pokeCatchTraceWriteError: String(error?.message || error) }).catch(() => {});
    sendResponse({ ok: false });
  });
  return true;
});
