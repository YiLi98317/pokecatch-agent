const $ = (selector) => document.querySelector(selector);
let activeTabId = null;
let connected = false;
let lastState = null;

chrome.tabs.query({ active: true, lastFocusedWindow: true }, async (tabs) => {
  activeTabId = tabs[0]?.id ?? null;
  await refresh();
  setInterval(refresh, 1000);
});

$("#target").addEventListener("change", async () => {
  const target = $("#target").value.trim();
  await chrome.storage.local.set({ target });
  await send({ type: "SET_TARGET", target });
});

$("#rawDetails").addEventListener("toggle", async () => {
  if (!$("#rawDetails").open) return;
  const data = await send({ type: "GET_RAW" });
  if (data) $("#raw").textContent = JSON.stringify(data, null, 2);
});

$("#captureToggle").addEventListener("change", async () => {
  const target = $("#target").value.trim();
  await send({ type: "SET_CAPTURE", enabled: $("#captureToggle").checked, target });
  await refresh();
});

$("#rotationToggle").addEventListener("change", async () => {
  await send({ type: "SET_AUTO_LEVEL", enabled: $("#rotationToggle").checked });
  await refresh();
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "POKECATCH_STATE" && (sender.tab?.id === activeTabId || sender.id === chrome.runtime.id)) {
    render(message.state);
  }
});

async function send(message) {
  if (activeTabId == null) return null;
  try {
    return await chrome.tabs.sendMessage(activeTabId, message);
  } catch {
    connected = false;
    renderConnection();
    return null;
  }
}

async function refresh() {
  if (activeTabId == null) return;
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tabs[0]?.id !== activeTabId) {
    activeTabId = tabs[0]?.id ?? null;
    lastState = null;
  }
  if (activeTabId == null) return;
  const tab = tabs[0];
  if (!tab?.url?.startsWith("https://pokecatch-online.app/")) {
    connected = false;
    renderConnection();
    return;
  }
  const state = await send({ type: "GET_STATE" });
  if (state) {
    connected = true;
    render(state);
  }
  renderConnection();
}

function render(state) {
  if (!state) return;
  lastState = state;
  if (state.target && document.activeElement !== $("#target")) $("#target").value = state.target;
  $("#target").disabled = Boolean(state.captureActive);
  $("#captureToggle").checked = Boolean(state.captureActive);
  $("#rotationToggle").checked = Boolean(state.autoLevelEnabled);
  $("#runBadge").textContent = state.phase || "空闲";
  $("#runBadge").className = "badge" + (state.captureActive ? " active" : "");
  $("#message").textContent = state.message || (state.captureActive ? "正在运行，直到捕获目标或手动关闭。" : "自动捕捉已关闭。");
  $("#cycle").textContent = state.cycleStrategy || "—";
  $("#rotationStatus").textContent = state.rotationStatus || "已关闭。";
  renderQueue(state.pendingTeamSwaps || []);
  renderEvents(state.events || []);
  $("#raw").textContent = JSON.stringify(state.raw || {}, null, 2);
  renderConnection();
}

function renderQueue(swaps) {
  const node = $("#queue");
  node.replaceChildren();
  for (const swap of swaps) {
    const item = document.createElement("div");
    item.className = "queue-item";
    const pair = document.createElement("div");
    pair.className = "queue-pair";
    const outgoing = document.createElement("strong");
    outgoing.textContent = `${swap.from || "未知宝可梦"} Lv.${swap.fromLevel ?? "?"}`;
    const arrow = document.createElement("span");
    arrow.className = "muted";
    arrow.textContent = "→";
    const incoming = document.createElement("strong");
    incoming.textContent = `${swap.to || "未知宝可梦"} Lv.${swap.toLevel ?? "?"}`;
    pair.append(outgoing, arrow, incoming);
    const timing = document.createElement("small");
    timing.className = "muted";
    timing.textContent = "下一个宝可梦中心生效";
    item.append(pair, timing);
    node.append(item);
  }
  if (!node.children.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "暂无待生效替换。";
    node.append(empty);
  }
}

function renderEvents(events) {
  const node = $("#events");
  node.replaceChildren();
  for (const event of [...events].reverse().slice(0, 30)) {
    const item = document.createElement("li");
    const time = event.at ? `${new Date(event.at).toLocaleTimeString()} · ` : "";
    const progress = event.progress ? ` · ${event.progress.step}/${event.progress.total}` : "";
    item.textContent = `${time}${event.stage || "游戏"}${progress}${event.activity ? ` · ${event.activity}` : ""}${event.targetStatus ? ` · ${event.targetStatus}` : ""}`;
    node.append(item);
  }
  if (!node.children.length) {
    const empty = document.createElement("li");
    empty.className = "muted";
    empty.textContent = "暂无事件。";
    node.append(empty);
  }
}

function renderConnection() {
  $("#connection").textContent = connected ? "已连接到当前游戏页面。" : "请打开 pokecatch-online.app 以连接。";
}
