const $ = (selector) => document.querySelector(selector);
let activeTabId = null;
let connected = false;
let lastState = null;
let reconnectPromise = null;
let lastReconnectAt = 0;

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

$("#clearEvents").addEventListener("click", async () => {
  await send({ type: "CLEAR_EVENTS" });
  await chrome.storage.local.set({ pokeCatchEvents: [] });
  renderEvents([]);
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
    if (message?.type === "GET_STATE" && await reconnectContentScript()) {
      try {
        return await chrome.tabs.sendMessage(activeTabId, message);
      } catch {}
    }
    return null;
  }
}

async function reconnectContentScript() {
  if (reconnectPromise) return reconnectPromise;
  if (Date.now() - lastReconnectAt < 3000) return false;
  lastReconnectAt = Date.now();
  reconnectPromise = (async () => {
    try {
      await chrome.scripting.executeScript({ target: { tabId: activeTabId }, world: "MAIN", files: ["save-bridge.js"] });
      await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        func: () => { delete window.__pokeCatchHelperLoaded; },
      });
      await chrome.scripting.executeScript({ target: { tabId: activeTabId }, files: ["content.js"] });
      return true;
    } catch {
      return false;
    } finally {
      reconnectPromise = null;
    }
  })();
  return reconnectPromise;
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
  renderCycle(state.cycleStrategy || []);
  $("#rotationStatus").textContent = state.rotationStatus || "已关闭。";
  renderQueue(state.pendingTeamSwaps || []);
  renderEvents(state.events || []);
  $("#raw").textContent = JSON.stringify(state.raw || {}, null, 2);
  renderConnection();
}

function renderCycle(groups) {
  const node = $("#cycle");
  node.replaceChildren();
  if (!groups.length) {
    node.textContent = lastState?.raw?.savedLoopKeys === null ? "无法读取游戏存档" : "未选择循环关卡";
    return;
  }
  for (const group of groups) {
    const region = document.createElement("div");
    region.className = "cycle-region";
    const heading = document.createElement("strong");
    heading.textContent = group.region;
    const stages = document.createElement("ul");
    for (const name of group.stages) {
      const stage = document.createElement("li");
      stage.textContent = name;
      stages.append(stage);
    }
    region.append(heading, stages);
    node.append(region);
  }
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
}

function renderEvents(events) {
  const node = $("#events");
  node.replaceChildren();
  for (const event of [...events].filter(isRecentActivityEvent).reverse().slice(0, 30)) {
    const item = document.createElement("li");
    const time = event.at ? `${new Date(event.at).toLocaleTimeString()} · ` : "";
    const description = event.kind === "defeat"
      ? `在${event.location || "未知关卡"}被击败`
      : event.kind === "stage"
        ? `开始新关卡：${event.location || "未知关卡"}`
        : `${event.shiny ? "异色" : ""}${event.pokemon} · ${event.action === "encounter" ? "遭遇" : event.action === "failed" ? "未捕获" : "捕获"}`;
    item.textContent = `${time}${description}`;
    node.append(item);
  }
  if (!node.children.length) {
    const empty = document.createElement("li");
    empty.className = "muted";
    empty.textContent = "暂无活动记录。";
    node.append(empty);
  }
}

function isRecentActivityEvent(event) {
  return Boolean(event && (
    (event.kind === "wild" && typeof event.pokemon === "string" && (
      event.action === "capture" || (event.shiny && ["encounter", "failed"].includes(event.action))
    ))
    || ["defeat", "stage"].includes(event.kind)
  ));
}

function renderConnection() {
  $("#connection").textContent = connected ? "已连接到当前游戏页面。" : "请打开 pokecatch-online.app 以连接。";
}
