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
  const state = { captureActive: false, captureMode: "route", autoLevelEnabled: false, rotationStatus: "已关闭。", pendingTeamSwaps: [], target: "大针蜂", targetId: "15", captureChance: null, phase: "空闲", message: "自动捕捉已关闭。", errorMessage: "", stage: null, progress: null, activity: null, cycleStrategy: [], team: null, events: [], savedLoopKeys: null };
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
  let lastKnownScreen = document.querySelector("button[data-screen].active")?.dataset.screen || "";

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
    state.targetId = suppliedSpeciesId(stored.targetId) || targetSpeciesId(state.target) || (state.target === "大针蜂" ? "15" : null);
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
    if (["EXPORT_GAME_SAVE", "RESTORE_GAME_SAVE", "CLEAR_EVENTS", "SET_TARGET", "SET_BERRIES", "SET_AUTO_LEVEL", "SET_CAPTURE", "SET_ROAM_CAPTURE"].includes(message?.type)) {
      traceFeature("extension.command", { type: message.type, enabled: typeof message.enabled === "boolean" ? message.enabled : undefined }, true);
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
      state.targetId = suppliedSpeciesId(message.targetId) || targetSpeciesId(state.target);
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
    return false;
  });

  function suppliedSpeciesId(value) {
    const id = String(value ?? "");
    return /^[1-9]\d{0,3}$/.test(id) && Number(id) <= 1025 ? id : null;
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
        nodes: Array.isArray(saved.adv?.nodes) ? saved.adv.nodes.map(node => ({ type: node.type, name: node.name })) : null,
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
    capturePlan = globalThis.PokeCatchPlanner?.plan(state.targetId, savedGame) || null;
    const roamPlan = state.captureMode === "roaming"
      ? globalThis.PokeCatchPlanner?.planRoaming(state.targetId, savedGame, gameClockNow()) : null;
    const roamingActive = Boolean(roamPlan);
    if (roamPlan) {
      const chapter = globalThis.PokeCatchEncounterIndex.chapters[roamPlan.chapter];
      capturePlan = { ...capturePlan, best: { chapter: roamPlan.chapter, name: chapter.label || chapter.name, chance: null, unlocked: true, roaming: true, until: roamPlan.until }, reason: null, roaming: true };
    }
    const capture = estimateCaptureChance(state.targetId, savedGame, roamingActive);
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
