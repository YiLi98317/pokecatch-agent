(() => {
  // An extension reload invalidates the old content-script context but leaves
  // its window marker behind. Key the marker to this extension runtime so the
  // freshly injected script can reconnect on an already-open game tab.
  const runtimeId = globalThis.chrome?.runtime?.id;
  if (runtimeId && window.__pokeCatchHelperLoaded === runtimeId) return;
  window.__pokeCatchHelperLoaded = runtimeId || true;

  // Buff families and item keys from the game's BUFF_BERRIES configuration.
  const berryFamilies = [
    { family: "xp", name: "经验加成", key: "pinap-berry", label: "凰梨果", effect: "EXP ×1.25", required: true },
    { family: "money", name: "金钱加成", key: "lansat-berry", label: "兰萨果", effect: "金钱 ×1.25", required: true },
    { family: "shiny", name: "异色加成", key: "starf-berry", label: "Starf", effect: "异色概率 ×2" },
    { family: "capture", name: "捕获加成", key: "golden-razz-berry", fallback: "razz-berry", label: "Golden Razz / Razz", effect: "捕获 ×1.5 / ×1.25" },
    { family: "dex", name: "未捕获图鉴", key: "enigma-berry", label: "Enigma", effect: "未捕获遭遇权重 ×3" },
    { family: "rare", name: "稀有度调整", key: "nanab-berry", label: "Nanab", effect: "稀有遭遇权重 ×2" },
    { family: "rare", name: "罕见度调整", key: "bluk-berry", label: "Bluk", effect: "罕见遭遇权重 ×2" },
    { family: "rare", name: "普通遭遇", key: "cheri-berry", label: "樱子果", effect: "仅普通遭遇" },
    { family: "roam", name: "漫游加成", key: "rowap-berry", label: "Rowap", effect: "漫游时长 ×2" },
    { family: "horde", name: "群聚加成", key: "pomeg-berry", label: "Pomeg", effect: "群聚概率 ×2" },
  ];
  const state = { captureActive: false, captureMode: "route", autoLevelEnabled: false, rotationStatus: "已关闭。", pendingTeamSwaps: [], target: "大针蜂", targetId: "15", captureChance: null, phase: "空闲", message: "自动捕捉已关闭。", errorMessage: "", stage: null, progress: null, activity: null, cycleStrategy: [], team: null, events: [], savedLoopKeys: null, questSummary: null, raidActionMessage: "" };
  state.berryAutomation = { enabled: false, optional: [], rows: [], status: "已关闭。" };
  let berrySettings = { enabled: false, optional: [] };
  let berryLastAttempt = 0;
  let berryWakeTimer = null;
  let berryPending = null;
  let berryPreviousScreen = null;
  let berryNavigating = false;
  let berryOpenedPanel = false;
  let berryNavigationFailed = false;
  let storageReady = false;
  let stopCapture = false;
  let loopPromise = null;
  let cachedCycleMap = (globalThis.PokeCatchEncounterIndex?.chapters || []).map(chapter => ({
    key: String(chapter.index), name: chapter.label || chapter.name,
    region: regionLabel(chapter.reg || "kanto")
  }));
  let ownsStageCycle = false;
  let rotationBusy = false;
  let lastRotationStepKey = "";
  let cachedSavedGame = null;
  let cachedBattle = null;
  let observedBattleUids = new Set();
  let cachedSavedLoops = null;
  let rotationBlocked = false;
  let capturePreparing = false;
  let capturePlan = null;
  let questSummarySignature = null;
  let questSummaryUpdatedAt = null;
  let latestQuestSummary = null;
  let lastKnownScreen = document.querySelector("button[data-screen].active")?.dataset.screen || "";

  function findGameTabList() {
    const first = document.querySelector("button[data-screen]");
    if (!first) return null;
    let candidate = first.parentElement;
    for (let depth = 0; candidate && depth < 3; depth++, candidate = candidate.parentElement) {
      if (candidate.querySelectorAll(":scope > button[data-screen]").length >= 3) return candidate;
    }
    return first.parentElement;
  }

  function findGameActionButton() {
    return [...document.querySelectorAll("button")].find(button => {
      if (button.closest("#pokecatch-helper-launcher")) return false;
      const label = `${button.getAttribute("aria-label") || ""} ${button.title || ""} ${button.textContent || ""}`;
      const rect = button.getBoundingClientRect();
      return rect.width > 0 && rect.top < 140 && /save|setting|存档|设置/i.test(label);
    });
  }

  function findGameTopBar() {
    const action = findGameActionButton();
    if (action) {
      let candidate = action.parentElement;
      for (let depth = 0; candidate && depth < 4; depth++, candidate = candidate.parentElement) {
        const rect = candidate.getBoundingClientRect();
        if (rect.top <= 120 && rect.height > 0 && rect.height < 180) return candidate;
      }
    }
    return document.querySelector('[role="toolbar"]') || document.querySelector("header");
  }

  function addGameControlsButton() {
    const topBar = findGameTopBar();
    if (!topBar) return;
    let host = document.getElementById("pokecatch-helper-launcher");
    if (!host) {
      host = document.createElement("div");
      host.id = "pokecatch-helper-launcher";
      const root = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = `:host{display:block;position:fixed;z-index:2147483000}
        button{display:grid;place-items:center;width:34px;height:34px;padding:0;border:1px solid #43546a;border-radius:7px;
          background:#202c3a;color:#e8eef5;cursor:pointer}
        button:hover{background:#29394b}button:focus-visible{outline:2px solid #78bdf0;outline-offset:2px}
        svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}`;
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h16v11H4z"/><path d="M8 8.5 9.5 5h5L16 8.5M8 13h8M8 16h5"/><circle cx="18" cy="17" r="3"/><path d="m20.2 19.2 1.3 1.3"/></svg>';
      button.setAttribute("aria-label", "打开宝可梦捕捉助手面板");
      button.title = "宝可梦捕捉助手";
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", event => {
        event.stopPropagation();
        const panel = document.getElementById("pokecatch-helper-panel");
        if (!panel) return;
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", String(!panel.hidden));
        const currentTopBar = findGameTopBar();
        if (!panel.hidden && currentTopBar) positionGameControlsPanel(currentTopBar, panel);
      });
      root.append(style, button);
    }
    if (host.parentElement !== document.body) document.body.append(host);
    positionGameLauncher(topBar, host);
    if (!document.getElementById("pokecatch-helper-panel")) {
      const panel = document.createElement("div");
      panel.id = "pokecatch-helper-panel";
      panel.hidden = true;
      panel.setAttribute("role", "region");
      panel.setAttribute("aria-label", "宝可梦捕捉助手");
      panel.style.cssText = "position:fixed;z-index:2147482999;overflow:hidden;background:#10151d;border:1px solid #43546a;border-radius:10px;box-shadow:0 8px 32px #0009";
      const frame = document.createElement("iframe");
      frame.title = "宝可梦捕捉助手控制面板";
      chrome.runtime.sendMessage({ type: "GET_CALLING_GAME_TAB" }).then(result => {
        const query = result?.tabId == null ? "" : `?gameTabId=${encodeURIComponent(result.tabId)}`;
        frame.src = `${chrome.runtime.getURL("sidepanel.html")}${query}`;
      }).catch(() => { frame.src = chrome.runtime.getURL("sidepanel.html"); });
      frame.style.cssText = "width:100%;height:100%;border:0;background:#10151d";
      panel.append(frame);
      document.body.append(panel);
    }
  }

  function positionGameLauncher(topBar, host) {
    const action = findGameActionButton();
    if (!action) return;
    const actionRect = action.getBoundingClientRect();
    const width = 34;
    const gap = 6;
    const left = Math.max(4, actionRect.left - width - gap);
    const top = Math.max(4, actionRect.top + (actionRect.height - width) / 2);
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;
  }

  function positionGameControlsPanel(topBar, panel) {
    const rect = topBar.getBoundingClientRect();
    const launcher = document.getElementById("pokecatch-helper-launcher");
    if (launcher) positionGameLauncher(topBar, launcher);
    const tabList = findGameTabList();
    const left = Math.min(Math.max((tabList?.getBoundingClientRect().right || 0) + 10, 0), Math.max(0, window.innerWidth - 320));
    const top = Math.min(Math.max(rect.bottom + 8, 8), Math.max(8, window.innerHeight - 280));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${Math.max(320, window.innerWidth - left - 12)}px`;
    panel.style.height = `${Math.max(280, window.innerHeight - top - 12)}px`;
  }
  if (document.body) addGameControlsButton();
  else document.addEventListener("DOMContentLoaded", addGameControlsButton, { once: true });
  window.addEventListener("resize", () => {
    const topBar = findGameTopBar();
    const panel = document.getElementById("pokecatch-helper-panel");
    const launcher = document.getElementById("pokecatch-helper-launcher");
    if (topBar && launcher) positionGameLauncher(topBar, launcher);
    if (topBar && panel && !panel.hidden) positionGameControlsPanel(topBar, panel);
  });

  function traceFeature(event, details = {}, force = false) {
    const active = state.captureActive || state.autoLevelEnabled || berrySettings.enabled || rotationBusy || berryNavigating || berryPending || berryPreviousScreen || berryOpenedPanel;
    if (!active && !force) return;
    const entry = {
      event, feature: "extension", screen: currentScreen(), visibility: document.visibilityState,
      captureActive: state.captureActive, captureMode: state.captureMode,
      autoLevelEnabled: state.autoLevelEnabled, berryAutomationEnabled: berrySettings.enabled,
      rotationBusy, berryNavigating,
      chapter: cachedSavedGame?.chapter ?? null, node: cachedSavedGame?.node ?? null,
      nodeCount: cachedSavedGame?.nodeCount ?? null, runs: cachedSavedGame?.runs ?? null,
      paused: cachedSavedGame?.paused ?? null, details,
    };
    try {
      const request = chrome.runtime.sendMessage({ type: "POKECATCH_TRACE", entry });
      if (request?.catch) request.catch(() => {});
    } catch {}
  }

  // Accessors keep mutable shared state live across feature modules.
  const featureContext = {
    get berryFamilies() { return berryFamilies; },
    get berryLastAttempt() { return berryLastAttempt; }, set berryLastAttempt(value) { berryLastAttempt = value; },
    get berryNavigating() { return berryNavigating; }, set berryNavigating(value) { berryNavigating = value; },
    get berryNavigationFailed() { return berryNavigationFailed; }, set berryNavigationFailed(value) { berryNavigationFailed = value; },
    get berryOpenedPanel() { return berryOpenedPanel; }, set berryOpenedPanel(value) { berryOpenedPanel = value; },
    get berryPending() { return berryPending; }, set berryPending(value) { berryPending = value; },
    get berryPreviousScreen() { return berryPreviousScreen; }, set berryPreviousScreen(value) { berryPreviousScreen = value; },
    get berrySettings() { return berrySettings; }, set berrySettings(value) { berrySettings = value; },
    get berryWakeTimer() { return berryWakeTimer; }, set berryWakeTimer(value) { berryWakeTimer = value; },
    get cachedSavedGame() { return cachedSavedGame; },
    get cachedBattle() { return cachedBattle; },
    get capturePlan() { return capturePlan; },
    get savedLoopKeys() { return cachedSavedLoops; },
    get targetSpeciesId() { return targetSpeciesId; },
    get traceFeature() { return traceFeature; },
    get capturePreparing() { return capturePreparing; }, set capturePreparing(value) { capturePreparing = value; },
    get currentScreen() { return currentScreen; },
    get isVisible() { return isVisible; },
    get lastRotationStepKey() { return lastRotationStepKey; }, set lastRotationStepKey(value) { lastRotationStepKey = value; },
    get ownsStageCycle() { return ownsStageCycle; }, set ownsStageCycle(value) { ownsStageCycle = value; },
    get publish() { return publish; },
    get readSavedGameState() { return readSavedGameState; },
    get refreshState() { return refreshState; },
    get restoreScreen() { return restoreScreen; },
    get rotationBlocked() { return rotationBlocked; }, set rotationBlocked(value) { rotationBlocked = value; },
    get rotationBusy() { return rotationBusy; }, set rotationBusy(value) { rotationBusy = value; },
    get safeStorageSet() { return safeStorageSet; },
    get sleep() { return sleep; },
    get state() { return state; },
    get stopCapture() { return stopCapture; }, set stopCapture(value) { stopCapture = value; },
    get storageReady() { return storageReady; },
    get updateBerryAutomation() { return updateBerryAutomation; },
  };
  const { reconcilePendingSwaps, readTeamFromPanel, currentLevelCap, levelCapForMember, rotationStatusText, checkRotationAtStep, rotateCappedMembers, dragPokemon } = globalThis.PokeCatchFeatures.teamRotation(featureContext);
  const { scheduleBerryWake, updateBerryAutomation, openBerryScreen, waitForGameElement, restoreBerryScreen } = globalThis.PokeCatchFeatures.berries(featureContext);
  const { runCaptureLoop, fail } = globalThis.PokeCatchFeatures.autoCatch(featureContext);

  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("button[data-screen]") : null;
    if (button?.dataset.screen) {
      lastKnownScreen = button.dataset.screen;
      traceFeature("game.screen_selected", { screen: button.dataset.screen });
    }
  }, true);

  document.addEventListener("pokecatch-helper-save-written", () => {
    refreshSavedGameCache();
    if (!storageReady) return;
    reconcileShinyActivities();
    if (state.pendingTeamSwaps.length) reconcilePendingSwaps(cachedSavedGame);
    if (state.autoLevelEnabled) checkRotationAtStep(cachedSavedGame);
    refreshState();
  });
  refreshSavedGameCache();

  try { chrome.storage.local.get({ target: "大针蜂", targetId: null, pokeCatchEvents: [], autoLevelTeamEnabled: false, pendingTeamSwaps: [], pokeCatchCycleMap: [], berrySettings: { enabled: false, optional: [] } }, (stored) => {
    berrySettings = { enabled: Boolean(stored.berrySettings?.enabled), optional: Array.isArray(stored.berrySettings?.optional) ? stored.berrySettings.optional : [] };
    updateBerryAutomation();
    state.target = stored.target === "Beedrill" ? "大针蜂" : String(stored.target || "大针蜂");
    state.targetId = isSpecialRotomFormId(stored.targetId) || suppliedSpeciesId(stored.targetId) || targetSpeciesId(state.target) || (state.target === "大针蜂" ? "15" : null);
    safeStorageSet({ target: state.target, targetId: state.targetId });
    state.events = Array.isArray(stored.pokeCatchEvents)
      ? stored.pokeCatchEvents.filter(isRecentActivityEvent).slice(-100).map((event) => ({
        ...event,
        at: event.at || new Date().toISOString(),
      }))
      : [];
    safeStorageSet({ pokeCatchEvents: state.events });
    chrome.storage.local.remove("pokeCatchRaw");
    state.autoLevelEnabled = Boolean(stored.autoLevelTeamEnabled);
    state.pendingTeamSwaps = Array.isArray(stored.pendingTeamSwaps) ? stored.pendingTeamSwaps : [];

    chrome.storage.local.remove("pokeCatchCycleStages");
    state.rotationStatus = state.autoLevelEnabled ? rotationStatusText() : "已关闭。";
    storageReady = true;
    reconcileShinyActivities();
    refreshState();
    if (state.autoLevelEnabled) checkRotationAtStep(readSavedGameState());
  }); } catch {}

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_STATE") {
      sendResponse(snapshot());
      return false;
    }
    if (["EXPORT_GAME_SAVE", "RESTORE_GAME_SAVE", "CLEAR_EVENTS", "SET_TARGET", "SET_BERRIES", "SET_AUTO_LEVEL", "SET_CAPTURE", "SET_ROAM_CAPTURE", "START_DAILY_RAID"].includes(message?.type)) {
      traceFeature("extension.command", { type: message.type, enabled: typeof message.enabled === "boolean" ? message.enabled : undefined }, true);
    }
    if (message?.type === "START_DAILY_RAID") {
      startDailyRaid().then(sendResponse).catch((error) => {
        state.raidActionMessage = error instanceof Error ? error.message : String(error);
        publish();
        sendResponse({ ok: false, message: state.raidActionMessage });
      });
      return true;
    }
    if (message?.type === "EXPORT_GAME_SAVE") {
      try {
        const raw = localStorage.getItem("gachamon-save-v1");
        const save = raw ? JSON.parse(raw) : null;
        if (!save || typeof save !== "object" || Array.isArray(save)) throw new Error("当前页面没有可导出的游戏存档。");
        sendResponse({ ok: true, save, exportedAt: new Date().toISOString() });
        traceFeature("save.export_ready", {}, true);
      } catch (error) {
        traceFeature("save.export_failed", { error: String(error?.message || error) }, true);
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
      return false;
    }
    if (message?.type === "RESTORE_GAME_SAVE") {
      try {
        const save = message.save;
        if (!save || typeof save !== "object" || Array.isArray(save) || !Array.isArray(save.mons) || !Array.isArray(save.team) || !save.adv || typeof save.adv !== "object") {
          throw new Error("备份文件不是有效的 Poke'Catch 存档。");
        }
        if (state.captureActive || rotationBusy || berryNavigating) throw new Error("请先停止自动化，再恢复本地存档。");
        localStorage.setItem("gachamon-save-v1", JSON.stringify(save));
        traceFeature("save.restore_written", {}, true);
        sendResponse({ ok: true });
        setTimeout(() => location.reload(), 50);
      } catch (error) {
        traceFeature("save.restore_failed", { error: String(error?.message || error) }, true);
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
      return false;
    }
    if (message?.type === "CLEAR_EVENTS") {
      state.events = [];
      safeStorageSet({ pokeCatchEvents: [] });
      publish();
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_TARGET") {
      if (state.captureActive) { sendResponse(snapshot()); return false; }
      state.target = String(message.target || "大针蜂").trim();
      state.targetId = isSpecialRotomFormId(message.targetId) || suppliedSpeciesId(message.targetId) || targetSpeciesId(state.target);
      safeStorageSet({ target: state.target, targetId: state.targetId });
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_BERRIES") {
      const allowed = new Set(berryFamilies.filter((b) => !b.required).map((b) => b.key));
      berryNavigationFailed = false;
      if (berryPending && Date.now() - berryLastAttempt >= 30000) berryPending = null;
      berrySettings = { enabled: Boolean(message.enabled), optional: [...new Set((Array.isArray(message.optional) ? message.optional : []).filter((key) => allowed.has(key)))] };
      traceFeature("berries.settings_applied", { enabled: berrySettings.enabled, optional: berrySettings.optional });
      const rareKeys = new Set(berryFamilies.filter((b) => b.family === "rare").map((b) => b.key));
      let rareSelected = false;
      berrySettings.optional = berrySettings.optional.filter((key) => {
        if (!rareKeys.has(key)) return true;
        if (rareSelected) return false;
        rareSelected = true;
        return true;
      });
      safeStorageSet({ berrySettings });
      updateBerryAutomation();
      publish();
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_AUTO_LEVEL") {
      state.autoLevelEnabled = Boolean(message.enabled);
      traceFeature("team_rotation.toggled", { enabled: state.autoLevelEnabled });
      if (state.autoLevelEnabled) rotationBlocked = false;
      lastRotationStepKey = "";
      state.rotationStatus = rotationStatusText();
      safeStorageSet({ autoLevelTeamEnabled: state.autoLevelEnabled });
      if (state.autoLevelEnabled) {
        refreshState();
        checkRotationAtStep(readSavedGameState());
      }
      else publish();
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_CAPTURE") {
      state.target = String(message.target || state.target || "大针蜂").trim();
      state.targetId = suppliedSpeciesId(message.targetId) || targetSpeciesId(state.target) || (state.target === "大针蜂" ? "15" : null);
      if (message.enabled && !state.captureActive) {
        state.captureMode = "route";
        state.errorMessage = "";
        stopCapture = false;
        state.captureActive = true;
        state.phase = "启动中";
        state.message = `正在准备捕捉路线：${state.target}。`;
        loopPromise = runCaptureLoop().catch((error) => fail(error)).finally(() => { loopPromise = null; });
      } else if (!message.enabled && state.captureActive) {
        stopCapture = true;
      state.phase = "停止中";
      state.message = "将在当前操作完成后停止。";
      }
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_ROAM_CAPTURE") {
      state.target = String(message.target || state.target || "大针蜂").trim();
      state.targetId = suppliedSpeciesId(message.targetId) || targetSpeciesId(state.target);
      if (message.enabled && !state.captureActive) {
        state.captureMode = "roaming";
        state.errorMessage = "";
        stopCapture = false;
        state.captureActive = true;
        state.phase = "启动中";
        state.message = "";
        loopPromise = runCaptureLoop().catch(error => fail(error)).finally(() => { loopPromise = null; });
      } else if (!message.enabled && state.captureActive && state.captureMode === "roaming") stopCapture = true;
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_SPECIAL_CAPTURE") {
      state.target = String(message.target || state.target || "洛托姆").trim();
      const specialId = String(message.targetId ?? "");
      state.targetId = /^4790[1-5]$/.test(specialId) ? specialId : null;
      if (message.enabled && !state.captureActive) {
        state.captureMode = "special";
        state.errorMessage = "";
        stopCapture = false;
        state.captureActive = true;
        state.phase = "启动中";
        state.message = "正在检查条件遭遇与当前运行步骤。";
        loopPromise = runCaptureLoop().catch(error => fail(error)).finally(() => { loopPromise = null; });
      } else if (!message.enabled && state.captureActive && state.captureMode === "special") stopCapture = true;
      sendResponse(snapshot());
      return false;
    }
    return false;
  });

  function suppliedSpeciesId(value) {
    const id = String(value ?? "");
    return /^[1-9]\d{0,3}$/.test(id) && Number(id) <= 1025 ? id : null;
  }

  function isSpecialRotomFormId(value) {
    const id = String(value ?? "");
    return /^4790[1-5]$/.test(id) ? id : null;
  }

  async function startDailyRaid() {
    if (state.captureActive || rotationBusy || berryNavigating) {
      throw new Error("请先停止其他自动化，再开始异色团体战。");
    }
    let root = document.querySelector("#raid-root");
    if (!root || !isVisible(root)) {
      const activityTab = [...document.querySelectorAll("button")]
        .find((button) => normalizeActivityText(button.textContent) === "活动" && isVisible(button));
      if (!activityTab) throw new Error("找不到游戏「活动」页入口。");
      activityTab.click();
      for (let attempt = 0; attempt < 30; attempt++) {
        await sleep(100);
        root = document.querySelector("#raid-root");
        if (root && isVisible(root)) break;
      }
    }
    refreshSavedGameCache();
    if (!cachedSavedGame?.eventProgress?.raidStateAvailable) throw new Error("无法读取异色团体战存档状态。");
    if (!cachedSavedGame.eventProgress.raidTargetSelected) {
      state.raidActionMessage = "今日团体战宝可梦尚未选择；已停止，未抽取目标或开始战斗。";
      refreshState();
      publish();
      return { ok: false, message: state.raidActionMessage };
    }
    state.raidActionMessage = "已检测到今日目标。自动队伍选择和连续挑战尚未开始。";
    publish();
    return { ok: false, message: state.raidActionMessage };
  }

  function targetSpeciesId(target) {
    const value = String(target || "").trim();
    const match = /^#?(\d+)$/.exec(value);
    if (match && typeof pokemonSpeciesNames !== "undefined" && pokemonSpeciesNames[match[1]]) return match[1];
    if (typeof pokemonSpeciesNames === "undefined") return null;
    return Object.keys(pokemonSpeciesNames).find((id) => pokemonSpeciesNames[id].includes(value)) || null;
  }

  function snapshot() {
    return JSON.parse(JSON.stringify(state));
  }

  function publish() {
    const current = snapshot();
    try { chrome.runtime.sendMessage({ type: "POKECATCH_STATE", state: current }); } catch {}
  }

  function safeStorageSet(values) {
    try {
      const api = globalThis.chrome;
      if (!api?.runtime?.id || !api?.storage?.local) return false;
      api.storage.local.set(values);
      return true;
    } catch {
      return false;
    }
  }

  function refreshSavedGameCache() {
    try {
      const saved = JSON.parse(localStorage.getItem("gachamon-save-v1") || "null");
      cachedBattle = saved?.adv?.battle || null;
      cachedSavedLoops = Array.isArray(saved?.adv?.loops) ? saved.adv.loops.map(String) : null;
      cachedSavedGame = saved && Array.isArray(saved.team) && Array.isArray(saved.mons) ? {
        items: saved.items && typeof saved.items === "object" ? saved.items : null,
        buffs: saved.buffs && typeof saved.buffs === "object" ? saved.buffs : null,
        roam: saved.roam && typeof saved.roam === "object" ? saved.roam : null,
        legTries: saved.legTries && typeof saved.legTries === "object" ? saved.legTries : null,
        roamBattle: saved.adv?.battle?.roam ?? null,
        chapter: saved.adv?.chapter ?? null,
        paused: Boolean(saved.adv?.paused),
        dex: saved.dex || {},
        unlocked: Number.isInteger(saved.adv?.unlocked) ? saved.adv.unlocked : null,
        runs: saved.adv?.runs ?? 0,
        linked: Boolean(saved.link),
        node: Number.isInteger(saved.adv?.node) ? saved.adv.node : null,
        nodeCount: Array.isArray(saved.adv?.nodes) ? saved.adv.nodes.length : null,
        // Keep generated step metadata in memory so special encounters can be
        // recognized from the same data the game's step bar renders.
        nodes: Array.isArray(saved.adv?.nodes) ? saved.adv.nodes.map(node => node && typeof node === "object" ? { ...node } : node) : null,
        team: saved.team,
        road: Array.isArray(saved.road) ? saved.road : null,
        mons: saved.mons,
        eventProgress: {
          raidStateAvailable: Boolean(saved.raids && typeof saved.raids === "object"),
          raidTargetSelected: hasRaidTarget(saved.raids?.pick),
          raidPityRecords: Object.values(saved.raids?.pity && typeof saved.raids.pity === "object" ? saved.raids.pity : {})
            .map((entry) => ({ date: typeof entry?.date === "string" ? entry.date : null, count: entry?.n }))
            .filter((entry) => Number.isFinite(entry.count)),
          candyStateAvailable: Boolean(saved.candy && typeof saved.candy === "object"),
          candyPlayedDate: typeof saved.candy?.played === "string" ? saved.candy.played : null,
          candyRunActive: Boolean(saved.candy?.run && typeof saved.candy.run === "object"),
          towerRunActive: Boolean(saved.tower?.run && typeof saved.tower.run === "object"),
        },
      } : null;
    } catch {
      cachedSavedGame = null;
      cachedBattle = null;
      cachedSavedLoops = null;
    }
  }

  function readSavedLoopKeys() { return cachedSavedLoops; }

  function readSavedGameState() { return cachedSavedGame; }

  function normalizeActivityText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function hasRaidTarget(value) {
    if (value == null || value === false || value === 0) return false;
    if (typeof value === "string") return Boolean(value.trim());
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.values(value).some((entry) => entry != null && entry !== false && entry !== "");
    return true;
  }

  function parisDateKey(epoch = Date.now()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(epoch));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function activityStatus(text, { done = [], ready = [], readyAllowed = true, running = false } = {}) {
    if (done.some((pattern) => pattern.test(text))) return { key: "done", label: "已完成" };
    if (running) return { key: "running", label: "进行中" };
    if (readyAllowed && ready.some((pattern) => pattern.test(text))) return { key: "ready", label: "尚未完成 · 可参与" };
    return { key: "unknown", label: "进度未确认" };
  }

  function readQuestSummary(savedGame) {
    const root = document.querySelector("#raid-root");
    const available = Boolean(root && isVisible(root));
    if (!available && latestQuestSummary) return latestQuestSummary;
    const rootText = available ? normalizeActivityText(root.innerText || root.textContent) : "";
    const buttons = available ? [...root.querySelectorAll("button")].map((button) => ({
      text: normalizeActivityText(button.innerText || button.textContent), disabled: Boolean(button.disabled || button.getAttribute("aria-disabled") === "true"),
    })) : [];
    const buttonFor = (pattern) => buttons.find((button) => pattern.test(button.text)) || { text: "", disabled: true };
    const eventProgress = savedGame?.eventProgress || {};
    const today = parisDateKey(gameClockNow());
    const todayRaidPity = (Array.isArray(eventProgress.raidPityRecords) ? eventProgress.raidPityRecords : [])
      .filter((entry) => entry.date === today && Number.isFinite(entry.count));
    const raidPityCounts = todayRaidPity.map((entry) => entry.count);
    const raidPityCount = raidPityCounts.length && raidPityCounts.every((count) => count === raidPityCounts[0])
      ? raidPityCounts[0] : raidPityCounts.length ? null : 0;
    const candyRunActive = Boolean(eventProgress.candyRunActive);
    const towerRunActive = Boolean(eventProgress.towerRunActive);
    const raidButton = buttonFor(/异色团体战|团体战/);
    const candyButton = buttonFor(/糖果工厂/);
    const towerButton = buttonFor(/对战塔/);
    const raidText = raidButton.text;
    const candyText = candyButton.text;
    const towerText = towerButton.text;
    const giftAction = buttonFor(/打开一份礼物|打开礼物/);
    const giftText = [
      giftAction.text,
      rootText.match(/(?:活动\s*)?圣诞礼物.{0,100}/)?.[0] || "",
    ].filter(Boolean).join(" · ");
    const candyRecord = candyText.match(/纪录：([^，。]+)/)?.[1];
    const towerRecord = towerText.match(/纪录：([^，。]+)/)?.[1];
    const candyDescription = candyText.replace(/\s*纪录：[^，。]+/, "").trim();
    const items = [
      {
        id: "gift", name: "每日礼物", cadence: "每日",
        status: activityStatus(giftText, {
          done: [/今日已领取/, /礼物已领取/, /今天的礼物已打开/],
          ready: [/打开一份礼物/, /打开礼物/],
          readyAllowed: !giftAction.disabled,
        }),
        detail: giftText || (available && /圣诞礼物/.test(rootText) ? "礼物活动已显示，领取状态未能确认。" : "请在游戏「活动」页查看礼物状态。"),
      },
      {
        id: "raid", name: "异色团体战", cadence: "每日",
        status: !eventProgress.raidStateAvailable
          ? { key: "unknown", label: "存档不可用" }
          : raidPityCount != null && raidPityCount >= 150
            ? { key: "done", label: "已达到保底" }
            : !eventProgress.raidTargetSelected
              ? { key: "needs-selection", label: "未选择宝可梦" }
              : { key: "ready", label: "尚未完成 · 可挑战" },
        detail: [
          eventProgress.raidTargetSelected ? raidText || "已从存档读取目标。" : "存档显示尚未选择今日目标。",
          raidPityCount != null ? `保底进度 ${raidPityCount}/150` : raidPityCounts.length ? `今日存档保底记录：${raidPityCounts.map((count) => `${count}/150`).join(" · ")}` : "保底进度 0/150",
        ].filter(Boolean).join(" · "),
        action: "raid",
        actionLabel: "自动团体战",
        actionMessage: state.raidActionMessage,
      },
      {
        id: "candy", name: "糖果工厂", cadence: "每日",
        status: !eventProgress.candyStateAvailable
          ? { key: "unknown", label: "存档不可用" }
          : candyRunActive
            ? { key: "running", label: "进行中" }
            : eventProgress.candyPlayedDate === today
              ? { key: "done", label: "今日已完成" }
              : eventProgress.candyPlayedDate == null || /^\d{4}-\d{2}-\d{2}$/.test(eventProgress.candyPlayedDate)
                ? { key: "ready", label: "今日未完成 · 可挑战" }
                : { key: "unknown", label: "存档日期无法识别" },
        detail: [
          eventProgress.candyPlayedDate ? `存档游玩日期 ${eventProgress.candyPlayedDate}` : "存档未记录今日已挑战。",
          candyDescription,
          candyRecord ? `纪录：${candyRecord}` : "",
        ].filter(Boolean).join(" · "),
      },
      {
        id: "tower", name: "对战塔", cadence: "每周",
        status: activityStatus(towerText, {
          done: [/本周挑战已完成/, /本周已完成/],
          readyAllowed: !towerButton.disabled,
          running: towerRunActive,
        }),
        detail: [towerRunActive ? "本周挑战仍在进行。" : "本周完成状态未能从存档确认。", towerRecord ? `纪录：${towerRecord}` : ""].filter(Boolean).join(" · "),
      },
    ];
    const signature = JSON.stringify({ available, items });
    if (signature !== questSummarySignature) {
      questSummarySignature = signature;
      questSummaryUpdatedAt = available ? Date.now() : null;
    }
    latestQuestSummary = { available, updatedAt: questSummaryUpdatedAt, items };
    return latestQuestSummary;
  }

  // The game clock is a monotonic server-adjusted epoch. Clock.now() persists
  // its latest value under this same-origin key; use it as a floor on Date.now.
  function gameClockNow() {
    let persisted = 0;
    try { persisted = Number(localStorage.getItem("pokecatch.clock")) || 0; } catch {}
    return Math.max(Date.now(), persisted);
  }

  function groupLoopStages(keys) {
    const labels = new Map(cachedCycleMap.map((item) => [String(item.key), item]));
    const groups = new Map();
    for (const key of keys) {
      const savedLabel = labels.get(String(key));
      const region = savedLabel?.region || regionNameFromLoopKey(key) || "其他地区";
      const stages = groups.get(region) || [];
      stages.push(savedLabel?.name || `关卡 ${key}`);
      groups.set(region, stages);
    }
    return [...groups].map(([region, stages]) => ({ region, stages }));
  }

  function regionNameFromLoopKey(key) {
    const regionKey = String(key).startsWith("L:") ? String(key).slice(2) : String(key) === "L" ? "kanto" : "";
    return ({ kanto: "关都", johto: "城都", hoenn: "丰缘", sinnoh: "神奥", unova: "合众", kalos: "卡洛斯" })[regionKey] || null;
  }

  function regionLabel(key) {
    return ({ kanto: "关都", johto: "城都", hoenn: "丰缘", sinnoh: "神奥", unova: "合众", kalos: "卡洛斯" })[key] || null;
  }

  function estimateCaptureChance(targetId, savedGame, roaming = false) {
    const rate = globalThis.PokeCatchSpeciesRates?.[targetId];
    if (!rate || !savedGame?.buffs) return null;
    const buff = savedGame.buffs.capture;
    const active = Number(buff?.until) > Date.now() ? buff.key : null;
    const multiplier = ({ "golden-razz-berry": 1.5, "razz-berry": 1.25 })[active] || 1;
    if (roaming) {
      const chance = 0.04 * multiplier;
      return { label: (chance * 100).toFixed(1) + "%", details: `漫游传说基础率 4% × 捕获加成 ${multiplier}。` };
    }
    const base = rate[1] ? 3 / 255 : rate[0] * 0.6 / 255;
    const chance = Math.min(0.6 * multiplier, base * multiplier);
    return {
      label: (chance * 100).toFixed(1) + "%",
      details: `投球后的成功概率。\n基础率 ${(base * 100).toFixed(2)}% × ${multiplier}，上限 ${(60 * multiplier).toFixed(0)}%。`
    };
  }

  function refreshState() {
    const savedGame = readSavedGameState();
    const savedLoopKeys = readSavedLoopKeys();
    capturePlan = state.captureMode === "special" || isSpecialRotomFormId(state.targetId)
      ? globalThis.PokeCatchPlanner?.planSpecial(state.targetId, savedGame, gameClockNow()) || null
      : globalThis.PokeCatchPlanner?.plan(state.targetId, savedGame) || null;
    const roamPlan = state.captureMode === "roaming"
      ? globalThis.PokeCatchPlanner?.planRoaming(state.targetId, savedGame, gameClockNow()) : null;
    const roamingActive = Boolean(roamPlan);
    if (roamPlan) {
      const chapter = globalThis.PokeCatchEncounterIndex.chapters[roamPlan.chapter];
      capturePlan = { ...capturePlan, best: { chapter: roamPlan.chapter, name: chapter.label || chapter.name, chance: null, unlocked: true, roaming: true, until: roamPlan.until }, reason: null, roaming: true };
    }
    const captureId = state.captureMode === "special" ? "479" : state.targetId;
    const capture = estimateCaptureChance(captureId, savedGame, roamingActive);
    state.captureChance = capture?.label || null;
    state.captureDetails = capture?.details || "暂无捕获率数据。";
    state.currentEncounter = globalThis.PokeCatchPlanner?.currentRun(state.targetId, savedGame) || null;
    state.planStatus = capturePlan?.reason || null;
    state.roamingEncounterCount = savedGame?.legTries
      ? Number(savedGame.legTries[String(state.targetId)]) || 0
      : null;
    state.roamingStatus = roamingActive ? `漫游目标位于 ${capturePlan.best.name}，剩余约 ${Math.ceil((roamPlan.until - gameClockNow()) / 60000)} 分钟。` : null;
    const chapter = globalThis.PokeCatchEncounterIndex?.chapters[savedGame?.chapter];
    state.stage = chapter?.label || chapter?.name || null;
    state.levelCap = currentLevelCap(savedGame);
    state.progress = savedGame?.nodeCount > 0 && savedGame.node != null ? {
      step: savedGame.node + 1, total: savedGame.nodeCount,
      percent: Math.floor(savedGame.node / savedGame.nodeCount * 100)
    } : null;
    state.activity = state.captureActive ? "遭遇战之间" : null;
    state.cycleStrategy = savedLoopKeys === null ? [] : groupLoopStages(savedLoopKeys);
    state.questSummary = readQuestSummary(savedGame);
    if (savedGame) {
      const byUid = new Map(savedGame.mons.map(mon => [String(mon.uid), mon]));
      const roster = savedGame.team.map(uid => byUid.get(String(uid))).filter(Boolean).map(mon => ({
        name: (typeof pokemonSpeciesNames !== "undefined" && pokemonSpeciesNames[mon.id]?.[0]) || "#" + mon.id,
        level: Number(mon.level) || 0, move: null
      }));
      state.team = { teamNumber: null, roster,
        averageLevel: roster.length ? Math.round(roster.reduce((sum, mon) => sum + mon.level, 0) / roster.length) : null };
    }
    if (state.pendingTeamSwaps.length) reconcilePendingSwaps(savedGame);
    if (state.autoLevelEnabled) state.rotationStatus = rotationStatusText();
    updateBerryAutomation();
    state.savedLoopKeys = savedLoopKeys;
    publish();
  }

  // Battle enemies have per-instance UIDs. A successful capture preserves the
  // UID in mons. After the enemy leaves, no matching owned UID means
  // the encounter was not captured in the observed save.
  function reconcileShinyActivities() {
    if (!storageReady || !cachedSavedGame) return;
    const enemies = ["wild", "static"].includes(cachedBattle?.kind) && Array.isArray(cachedBattle.enemies)
      ? cachedBattle.enemies.filter((mon) => mon?.shiny && mon.uid != null && mon.id != null)
      : [];
    const currentUids = new Set(enemies.map((mon) => String(mon.uid)));
    const owned = new Set(cachedSavedGame.mons.filter((mon) => mon?.shiny && mon.uid != null).map((mon) => String(mon.uid)));
    let changed = false;
    for (const mon of enemies) {
      const uid = String(mon.uid);
      const key = `shiny:${uid}`;
      if (!observedBattleUids.has(uid) && !state.events.some((event) => event.key === key)) {
        state.events.push({ kind: "wild", shiny: true, pokemon: `#${mon.id}`, uid, key,
          action: owned.has(uid) ? "capture" : "encounter", at: new Date().toISOString() });
        changed = true;
      }
    }
    for (const event of state.events) {
      if (!event.uid || event.action === "capture") continue;
      const action = owned.has(event.uid) ? "capture" : currentUids.has(event.uid) ? "encounter" : "failed";
      if (event.action !== action) {
        event.action = action;
        changed = true;
      }
    }
    observedBattleUids = currentUids;
    if (changed) {
      state.events = state.events.slice(-100);
      safeStorageSet({ pokeCatchEvents: state.events });
    }
  }

  function isRecentActivityEvent(event) {
    return Boolean(event && event.kind === "wild" && event.shiny &&
      typeof event.pokemon === "string" && ["encounter", "capture", "failed", "unknown"].includes(event.action));
  }

  // Browsers may delay timers in background tabs or while the device sleeps.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && storageReady) {
      refreshSavedGameCache();
      updateBerryAutomation();
      if (berrySettings.enabled) publish();
    }
  });

  function currentScreen() {
    const active = document.querySelector("button[data-screen].active")?.dataset.screen || "";
    if (active) lastKnownScreen = active;
    return active || lastKnownScreen;
  }

  async function restoreScreen(screen) {
    if (!screen) return;
    const button = document.querySelector(`button[data-screen="${CSS.escape(screen)}"]`);
    if (!button || !isVisible(button)) return;
    if (currentScreen() !== screen) {
      button.click();
      await sleep(250);
    }
  }

  function isVisible(element) {
    if (!element) return false;
    if (element.checkVisibility && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }

  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

  let mutationRefreshTimer = 0;
  const mutationObserver = new MutationObserver(() => {
    addGameControlsButton();
    if (mutationRefreshTimer) return;
    mutationRefreshTimer = window.setTimeout(() => {
      mutationRefreshTimer = 0;
      if (storageReady) {
        refreshState();
      }
    }, 120);
  });
  if (document.body) mutationObserver.observe(document.body, { childList: true, characterData: true, subtree: true });
})();
