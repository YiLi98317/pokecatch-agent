const $ = (selector) => document.querySelector(selector);
let activeTabId = null;
let connected = false;
let lastState = null;
let reconnectPromise = null;
let lastReconnectAt = 0;

// Store the species name while displaying its national number in suggestions.
const targetNames = new Map();
const targetIds = new Map();
for (const [id, names] of Object.entries(pokemonSpeciesNames)) {
  const name = names[0];
  if (!name) continue;
  const label = `${name} (#${id})`;
  targetNames.set(label, name);
  targetIds.set(name, id);
  const option = document.createElement("option");
  option.value = label;
  $("#pokemonTargets").append(option);
}

function normalizeTarget(value) {
  const trimmed = value.trim();
  const id = /^#?(\d+)$/.exec(trimmed)?.[1];
  return targetNames.get(trimmed) || (id && pokemonSpeciesNames[id]?.[0]) || trimmed;
}

for (const help of document.querySelectorAll(".chance-help")) {
  const button = help.querySelector("button");
  button.addEventListener("click", () => {
    const pinned = help.classList.toggle("pinned");
    button.setAttribute("aria-expanded", String(pinned));
  });
  button.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      help.classList.remove("pinned");
      button.setAttribute("aria-expanded", "false");
      button.blur();
    }
  });
}

chrome.tabs.query({ active: true, lastFocusedWindow: true }, async (tabs) => {
  activeTabId = tabs[0]?.id ?? null;
  await refresh();
  setInterval(refresh, 1000);
});

$("#target").addEventListener("change", async () => {
  const target = normalizeTarget($("#target").value);
  $("#target").value = target;
  await chrome.storage.local.set({ target });
  await send({ type: "SET_TARGET", target, targetId: targetIds.get(target) });
});

$("#captureToggle").addEventListener("change", async () => {
  if (!$("#captureToggle").checked) $("#captureRates").hidden = true;
  const target = normalizeTarget($("#target").value);
  $("#target").value = target;
  await send({ type: "SET_CAPTURE", enabled: $("#captureToggle").checked, target, targetId: targetIds.get(target) });
  await refresh();
});

$("#rotationToggle").addEventListener("change", async () => {
  await send({ type: "SET_AUTO_LEVEL", enabled: $("#rotationToggle").checked });
  await refresh();
});

$("#berryToggle").addEventListener("change", saveBerrySettings);

async function saveBerrySettings() {
  const optional = [...document.querySelectorAll("#berryRows input:checked")].map((input) => input.value);
  const rarity = $("#rarityEnabled");
  const rarityChoice = $("#rarityChoice");
  if (rarity?.checked && rarityChoice?.value) optional.push(rarityChoice.value);
  await send({ type: "SET_BERRIES", enabled: $("#berryToggle").checked, optional });
  await refresh();
}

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
      await chrome.scripting.executeScript({ target: { tabId: activeTabId }, files: ["species-rates.js", "encounter-index.js", "features/capture-planner.js", "features/auto-catch.js", "features/team-rotation.js", "features/berries.js", "content.js"] });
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
  $("#captureRates").hidden = !state.captureActive;
  $("#rotationToggle").checked = Boolean(state.autoLevelEnabled);
  $("#runBadge").textContent = state.phase || "空闲";
  $("#runBadge").className = "badge" + (state.captureActive ? " active" : "");
  $("#message").textContent = state.message === "自动捕捉已关闭。" ? "" : state.message || "";
  $("#planStatus").textContent = state.planStatus || "";
  $("#captureBerryStatus").textContent = state.captureBerryStatus || "";
  $("#captureChance").textContent = state.captureChance || "暂无可用数据";
  $("#captureHelp").textContent = state.captureDetails || "暂无捕获率数据。";
  const run = state.currentEncounter;
  const ratePercent = value => Number.isFinite(value) ? (value * 100).toFixed(2) + "%" : "暂无可用数据";
  $("#stepChance").textContent = run?.complete
    ? ratePercent(run.perStep)
    : "暂无可用数据";
  const contributions = (run?.contributions || []).filter(route => route.share > 0).map(route =>
    `${route.name}  ${route.count}/${run.total} × ${ratePercent(route.share)}`);
  $("#stepHelp").textContent = run?.complete && run.wild
    ? [
      `总步骤 ${run.total}，野生步骤 ${run.wild}`,
      "各路线野生步数 ÷ 总步骤 × 目标占比，结果相加。",
      ...contributions,
      `合计 ${ratePercent(run.perStep)}（按当前时间、天气和加成估算）`
    ].join("\n")
    : run?.reason || "暂时无法计算本轮遭遇率。";
  renderCycle(state.cycleStrategy || []);
  $("#rotationStatus").textContent = state.rotationStatus || "已关闭。";
  renderQueue(state.pendingTeamSwaps || []);
  renderBerries(state.berryAutomation);
  renderEvents(state.events || []);
  renderConnection();
}

function renderCycle(groups) {
  const node = $("#cycle");
  node.replaceChildren();
  if (!groups.length) {
    node.textContent = lastState?.savedLoopKeys === null ? "无法读取游戏存档" : "未选择循环关卡";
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
    outgoing.textContent = swap.uid ? `${swap.from || "未知宝可梦"} Lv.${swap.fromLevel ?? "?"}` : "空位";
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

function renderBerries(automation) {
  if (!automation) return;
  $("#berryToggle").checked = Boolean(automation.enabled);
  $("#berryStatus").textContent = automation.status;
  const container = $("#berryRows");
  if (!container.children.length) {
    for (const row of automation.rows.filter((entry) => entry.family !== "rare")) {
      const item = document.createElement("div");
      item.className = "berry-item";
      item.dataset.key = row.key;
      const heading = document.createElement("div");
      heading.className = "berry-heading";
      const title = document.createElement("strong");
      title.textContent = row.name;
      heading.append(title);
      if (!row.required) {
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.setAttribute("role", "switch");
        toggle.value = row.key;
        toggle.setAttribute("aria-label", row.name);
        toggle.addEventListener("change", saveBerrySettings);
        heading.append(toggle);
      }
      const detail = document.createElement("small");
      detail.className = "muted";
      const status = document.createElement("small");
      status.className = "muted";
      item.append(heading, detail, status);
      container.append(item);
    }
    const item = document.createElement("div");
    item.className = "berry-item";
    item.id = "rarityItem";
    const heading = document.createElement("div");
    heading.className = "berry-heading";
    const title = document.createElement("strong");
    title.textContent = "稀有度调整";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.id = "rarityEnabled";
    toggle.setAttribute("aria-label", "启用稀有度调整");
    heading.append(title, toggle);
    const select = document.createElement("select");
    select.id = "rarityChoice";
    select.setAttribute("aria-label", "选择稀有度树果");
    for (const row of automation.rows.filter((entry) => entry.family === "rare")) {
      const option = document.createElement("option");
      option.value = row.key;
      const tier = ({ "cheri-berry": "仅普通", "bluk-berry": "罕见 ×2", "nanab-berry": "稀有 ×2" })[row.key];
      option.textContent = tier + " · " + row.label;
      select.append(option);
    }
    const status = document.createElement("small");
    status.className = "muted";
    item.append(heading, select, status);
    container.append(item);
    toggle.addEventListener("change", saveBerrySettings);
    select.addEventListener("change", saveBerrySettings);
  }
  const describe = (row) => {
    const quantity = row.quantity == null ? "未知" : String(row.quantity) +
      (row.fallback ? " / " + row.fallbackQuantity : "");
    const minutes = Math.max(0, Math.ceil((row.until - Date.now()) / 60000));
    return "背包 " + quantity + " · " +
      (minutes ? (row.matching ? "生效中" : "同类加成生效中") + " · 剩余 " + minutes + " 分钟" : "未生效");
  };
  for (const row of automation.rows.filter((entry) => entry.family !== "rare")) {
    const item = [...container.children].find((child) => child.dataset.key === row.key);
    if (!item) continue;
    const toggle = item.querySelector("input");
    if (toggle) toggle.checked = row.enabled;
    item.children[1].textContent = row.label + " · " + row.effect;
    item.children[2].textContent = describe(row);
  }
  const rarity = automation.rows.filter((entry) => entry.family === "rare");
  const selected = rarity.find((row) => row.enabled);
  $("#rarityEnabled").checked = Boolean(selected);
  if (selected) $("#rarityChoice").value = selected.key;
  const chosen = rarity.find((row) => row.key === $("#rarityChoice").value);
  if (chosen) $("#rarityItem small").textContent = chosen.effect + " · " + describe(chosen);
}

function renderEvents(events) {
  const node = $("#events");
  node.replaceChildren();
  for (const event of [...events].filter(isRecentActivityEvent).reverse().slice(0, 30)) {
    const item = document.createElement("li");
    const time = event.at ? `${new Date(event.at).toLocaleTimeString()} · ` : "";
    const outcome = ({ encounter: "遭遇中", capture: "已捕获", failed: "未捕获", unknown: "未捕获" })[event.action];
    const description = `异色 ${formatPokemonName(event.pokemon)} · ${outcome}`;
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

function formatPokemonName(pokemon) {
  const match = /^#(\d+)$/.exec(pokemon);
  if (!match) return pokemon;
  const names = pokemonSpeciesNames[match[1]];
  if (!names) return pokemon;
  const label = names[0];
  return label ? `${label} (#${match[1]})` : pokemon;
}

function isRecentActivityEvent(event) {
  return Boolean(event && event.kind === "wild" && event.shiny &&
    typeof event.pokemon === "string" && ["encounter", "capture", "failed", "unknown"].includes(event.action));
}

function renderConnection() {
  $("#connection").textContent = connected ? "已连接到当前游戏页面。" : "请打开 pokecatch-online.app 以连接。";
}
