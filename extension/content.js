(() => {
  // An extension reload invalidates the old content-script context but leaves
  // its window marker behind. Key the marker to this extension runtime so the
  // freshly injected script can reconnect on an already-open game tab.
  const runtimeId = globalThis.chrome?.runtime?.id;
  if (runtimeId && window.__pokeCatchHelperLoaded === runtimeId) return;
  window.__pokeCatchHelperLoaded = runtimeId || true;

  const aliases = { "大针蜂": ["大针蜂"] };
  // Caps derived from the game's STORY.levelCap and chapter definitions in build b5e3438c97.
  // Each row starts at the indicated global chapter index in save.adv.unlocked.
  const LEVEL_CAP_BY_REGION = {
    kanto: [0, [20, 24, 30, 38, 46, 54, 62, 70, 75, 83, 88, 93, 95, 100]],
    johto: [14, [18, 24, 30, 38, 46, 54, 62, 62, 66, 70, 75, 83, 88, 93, 95, 100, 100]],
    hoenn: [31, [18, 22, 27, 32, 37, 42, 47, 52, 57, 62, 67, 72, 83, 88, 93, 95, 100]],
    sinnoh: [48, [18, 22, 27, 32, 37, 42, 47, 52, 57, 62, 67, 72, 83, 88, 93, 95, 100, 100]],
    unova: [66, [18, 22, 27, 32, 38, 43, 48, 55, 58, 63, 70, 83, 88, 93, 95, 100, 100, 100]],
    kalos: [84, [18, 22, 27, 32, 37, 42, 47, 52, 57, 62, 67, 72, 83, 88, 93, 95, 100, 100]],
  };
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

  function reconcilePendingSwaps(savedGame) {
    if (!state.pendingTeamSwaps.length || !savedGame) return;
    let changed = false;
    const remaining = [];
    for (const swap of state.pendingTeamSwaps) {
      const stillPlanned = Boolean(swap.toUid && savedGame.team.includes(swap.toUid) && (!swap.uid || !savedGame.team.includes(swap.uid)));
      const replacementIsDeployed = Boolean(swap.toUid && savedGame.road?.includes(swap.toUid) && (!swap.uid || !savedGame.road.includes(swap.uid)));
      if (!stillPlanned || replacementIsDeployed) {
        changed = true;
        continue;
      }
      remaining.push(swap);
    }
    if (!changed) return;
    state.pendingTeamSwaps = remaining;
    safeStorageSet({ pendingTeamSwaps: state.pendingTeamSwaps });
    state.rotationStatus = rotationStatusText();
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

  function scheduleBerryWake(at) {
    if (berryWakeTimer !== null) clearTimeout(berryWakeTimer);
    berryWakeTimer = null;
    if (!berrySettings.enabled || !Number.isFinite(at)) return;
    berryWakeTimer = setTimeout(() => {
      berryWakeTimer = null;
      updateBerryAutomation();
      publish();
    }, Math.max(1, Math.min(at - Date.now(), 2147483647)));
  }

  function updateBerryAutomation() {
    // Recalculate from absolute save timestamps after every relevant change.
    scheduleBerryWake(null);
    const saved = cachedSavedGame;
    const now = Date.now();
    const rows = berryFamilies.map((berry) => {
      const active = saved?.buffs?.[berry.family];
      const until = Number(active?.until) || 0;
      const matching = active?.key === berry.key || Boolean(berry.fallback && active?.key === berry.fallback);
      return {
        ...berry, enabled: Boolean(berry.required || berrySettings.optional.includes(berry.key)),
        quantity: saved?.items ? Number(saved.items[berry.key]) || 0 : null,
        fallbackQuantity: berry.fallback && saved?.items ? Number(saved.items[berry.fallback]) || 0 : 0,
        activeKey: until > now ? active?.key : null,
        until: until > now ? until : 0,
        matching: until > now && matching,
      };
    });
    state.berryAutomation = {
      enabled: berrySettings.enabled, optional: [...berrySettings.optional], rows,
      status: !berrySettings.enabled ? "已关闭。" : !saved?.items || !saved?.buffs ? "等待读取游戏存档。" : "自动维持已启用的加成，耗尽后暂停。",
    };
    if (!berrySettings.enabled) {
      void restoreBerryScreen();
      return;
    }
    if (!storageReady || !saved?.items || !saved?.buffs) return;
    const expirations = rows.filter((row) => row.enabled && row.until > now).map((row) => row.until);
    if (expirations.length) scheduleBerryWake(Math.min(...expirations));
    if (rotationBusy || capturePreparing || berryNavigating) return;
    // Consume at most one berry per pass. Wait for the game to save before
    // attempting another click, including when the UI fails to respond.
    if (berryPending) {
      const quantity = Number(saved.items[berryPending.key]) || 0;
      const buff = saved.buffs[berryPending.family];
      if (quantity < berryPending.quantity || (buff?.key === berryPending.key && Number(buff.until) > now)) {
        berryPending = null;
      } else {
        const confirmationDeadline = berryLastAttempt + 30000;
        state.berryAutomation.status = now >= confirmationDeadline
          ? "使用未确认，请关闭并重新开启自动吃树果以重试。"
          : "正在使用树果，等待游戏存档确认。";
        if (now < confirmationDeadline) scheduleBerryWake(Math.min(confirmationDeadline, ...expirations));
        else void restoreBerryScreen();
        return;
      }
    }
    const row = rows.find((b) => b.enabled && !b.activeKey && (b.quantity > 0 || b.fallbackQuantity > 0));
    if (!row) {
      void restoreBerryScreen();
      return;
    }
    const key = row.quantity > 0 ? row.key : row.fallback;
    const button = document.querySelector('.bag-cell.berry[data-k="' + CSS.escape(key) + '"]');
    if (!button || !isVisible(button) || button.disabled) {
      if (berryNavigationFailed) {
        state.berryAutomation.status = "无法打开消耗品，请检查游戏页面并重新开启自动吃树果。";
        return;
      }
      state.berryAutomation.status = "正在寻找冒险页面的消耗品。";
      if (!berryPreviousScreen && currentScreen() !== "adventure") {
        void openBerryScreen();
      } else {
        const head = document.querySelector(".bag-box .zone-head");
        if (head?.getAttribute("aria-expanded") === "false" && isVisible(head)) {
          berryOpenedPanel = true;
          head.click();
          queueMicrotask(updateBerryAutomation);
        }
      }
      return;
    }
    berryLastAttempt = now;
    berryPending = { key, family: row.family, quantity: Number(saved.items[key]) || 0 };
    state.berryAutomation.status = "正在使用树果，等待游戏存档确认。";
    scheduleBerryWake(Math.min(berryLastAttempt + 30000, ...expirations));
    button.click();
  }

  async function openBerryScreen() {
    const previous = currentScreen();
    const button = document.querySelector('button[data-screen="adventure"]');
    if (!previous || !button || !isVisible(button) || berryNavigating) return;
    berryNavigating = true;
    berryPreviousScreen = previous;
    try {
      button.click();
      if (!await waitForGameElement(".bag-box", 3000)) berryNavigationFailed = true;
    } finally {
      berryNavigating = false;
      if (berryNavigationFailed) await restoreBerryScreen();
      updateBerryAutomation();
      publish();
    }
  }

  function waitForGameElement(selector, timeout) {
    if (document.querySelector(selector)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (document.querySelector(selector)) finish(true);
      });
      const timer = setTimeout(() => finish(false), timeout);
      function finish(found) {
        clearTimeout(timer);
        observer.disconnect();
        resolve(found);
      }
      observer.observe(document.body, { childList: true, subtree: true });
    });
  }

  async function restoreBerryScreen() {
    if (berryNavigating || (!berryPreviousScreen && !berryOpenedPanel)) return;
    const previous = berryPreviousScreen;
    berryPreviousScreen = null;
    berryNavigating = true;
    try {
      if (currentScreen() === "adventure") {
        if (berryOpenedPanel) {
          const head = document.querySelector(".bag-box .zone-head");
          if (head?.getAttribute("aria-expanded") === "true") head.click();
        }
        if (previous) await restoreScreen(previous);
      }
    } finally {
      berryOpenedPanel = false;
      berryNavigating = false;
    }
  }

  // Browsers may delay timers in background tabs or while the device sleeps.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && storageReady) {
      refreshSavedGameCache();
      updateBerryAutomation();
      if (berrySettings.enabled) publish();
    }
  });

  function checkRotationAtStep(savedGame) {
    if (!savedGame || savedGame.node === null || savedGame.chapter === null) return;
    if (rotationBusy || capturePreparing) return;
    const stepKey = `${savedGame.chapter}:${savedGame.runs}:${savedGame.node}`;
    if (stepKey === lastRotationStepKey) return;
    lastRotationStepKey = stepKey;
    const cap = currentLevelCap(savedGame);
    if (!cap) return;
    const pendingUids = new Set(state.pendingTeamSwaps.map((swap) => swap.uid));
    const capped = savedGame.team.map((uid) => savedGame.mons.find((mon) => mon.uid === uid))
      .filter((member) => {
        const memberCap = member && levelCapForMember(savedGame, member);
        return memberCap && member.level >= memberCap && !pendingUids.has(member.uid);
      });
    const hasEmptySlot = savedGame.team.length < 6;
    if (!capped.length && !hasEmptySlot) return;
    void rotateCappedMembers(cap, new Set(capped.map((member) => member.uid)));
  }

  function getTargetStatus(target) {
    const names = aliases[target] || [target];
    const entry = [...document.querySelectorAll(".mp-pk [data-dex]")].find((element) => names.some((name) => element.getAttribute("title")?.includes(name)));
    return entry?.className || null;
  }

  async function runCaptureLoop() {
    capturePreparing = true;
    if (!state.target) throw new Error("请先输入目标宝可梦。");
    state.message = "请在游戏设置中手动开启“黑屏计时：从不”；助手不会更改此设置。";
    publish();
    const continueButton = findTextButton(/^继续$/);
    if (continueButton) { continueButton.click(); await sleep(1000); }
    await dismissWelcomeBack();
    clickNav(/^进度$/);
    await sleep(700);
    const stageRow = document.querySelector(".mp-row.current");
    if (!stageRow) throw new Error("在进度页面中找不到当前关卡。");
    stageRow.click();
    await sleep(300);
    const targetEntry = findTargetPreview(state.target);
    if (!targetEntry) throw new Error(`当前关卡预览中没有发现${state.target}。`);
    state.stage = document.querySelector(".mp-det h3")?.textContent?.trim() || state.stage;
    ownsStageCycle = await enableStageCycle(stageRow);
    const startButton = [...document.querySelectorAll(".mp-det button")].filter((button) => /重新开始|继续/.test(button.textContent || "")).at(-1);
    if (!startButton) throw new Error("找不到当前关卡的开始按钮。");
    const startedStage = document.querySelector(".mp-det h3")?.textContent?.trim() || state.stage || "未知关卡";
    state.stage = startedStage;
    startButton.click();
    capturePreparing = false;
    updateBerryAutomation();
    state.phase = "运行中";
    state.message = `正在运行${state.stage || "当前关卡"}，捕获${state.target}或手动关闭后停止。请手动确认黑屏计时设为“从不”。`;
    publish();

    while (!stopCapture) {
      await sleep(1000);
      refreshState();
      const names = aliases[state.target] || [state.target];
      const entry = [...document.querySelectorAll(".mp-pk [data-dex]")].find((element) => names.some((name) => element.getAttribute("title")?.includes(name)));
      const text = document.body?.innerText || "";
      if (entry?.className.includes("got") || names.some((name) => text.includes(`捕获了${name}`))) {
        await disableOwnedStageCycle();
        state.captureActive = false;
        state.phase = "已捕获";
        state.message = `已捕获${state.target}，自动捕捉已停止。`;
        state.activity = `已捕获${state.target}`;
        publish();
        return;
      }
      if (/轻触屏幕观看对战|点击观看对战/.test(text)) {
        if (rotationBusy) continue;
        const prompt = [...document.querySelectorAll("body *")].find((element) => element.children.length === 0 && /轻触屏幕观看对战|点击观看对战/.test(element.textContent || ""));
        if (prompt && isVisible(prompt)) prompt.click();
      }
    }
    await disableOwnedStageCycle();
    state.captureActive = false;
    state.phase = "空闲";
    state.message = "已手动停止自动捕捉。";
    publish();
  }

  function readTeamFromPanel() {
    const roster = [...document.querySelectorAll("#team-slots .slot.filled")].map((element) => {
      const match = (element.querySelector(".lv")?.textContent || "").match(/Lv\.(\d+)(?:\s*[·•]\s*(.+))?/);
      return {
        name: element.querySelector(".name")?.textContent?.trim() || "未知宝可梦",
        level: Number(match?.[1] || 0),
        move: match?.[2] || null,
      };
    });
    const teamIndex = Number(document.querySelector("#team-sets button[aria-pressed=true]")?.getAttribute("data-set") || 0);
    const averageLevel = Number(document.querySelector(".team-avg b")?.textContent || 0);
    return { teamNumber: String(teamIndex + 1), averageLevel: averageLevel || null, roster };
  }

  function currentLevelCap(savedGame) {
    if (!Number.isInteger(savedGame?.unlocked)) return null;
    for (const [start, caps] of Object.values(LEVEL_CAP_BY_REGION)) {
      const cap = caps[savedGame.unlocked - start];
      if (cap != null) return cap;
    }
    return null;
  }

  function levelCapForMember(savedGame, member) {
    if (!savedGame.linked) return currentLevelCap(savedGame);
    const region = LEVEL_CAP_BY_REGION[member.reg || "kanto"];
    if (!region || !Number.isInteger(savedGame.unlocked)) return null;
    const [start, caps] = region;
    return caps[Math.max(0, savedGame.unlocked - start)] ?? 100;
  }

  function rotationStatusText() {
    const count = state.pendingTeamSwaps.length;
    if (count) return `已编辑 ${count} 项队伍替换，阵容将在下一个宝可梦中心生效。`;
    return "暂无待生效替换。";
  }

  async function rotateCappedMembers(cap, cappedUids) {
    if (!state.autoLevelEnabled || rotationBusy || capturePreparing || berryNavigating || berryPreviousScreen || berryOpenedPanel || (berrySettings.enabled && berryPending && Date.now() - berryLastAttempt < 30000) || rotationBlocked || !cap) return;
    rotationBusy = true;
    const previousScreen = currentScreen();
    try {
      state.rotationStatus = `正在检查是否有队员达到 Lv.${cap}…`;
      publish();
      const teamButton = document.querySelector('button[data-screen="team"]');
      if (!teamButton || !isVisible(teamButton)) {
        state.rotationStatus = "请先进入游戏存档。";
        publish();
        return;
      }
      if (!previousScreen) {
        state.rotationStatus = "未能识别当前页面，已跳过队伍检查以避免切换页面。";
        publish();
        return;
      }
      teamButton.click();
      await sleep(350);
      if (!document.querySelector("#team-slots") || !document.querySelector("#pc-grid")) {
        throw new Error("无法读取队伍或电脑页面。");
      }

      const savedGame = readSavedGameState();
      if (!savedGame) throw new Error("无法读取当前游戏存档。");
      const monsByUid = new Map(savedGame.mons.map((mon) => [mon.uid, mon]));
      const attempted = new Set();
      let failed = false;
      while (state.autoLevelEnabled) {
        // Read the rendered slots again after every drag. The game can
        // rerender or compact the slots when its team selection changes.
        const slots = [...document.querySelectorAll("#team-slots .slot")];
        const team = slots.map((element, index) => {
          const uid = element.dataset.uid || element.dataset.teamUid || "";
          const mon = monsByUid.get(uid);
          return {
            uid, mon, index,
            name: element.querySelector(".name")?.textContent?.trim() || "未知宝可梦",
            level: mon?.level || 0,
            filled: element.classList.contains("filled") || Boolean(uid),
          };
        });
        const targets = [
          ...team.filter((slot) => !slot.filled),
          ...team.filter((slot) => slot.filled && cappedUids.has(slot.uid)),
        ];
        const boxed = [...document.querySelectorAll("#pc-grid .pc-cell[data-uid]")]
          .map((element) => ({ element, mon: monsByUid.get(element.dataset.uid) }))
          .filter(({ mon }) => {
            const memberCap = mon && levelCapForMember(savedGame, mon);
            return memberCap && mon.level > 0 && mon.level < memberCap;
          })
          .sort((a, b) => b.mon.level - a.mon.level);
        let target;
        let candidate;
        for (const slot of targets) {
          // Exclude duplicates of the resulting team, allowing the outgoing
          // species itself to be replaced with a lower-level individual.
          const others = team.filter((member) => member.index !== slot.index && member.filled);
          const uids = new Set(others.map((member) => member.uid));
          const ids = new Set(others.map((member) => member.mon?.id).filter((id) => id != null));
          candidate = boxed.find(({ mon }) => mon.uid !== slot.uid && !uids.has(mon.uid)
            && !ids.has(mon.id) && !attempted.has(slot.index + ":" + mon.uid));
          if (candidate) { target = slot; break; }
        }
        if (!target || !candidate) break;
        const incoming = candidate.mon;
        attempted.add(target.index + ":" + incoming.uid);
        const succeeded = await dragPokemon(candidate.element, slots[target.index], incoming.uid, target.index);
        if (!succeeded) {
          failed = true;
          continue;
        }
        state.pendingTeamSwaps.push({
          from: target.filled ? target.name : null,
          fromLevel: target.filled ? target.level : null,
          to: candidate.element.getAttribute("title")?.replace(/\s+Lv\..*$/, "") || `#${incoming.id}`,
          toLevel: incoming.level,
          uid: target.uid || null,
          toUid: incoming.uid,
          at: new Date().toISOString(),
        });
        safeStorageSet({ pendingTeamSwaps: state.pendingTeamSwaps });
        state.rotationStatus = rotationStatusText();
        publish();
      }
      if (!state.pendingTeamSwaps.length) {
        state.rotationStatus = failed ? "部分宝可梦未能加入队伍，将在下一步重新检查。" : rotationStatusText();
      }
    } catch (error) {
      rotationBlocked = true;
      state.rotationStatus = `轮换已暂停：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      await restoreScreen(previousScreen);
      rotationBusy = false;
      updateBerryAutomation();
      publish();
      if (state.autoLevelEnabled) checkRotationAtStep(readSavedGameState());
    }
  }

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

  async function dragPokemon(source, destination, incomingUid, slotIndex) {
    const from = source.getBoundingClientRect();
    const to = destination.getBoundingClientRect();
    const start = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
    const end = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
    const mouse = (type, target, point, buttons) => target.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: point.x, clientY: point.y, button: 0, buttons,
    }));
    const pointer = (type, target, point, buttons) => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: point.x, clientY: point.y, button: 0, buttons, pointerId: 1,
      pointerType: "mouse", isPrimary: true,
    }));

    pointer("pointerdown", source, start, 1);
    mouse("mousedown", source, start, 1);
    pointer("pointermove", document, end, 1);
    mouse("mousemove", document, end, 1);
    pointer("pointerup", destination, end, 0);
    mouse("mouseup", destination, end, 0);
    await sleep(450);
    let slot = document.querySelectorAll("#team-slots .slot")[slotIndex];
    if (slot?.dataset.uid === incomingUid) return true;

    const transfer = new DataTransfer();
    const dragEvent = (type, target) => target.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, composed: true, dataTransfer: transfer,
      clientX: end.x, clientY: end.y,
    }));
    dragEvent("dragstart", source);
    dragEvent("dragenter", destination);
    dragEvent("dragover", destination);
    dragEvent("drop", destination);
    dragEvent("dragend", source);
    await sleep(450);
    slot = document.querySelectorAll("#team-slots .slot")[slotIndex];
    return slot?.dataset.uid === incomingUid;
  }

  async function dismissWelcomeBack() {
    const acknowledge = findTextButton(/^太棒了！?$/);
    if (acknowledge) { acknowledge.click(); await sleep(500); }
    const close = document.querySelector(".modal-body .dc-x");
    if (close && isVisible(close)) { close.click(); await sleep(400); }
  }

  async function enableStageCycle(row) {
    const toggle = row.querySelector(".pg-loop");
    if (!toggle) throw new Error("找不到当前关卡的循环开关。");
    const changedByHelper = toggle.getAttribute("aria-checked") !== "true";
    if (changedByHelper) toggle.click();
    await sleep(200);
    if (toggle.getAttribute("aria-checked") !== "true") throw new Error("无法开启当前关卡循环。");
    return changedByHelper;
  }

  async function disableOwnedStageCycle() {
    if (!ownsStageCycle) return;
    ownsStageCycle = false;
    const toggle = document.querySelector(".mp-row.current .pg-loop");
    if (toggle?.getAttribute("aria-checked") === "true") {
      toggle.click();
      await sleep(150);
    }
  }

  function findTargetPreview(target) {
    const names = aliases[target] || [target];
    return [...document.querySelectorAll(".mp-pk [data-dex]")].find((element) => names.some((name) => element.getAttribute("title")?.includes(name)));
  }

  function clickNav(pattern) {
    const button = [...document.querySelectorAll("button")].find((element) => pattern.test(element.textContent?.trim() || ""));
    button?.click();
  }

  function findTextButton(pattern) {
    return [...document.querySelectorAll("button")].find((element) => pattern.test(element.textContent?.trim() || "") && isVisible(element));
  }

  function findExactText(text) {
    return [...document.querySelectorAll("[role=radio],button,[role=button],label,span")].find((element) => element.textContent?.trim() === text && isVisible(element));
  }

  function isVisible(element) {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }

  function fail(error) {
    capturePreparing = false;
    stopCapture = true;
    disableOwnedStageCycle().catch(() => {});
    state.captureActive = false;
    state.phase = "错误";
    state.message = error instanceof Error ? error.message : String(error);
    publish();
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
