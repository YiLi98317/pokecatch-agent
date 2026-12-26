const $ = (selector) => document.querySelector(selector);
const gameTabIdParam = new URLSearchParams(location.search).get("gameTabId");
const pinnedGameTabId = /^\d+$/.test(gameTabIdParam || "") ? Number(gameTabIdParam) : null;
let activeTabId = pinnedGameTabId;
let connected = false;
let lastState = null;
let reconnectPromise = null;
let lastReconnectAt = 0;
let connectionError = null;
let berryRefreshTimer = null;
let cycleSignature = null;
let queueSignature = null;
let eventsSignature = null;
let questSignature = null;

function setText(selector, value) {
  const node = $(selector);
  const text = String(value ?? "");
  if (node && node.textContent !== text) node.textContent = text;
}

function openDiagnosticsDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("pokecatch-diagnostics", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("handles");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开诊断设置存储。"));
  });
}

async function diagnosticsDirectoryHandle(forceChoose = false) {
  const db = await openDiagnosticsDb();
  try {
    const existing = await new Promise((resolve, reject) => {
      const request = db.transaction("handles", "readonly").objectStore("handles").get("projectDirectory");
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("无法读取已授权的文件夹。"));
    });
    const handle = forceChoose || !existing
      ? await window.showDirectoryPicker({ id: "pokecatch-extension-diagnostics", mode: "readwrite" })
      : existing;
    if (handle.name !== "extension-diagnostics") {
      if (!existing) throw new Error("请在项目的 debug 文件夹中选择 extension-diagnostics。");
      throw new Error("已授权文件夹名称不是 extension-diagnostics，请清除后重新授权。");
    }
    let permission = await handle.queryPermission({ mode: "readwrite" });
    if (permission !== "granted") permission = await handle.requestPermission({ mode: "readwrite" });
    if (permission !== "granted") throw new Error("没有获得项目文件夹写入权限。");
    if (!existing || forceChoose) await new Promise((resolve, reject) => {
      const request = db.transaction("handles", "readwrite").objectStore("handles").put(handle, "projectDirectory");
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error || new Error("无法保存文件夹授权。"));
    });
    return handle;
  } finally { db.close(); }
}

function showTraceAuthorizationWarning(required) {
  $("#traceWarning").hidden = !required;
}
function tracePanelAction(event, details = {}) {
  try {
    const request = chrome.runtime.sendMessage({ type: "POKECATCH_TRACE", entry: {
      event, feature: "sidepanel", visibility: document.visibilityState, details,
    } });
    if (request?.catch) request.catch(() => {});
  } catch {}
}
chrome.storage.local.get({ pokeCatchTraceNeedsAuthorization: true }, result => showTraceAuthorizationWarning(result.pokeCatchTraceNeedsAuthorization));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.pokeCatchTraceNeedsAuthorization) showTraceAuthorizationWarning(changes.pokeCatchTraceNeedsAuthorization.newValue);
});
chrome.runtime.sendMessage({ type: "POKECATCH_TRACE_FLUSH" }).catch(() => {});

$("#resetDiagnosticsFolder").addEventListener("click", async () => {
  try {
    await diagnosticsDirectoryHandle(true);
    await chrome.runtime.sendMessage({ type: "POKECATCH_TRACE_FLUSH" });
    await chrome.storage.local.set({ pokeCatchTraceNeedsAuthorization: false });
  } catch {
    await chrome.storage.local.set({ pokeCatchTraceNeedsAuthorization: true });
  }
});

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
const rotomForms = [
  ["47901", "洛托姆（加热形态）"],
  ["47902", "洛托姆（清洗形态）"],
  ["47903", "洛托姆（结冰形态）"],
  ["47904", "洛托姆（旋转形态）"],
  ["47905", "洛托姆（切割形态）"],
];
for (const [id, name] of rotomForms) {
  targetNames.set(name, name);
  targetIds.set(name, id);
  const option = document.createElement("option");
  option.value = name;
  $("#pokemonTargets").append(option);
}

function normalizeTarget(value) {
  const trimmed = value.trim();
  const id = /^#?(\d+)$/.exec(trimmed)?.[1];
  return targetNames.get(trimmed) || (id && pokemonSpeciesNames[id]?.[0]) || trimmed;
}

for (const help of document.querySelectorAll(".chance-help, .info-help")) {
  const button = help.querySelector("button");
  button.addEventListener("click", event => {
    if (help.closest("summary")) event.stopPropagation();
    const pinned = help.classList.toggle("pinned");
    button.setAttribute("aria-expanded", String(pinned));
    if (!pinned) button.blur();
  });
  button.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      help.classList.remove("pinned");
      button.setAttribute("aria-expanded", "false");
      button.blur();
    }
  });
}

function syncBerryRefresh() {
  if (berryRefreshTimer) clearInterval(berryRefreshTimer);
  berryRefreshTimer = null;
  if (document.visibilityState === "visible" && $("#berrySettings").open) {
    berryRefreshTimer = setInterval(() => { void refresh(); }, 60_000);
  }
}
$("#berrySettings").addEventListener("toggle", syncBerryRefresh);
document.addEventListener("visibilitychange", () => {
  syncBerryRefresh();
  if (document.visibilityState === "visible") void refresh();
});

chrome.tabs.onActivated.addListener(() => { if (pinnedGameTabId == null) void refresh(); });
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && (changeInfo.status === "complete" || changeInfo.url)) void refresh();
});
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeTabId) {
    activeTabId = null;
    lastState = null;
    connected = false;
    connectionError = "游戏窗口已关闭。";
    renderConnection();
  }
});

if (pinnedGameTabId == null) {
  chrome.tabs.query({ active: true, lastFocusedWindow: true }, async (tabs) => {
    activeTabId = tabs[0]?.id ?? null;
    await refresh();
  });
} else void refresh();

$("#target").addEventListener("change", async () => {
  const target = normalizeTarget($("#target").value);
  $("#target").value = target;
  const targetId = targetIds.get(target);
  if (/^4790[1-5]$/.test(String(targetId || ""))) {
    $("#specialTarget").value = targetId;
    await chrome.storage.local.set({ specialRotomTargetId: targetId });
  }
  await chrome.storage.local.set({ target });
  await send({ type: "SET_TARGET", target, targetId });
});

$("#captureToggle").addEventListener("change", async () => {
  if (!$("#captureToggle").checked) $("#captureRates").hidden = true;
  const target = normalizeTarget($("#target").value);
  $("#target").value = target;
  await send({ type: "SET_CAPTURE", enabled: $("#captureToggle").checked, target, targetId: targetIds.get(target) });
  await refresh();
});

$("#roamCaptureToggle").addEventListener("change", async () => {
  const target = normalizeTarget($("#target").value);
  $("#target").value = target;
  await send({ type: "SET_ROAM_CAPTURE", enabled: $("#roamCaptureToggle").checked, target, targetId: targetIds.get(target) });
  await refresh();
});

$("#specialCaptureToggle").addEventListener("change", async () => {
  const target = $("#specialTarget").selectedOptions[0]?.textContent || "洛托姆";
  $("#target").value = target;
  await chrome.storage.local.set({ target });
  await send({ type: "SET_SPECIAL_CAPTURE", enabled: $("#specialCaptureToggle").checked, target, targetId: $("#specialTarget").value });
  await refresh();
});

$("#specialTarget").addEventListener("change", async () => {
  const targetId = $("#specialTarget").value;
  const target = $("#specialTarget").selectedOptions[0]?.textContent || "洛托姆";
  $("#target").value = target;
  await chrome.storage.local.set({ specialRotomTargetId: targetId, target });
  await send({ type: "SET_TARGET", target, targetId });
});
chrome.storage.local.get({ specialRotomTargetId: "47904" }, stored => {
  if ([...$("#specialTarget").options].some(option => option.value === stored.specialRotomTargetId)) {
    $("#specialTarget").value = stored.specialRotomTargetId;
  }
});

$("#rotationToggle").addEventListener("change", async () => {
  await send({ type: "SET_AUTO_LEVEL", enabled: $("#rotationToggle").checked });
  await refresh();
});

$("#berryToggle").addEventListener("change", saveBerrySettings);

$("#questItems").addEventListener("click", async (event) => {
  const button = event.target instanceof Element ? event.target.closest("button[data-quest-action]") : null;
  if (!button || button.disabled) return;
  button.disabled = true;
  button.textContent = "正在检查…";
  const result = await send({ type: "START_DAILY_RAID" });
  if (!result?.ok && result?.message) setText("#raidActionFeedback", result.message);
  button.disabled = false;
  button.textContent = "自动团体战";
});

async function saveBerrySettings() {
  const optional = [...document.querySelectorAll("#berryRows input:checked")].map((input) => input.value);
  const rarity = $("#rarityEnabled");
  const rarityChoice = $("#rarityChoice");
  if (rarity?.checked && rarityChoice?.value) optional.push(rarityChoice.value);
  await send({ type: "SET_BERRIES", enabled: $("#berryToggle").checked, optional });
  await refresh();
}

$("#clearEvents").addEventListener("click", async () => {
  tracePanelAction("activity.clear_requested");
  await send({ type: "CLEAR_EVENTS" });
  await chrome.storage.local.set({ pokeCatchEvents: [] });
  renderEvents([]);
});

$("#exportSave").addEventListener("click", async () => {
  tracePanelAction("save.backup_started");
  const button = $("#exportSave");
  const status = $("#saveExportStatus");
  button.disabled = true;
  status.textContent = "正在读取当前游戏存档…";
  try {
    const result = await send({ type: "EXPORT_GAME_SAVE" });
    if (!result?.ok) throw new Error(result?.error || connectionError || "无法读取当前游戏存档。");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `pokecatch-save-${timestamp}.json`;
    const url = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(result.save, null, 2))}`;
    await chrome.downloads.download({ url, filename, saveAs: true });
    tracePanelAction("save.backup_completed", { filename });
    status.textContent = `已开始保存存档备份 ${filename}。`;
  } catch (error) {
    tracePanelAction("save.backup_failed", { error: String(error?.message || error) });
    status.textContent = error?.message?.includes("USER_CANCELED")
      ? "已取消保存；没有写入备份文件。"
      : error instanceof Error ? error.message : String(error);
  } finally {
    button.disabled = false;
  }
});

const importSaveFile = $("#importSaveFile");
$("#restoreLatestSave").addEventListener("click", () => {
  tracePanelAction("save.restore_started");
  $("#saveExportStatus").textContent = "请选择要加载的存档备份…";
  importSaveFile.value = "";
  importSaveFile.click();
});

importSaveFile.addEventListener("cancel", () => {
  $("#saveExportStatus").textContent = "已取消加载；当前存档未更改。";
  tracePanelAction("save.restore_cancelled");
});

importSaveFile.addEventListener("change", async () => {
  const file = importSaveFile.files?.[0];
  const button = $("#restoreLatestSave"), status = $("#saveExportStatus");
  if (!file) {
    status.textContent = "已取消加载；当前存档未更改。";
    tracePanelAction("save.restore_cancelled");
    return;
  }
  button.disabled = true;
  try {
    const backup = JSON.parse(await file.text());
    if (!backup || !Array.isArray(backup.mons) || !Array.isArray(backup.team) || !backup.adv) {
      throw new Error("存档备份文件格式无效。");
    }
    if (!window.confirm(`将用 ${file.name} 替换当前浏览器中的本地游戏存档，并刷新游戏页面。请确认已退出 Google/Discord 账号，以免该账号同步覆盖测试副本。继续吗？`)) {
      tracePanelAction("save.restore_cancelled", { filename: file.name });
      status.textContent = "已取消恢复；当前存档未更改。";
      return;
    }
    const result = await send({ type: "RESTORE_GAME_SAVE", save: backup });
    if (!result?.ok) throw new Error(result?.error || connectionError || "恢复存档失败。");
    tracePanelAction("save.restore_completed", { filename: file.name });
    status.textContent = `正在从 ${file.name} 恢复本地存档并刷新游戏…`;
  } catch (error) {
    tracePanelAction("save.restore_failed", { error: String(error?.message || error) });
    status.textContent = error instanceof Error ? error.message : String(error);
  } finally { button.disabled = false; }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "POKECATCH_STATE" && (sender.tab?.id === activeTabId || (sender.tab == null && sender.id === chrome.runtime.id))) {
    render(message.state);
  }
});

async function send(message) {
  if (activeTabId == null) return null;
  try {
    return await chrome.tabs.sendMessage(activeTabId, message);
  } catch (error) {
    connected = false;
    connectionError = error instanceof Error ? error.message : String(error);
    renderConnection();
    if (await reconnectContentScript()) {
      try {
        const response = await chrome.tabs.sendMessage(activeTabId, message);
        connectionError = null;
        return response;
      } catch (retryError) {
        connectionError = retryError instanceof Error ? retryError.message : String(retryError);
      }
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
    } catch (error) {
      connectionError = error instanceof Error ? error.message : String(error);
      return false;
    } finally {
      reconnectPromise = null;
    }
  })();
  return reconnectPromise;
}

async function refresh() {
  if (activeTabId == null) return;
  let tab;
  if (pinnedGameTabId != null) {
    try { tab = await chrome.tabs.get(pinnedGameTabId); }
    catch {
      activeTabId = null;
      connected = false;
      connectionError = "游戏窗口已关闭。";
      renderConnection();
      return;
    }
  } else {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tabs[0]?.id !== activeTabId) {
      activeTabId = tabs[0]?.id ?? null;
      lastState = null;
    }
    tab = tabs[0];
  }
  if (activeTabId == null) return;
  if (!tab?.url?.startsWith("https://pokecatch-online.app/")) {
    connected = false;
    connectionError = "请切换到 Poke'Catch 游戏页面。";
    renderConnection();
    return;
  }
  const state = await send({ type: "GET_STATE" });
  if (state) {
    connected = true;
    connectionError = null;
    render(state);
  } else {
    connected = false;
  }
  renderConnection();
}

function render(state) {
  if (!state) return;
  lastState = state;
  if (state.target && document.activeElement !== $("#target")) $("#target").value = state.target;
  const specialRotomSelected = /^4790[1-5]$/.test(String(state.targetId || ""));
  $("#target").disabled = Boolean(state.captureActive);
  $("#captureToggle").disabled = specialRotomSelected || Boolean(state.captureActive && state.captureMode !== "route");
  $("#roamCaptureToggle").disabled = specialRotomSelected || Boolean(state.captureActive && state.captureMode !== "roaming");
  $("#specialCaptureToggle").disabled = Boolean(state.captureActive && state.captureMode !== "special");
  if (specialRotomSelected && $("#specialTarget").value !== String(state.targetId)) $("#specialTarget").value = String(state.targetId);
  $("#specialTarget").disabled = Boolean(state.captureActive);
  $("#captureToggle").checked = Boolean(state.captureActive && state.captureMode === "route");
  $("#roamCaptureToggle").checked = Boolean(state.captureActive && state.captureMode === "roaming");
  $("#specialCaptureToggle").checked = Boolean(state.captureActive && state.captureMode === "special");
  const roaming = state.captureMode === "roaming";
  const specialMode = state.captureMode === "special";
  const special = specialMode || specialRotomSelected;
  $("#captureRates").hidden = !state.captureActive || roaming;
  $("#rotationToggle").checked = Boolean(state.autoLevelEnabled);
  setText("#runBadge", state.phase || "空闲");
  $("#runBadge").className = "badge" + (state.captureActive ? " active" : "");
  setText("#message", roaming || special || state.message === "自动捕捉已关闭。" ? "" : state.message || "");
  setText("#planStatus", state.planStatus || "");
  setText("#captureBerryStatus", roaming ? "" : state.captureBerryStatus || "");
  const roamingError = roaming && Boolean(state.errorMessage) && (state.phase === "错误" || state.phase === "error");
  setText("#roamMessage", roamingError ? state.errorMessage : "");
  $("#roamMessage").classList.toggle("error-message", roamingError);
  setText("#roamStatus", state.roamingStatus || "");
  setText("#roamEncounterCount", roaming && state.targetId
    ? `累计漫游遭遇次数：${Number.isFinite(state.roamingEncounterCount) ? state.roamingEncounterCount : "暂无存档记录"}`
    : "");
  setText("#roamCaptureBerryStatus", roaming ? state.captureBerryStatus || "" : "");
  setText("#roamBerryStatus", roaming ? state.roamingBerryStatus || "" : "");
  setText("#specialMessage", specialMode && state.phase === "错误" ? state.errorMessage || state.message : "");
  $("#specialMessage").classList.toggle("error-message", specialMode && state.phase === "错误");
  const specialStatus = specialMode ? state.message || state.planStatus || "" : state.planStatus || "请选择符合条件的洛托姆形态。";
  setText("#specialStatus", special && state.phase !== "错误" ? specialStatus : "");
  setText("#captureChance", state.captureChance || "暂无可用数据");
  setText("#captureHelp", state.captureDetails || "暂无捕获率数据。");
  const run = state.currentEncounter;
  const ratePercent = value => Number.isFinite(value) ? (value * 100).toFixed(2) + "%" : "暂无可用数据";
  setText("#stepChance", run?.complete
    ? ratePercent(run.perStep)
    : "暂无可用数据");
  const contributions = (run?.contributions || []).filter(route => route.share > 0).map(route =>
    `${route.name}  ${route.count}/${run.total} × ${ratePercent(route.share)}`);
  setText("#stepHelp", run?.complete && run.wild
    ? [
      `总步骤 ${run.total}，野生步骤 ${run.wild}`,
      "各路线野生步数 ÷ 总步骤 × 目标占比，结果相加。",
      ...contributions,
      `合计 ${ratePercent(run.perStep)}（按当前时间、天气和加成估算）`
    ].join("\n")
    : run?.reason || "暂时无法计算本轮遭遇率。");
  renderCycle(state.cycleStrategy || []);
  setText("#rotationStatus", state.rotationStatus || "已关闭。");
  renderQueue(state.pendingTeamSwaps || []);
  renderBerries(state.berryAutomation);
  renderEvents(state.events || []);
  renderQuestSummary(state.questSummary);
  renderConnection();
}

function renderCycle(groups) {
  const node = $("#cycle");
  const signature = JSON.stringify([groups, lastState?.savedLoopKeys]);
  if (signature === cycleSignature) return;
  cycleSignature = signature;
  node.replaceChildren();
  if (!groups.length) {
    setText("#cycle", lastState?.savedLoopKeys === null ? "无法读取游戏存档" : "未选择循环关卡");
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
  const signature = JSON.stringify(swaps);
  if (signature === queueSignature) return;
  queueSignature = signature;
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
  setText("#berryStatus", automation.status);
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
    setText(`#berryRows [data-key="${CSS.escape(row.key)}"] small:nth-of-type(1)`, row.label + " · " + row.effect);
    setText(`#berryRows [data-key="${CSS.escape(row.key)}"] small:nth-of-type(2)`, describe(row));
  }
  const rarity = automation.rows.filter((entry) => entry.family === "rare");
  const selected = rarity.find((row) => row.enabled);
  $("#rarityEnabled").checked = Boolean(selected);
  if (selected) $("#rarityChoice").value = selected.key;
  const chosen = rarity.find((row) => row.key === $("#rarityChoice").value);
  if (chosen) setText("#rarityItem small", chosen.effect + " · " + describe(chosen));
}

function renderEvents(events) {
  const node = $("#events");
  const visibleEvents = [...events].filter(isRecentActivityEvent).reverse().slice(0, 30);
  const signature = JSON.stringify(visibleEvents);
  if (signature === eventsSignature) return;
  eventsSignature = signature;
  node.replaceChildren();
  for (const event of visibleEvents) {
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

function renderQuestSummary(summary) {
  const node = $("#questItems");
  const items = Array.isArray(summary?.items) ? summary.items : [];
  const signature = JSON.stringify(summary || null);
  if (signature === questSignature) return;
  questSignature = signature;
  node.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("li");
    empty.className = "muted";
    empty.textContent = "打开游戏「活动」页后读取任务状态。";
    node.append(empty);
    setText("#questUpdated", "等待活动页数据");
    return;
  }
  const readyCount = items.filter((item) => item.status?.key === "ready").length;
  const runningCount = items.filter((item) => item.status?.key === "running").length;
  const unknownCount = items.filter((item) => item.status?.key === "unknown").length;
  const checkedAt = summary.available && summary.updatedAt
    ? new Date(summary.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;
  setText("#questUpdated", checkedAt
    ? `最近读取 ${checkedAt} · 可参与 ${readyCount} · 进行中 ${runningCount} · 未确认 ${unknownCount}`
    : "打开「活动」页读取当前状态");

  const order = { ready: 0, running: 1, unknown: 2, done: 3 };
  const orderedItems = [...items].sort((left, right) =>
    (order[left.status?.key] ?? 2) - (order[right.status?.key] ?? 2));
  for (const item of orderedItems) {
    const row = document.createElement("li");
    row.className = "quest-item";
    const heading = document.createElement("div");
    heading.className = "quest-item-heading";
    const name = document.createElement("strong");
    name.textContent = item.name || "活动";
    const status = document.createElement("span");
    status.className = `quest-status status-${item.status?.key || "unknown"}`;
    status.textContent = item.status?.label || "进度未确认";
    const detail = document.createElement("small");
    detail.textContent = [item.cadence, item.detail].filter(Boolean).join(" · ");
    heading.append(name, status);
    row.append(heading, detail);
    if (item.action === "raid" && item.status?.key !== "done") {
      const action = document.createElement("button");
      action.className = "quest-action";
      action.type = "button";
      action.dataset.questAction = item.action;
      action.textContent = item.actionLabel || "自动团体战";
      const feedback = document.createElement("small");
      feedback.id = "raidActionFeedback";
      feedback.className = "quest-action-feedback";
      feedback.setAttribute("role", "status");
      feedback.textContent = item.actionMessage || "";
      row.append(action, feedback);
    }
    node.append(row);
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
  setText("#connection", connected ? "已连接到当前游戏页面。" :
    connectionError ? `连接失败：${connectionError}` : "请打开 pokecatch-online.app 以连接。");
}
