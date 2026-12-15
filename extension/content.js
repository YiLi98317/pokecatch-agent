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
  const state = { captureActive: false, autoLevelEnabled: false, rotationStatus: "已关闭。", pendingTeamSwaps: [], target: "大针蜂", phase: "空闲", message: "自动捕捉已关闭。", stage: null, progress: null, activity: null, cycleStrategy: [], team: null, events: [], savedLoopKeys: null };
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
  let cachedCycleMap = [];
  let ownsStageCycle = false;
  let rotationBusy = false;
  let lastRotationStepKey = "";
  let cachedSavedGame = null;
  let cachedBattle = null;
  let observedBattleUids = new Set();
  let cachedSavedLoops = null;
  let rotationBlocked = false;
  let capturePreparing = false;
  let lastKnownScreen = document.querySelector("button[data-screen].active")?.dataset.screen || "";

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
  const { getTargetStatus, runCaptureLoop, dismissWelcomeBack, enableStageCycle, disableOwnedStageCycle, findTargetPreview, clickNav, findTextButton, findExactText, fail } = globalThis.PokeCatchFeatures.autoCatch(featureContext);

  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("button[data-screen]") : null;
    if (button?.dataset.screen) lastKnownScreen = button.dataset.screen;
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

  try { chrome.storage.local.get({ target: "大针蜂", pokeCatchEvents: [], autoLevelTeamEnabled: false, pendingTeamSwaps: [], pokeCatchCycleMap: [], berrySettings: { enabled: false, optional: [] } }, (stored) => {
    berrySettings = { enabled: Boolean(stored.berrySettings?.enabled), optional: Array.isArray(stored.berrySettings?.optional) ? stored.berrySettings.optional : [] };
    updateBerryAutomation();
    state.target = stored.target === "Beedrill" ? "大针蜂" : String(stored.target || "大针蜂");
    safeStorageSet({ target: state.target });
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
    cachedCycleMap = Array.isArray(stored.pokeCatchCycleMap) ? stored.pokeCatchCycleMap : [];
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
      safeStorageSet({ target: state.target });
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_BERRIES") {
      const allowed = new Set(berryFamilies.filter((b) => !b.required).map((b) => b.key));
      berryNavigationFailed = false;
      if (berryPending && Date.now() - berryLastAttempt >= 30000) berryPending = null;
      berrySettings = { enabled: Boolean(message.enabled), optional: [...new Set((Array.isArray(message.optional) ? message.optional : []).filter((key) => allowed.has(key)))] };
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
      if (message.enabled && !state.captureActive) {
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
    return false;
  });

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
        chapter: saved.adv?.chapter ?? null,
        unlocked: Number.isInteger(saved.adv?.unlocked) ? saved.adv.unlocked : null,
        runs: saved.adv?.runs ?? 0,
        linked: Boolean(saved.link),
        node: Number.isInteger(saved.adv?.node) ? saved.adv.node : null,
        team: saved.team,
        road: Array.isArray(saved.road) ? saved.road : null,
        mons: saved.mons,
      } : null;
    } catch {
      cachedSavedGame = null;
      cachedBattle = null;
      cachedSavedLoops = null;
    }
  }

  function readSavedLoopKeys() { return cachedSavedLoops; }

  function readSavedGameState() { return cachedSavedGame; }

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

  function visibleRegionName(text) {
    return text.match(/(关都|城都|丰缘|神奥|合众|卡洛斯)\s*·/)?.[1] || null;
  }

  function refreshState() {
    const text = document.body?.innerText || "";
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    const progressMatch = text.match(/第\s*(\d+)\s*步\s*\/\s*共\s*(\d+)\s*步(?:\s*[·•]\s*(\d+)\s*%)?/);
    const currentRow = document.querySelector(".mp-row.current");
    const currentStage = currentRow?.querySelector(".t b")?.textContent?.trim() || null;
    const screen = currentScreen();
    const savedLoopKeys = readSavedLoopKeys();
    const savedGame = readSavedGameState();
    state.stage = currentStage || stageFromHeader(text) || state.stage;
    state.levelCap = currentLevelCap(savedGame);
    state.progress = progressMatch ? { step: Number(progressMatch[1]), total: Number(progressMatch[2]), percent: progressMatch[3] ? Number(progressMatch[3]) : null } : null;
    state.activity = state.captureActive ? "遭遇战之间" : null;
    const loopControls = [...document.querySelectorAll(".mp-row .pg-loop[data-loop]")];
    if (loopControls.length) {
      cachedCycleMap = loopControls.map((control) => ({
        key: control.getAttribute("data-loop") || "",
        name: control.closest(".mp-row")?.querySelector(".t b")?.textContent?.trim() || "",
        region: regionLabel(control.closest(".rg")?.getAttribute("data-rg")) || visibleRegionName(text),
      })).filter((item) => item.key && item.name && item.region);
      safeStorageSet({ pokeCatchCycleMap: cachedCycleMap });
    }
    state.cycleStrategy = savedLoopKeys === null ? [] : groupLoopStages(savedLoopKeys);
    const team = screen === "team" ? readTeamFromPanel() : screen === "progress" ? readProgressTeam() || readVisibleTeam(lines) : null;
    if (team) state.team = team;
    if (state.pendingTeamSwaps.length) reconcilePendingSwaps(savedGame);
    if (state.autoLevelEnabled) {
      if (state.pendingTeamSwaps.length) state.rotationStatus = rotationStatusText();
      else state.rotationStatus = rotationStatusText();
    }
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

  function stageFromHeader(text) {
    return text.match(/(?:关都|城都|丰缘|神奥|合众|卡洛斯)\s*·\s*第\s*\d+章\s*\n([^\n]+)/)?.[1]?.trim() || null;
  }

  function readVisibleTeam(lines) {
    const domTeam = readTeamFromPanel();
    if (domTeam.roster.length) return domTeam;
    const averageIndex = lines.findIndex((line) => /^平均等级\s*\d+$/.test(line));
    if (averageIndex < 0) return null;
    const roster = [];
    for (let index = averageIndex + 1; index < lines.length && roster.length < 6; index += 1) {
      const match = lines[index]?.match(/^Lv\.(\d+)(?:\s*[·•]\s*(.+))?$/);
      if (match) roster.push({ name: lines[index - 1] || "未知宝可梦", level: Number(match[1]), move: match[2] || null });
    }
    const teamNumber = lines.slice(Math.max(0, averageIndex - 12), averageIndex).find((line) => /^\d+$/.test(line)) || null;
    return { teamNumber, averageLevel: Number(lines[averageIndex].match(/\d+/)?.[0] || 0), roster };
  }

  function readProgressTeam() {
    const rail = document.querySelector("#team-rail");
    if (!rail) return null;
    const roster = [...rail.children].map((element) => {
      const text = element.innerText || element.textContent || "";
      const level = Number(text.match(/Lv\.(\d+)/)?.[1] || 0);
      const name = (element.getAttribute("aria-label") || element.getAttribute("title") || text)
        .split(/\n|\s*[—–-]\s*点击/)[0]
        .replace(/\s+/g, " ")
        .trim();
      return { name: name || "未知宝可梦", level, move: null };
    }).filter((member) => member.level > 0);
    if (!roster.length) return null;
    const averageLevel = Math.round(roster.reduce((sum, member) => sum + member.level, 0) / roster.length);
    return { teamNumber: null, averageLevel, roster };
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
    if (isVisible(document.querySelector("#team-slots")) || isVisible(document.querySelector("#pc-grid"))) {
      lastKnownScreen = "team";
      return "team";
    }
    if ([...document.querySelectorAll(".mp-row")].some(isVisible)) {
      lastKnownScreen = "progress";
      return "progress";
    }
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
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }

  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

  let mutationRefreshTimer = 0;
  const mutationObserver = new MutationObserver(() => {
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
