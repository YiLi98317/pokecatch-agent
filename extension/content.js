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
  const state = { captureActive: false, autoLevelEnabled: false, rotationStatus: "已关闭。", pendingTeamSwaps: [], target: "大针蜂", phase: "空闲", message: "自动捕捉已关闭。", stage: null, progress: null, activity: null, cycleStrategy: [], team: null, events: [], raw: {} };
  let storageReady = false;
  let stopCapture = false;
  let loopPromise = null;
  let lastEncounterKey = "";
  let pendingWildEncounter = null;
  let lastObservedStage = "";
  let lastObservedStageStep = null;
  let lastDefeatVisible = false;
  let cachedCycleMap = [];
  let ownsStageCycle = false;
  let lastRawVisibleText = "";
  let rotationBusy = false;
  let lastRotationStepKey = "";
  let cachedSavedGame = null;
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
    if (state.pendingTeamSwaps.length) reconcilePendingSwaps(cachedSavedGame);
    if (state.autoLevelEnabled) checkRotationAtStep(cachedSavedGame);
    refreshState();
  });
  refreshSavedGameCache();

  try { chrome.storage.local.get({ target: "大针蜂", pokeCatchEvents: [], pokeCatchRaw: [], autoLevelTeamEnabled: false, pendingTeamSwaps: [], pokeCatchCycleMap: [] }, (stored) => {
    state.target = stored.target === "Beedrill" ? "大针蜂" : String(stored.target || "大针蜂");
    safeStorageSet({ target: state.target });
    state.events = Array.isArray(stored.pokeCatchEvents)
      ? stored.pokeCatchEvents.filter(isRecentActivityEvent).slice(-100).map((event) => ({
        ...event,
        at: event.at || new Date().toISOString(),
      }))
      : [];
    safeStorageSet({ pokeCatchEvents: state.events });
    state.rawObservations = Array.isArray(stored.pokeCatchRaw) ? stored.pokeCatchRaw.slice(-200) : [];
    state.autoLevelEnabled = Boolean(stored.autoLevelTeamEnabled);
    state.pendingTeamSwaps = Array.isArray(stored.pendingTeamSwaps) ? stored.pendingTeamSwaps : [];
    cachedCycleMap = Array.isArray(stored.pokeCatchCycleMap) ? stored.pokeCatchCycleMap : [];
    chrome.storage.local.remove("pokeCatchCycleStages");
    state.rotationStatus = state.autoLevelEnabled ? rotationStatusText() : "已关闭。";
    storageReady = true;
    refreshState();
    if (state.autoLevelEnabled) checkRotationAtStep(readSavedGameState());
  }); } catch {}

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_STATE") {
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "GET_RAW") {
      sendResponse({ observations: state.rawObservations || [], latest: snapshot().raw });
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
        state.events = [];
        lastEncounterKey = "";
        pendingWildEncounter = null;
        safeStorageSet({ pokeCatchEvents: [] });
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
    return JSON.parse(JSON.stringify({
      ...state,
      raw: {
        ...state.raw,
        visibleText: document.body?.innerText?.slice(0, 8000) || "",
        observationCount: (state.rawObservations || []).length,
      },
    }));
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
      cachedSavedLoops = Array.isArray(saved?.adv?.loops) ? saved.adv.loops.map(String) : null;
      cachedSavedGame = saved && Array.isArray(saved.team) && Array.isArray(saved.mons) ? {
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
      const hasUids = Boolean(swap.uid && swap.toUid);
      const stillPlanned = hasUids && savedGame.team.includes(swap.toUid) && !savedGame.team.includes(swap.uid);
      const replacementIsDeployed = hasUids && savedGame.road?.includes(swap.toUid) && !savedGame.road.includes(swap.uid);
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
    const encounter = parseEncounter(text);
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
    state.raw = { title: document.title, url: location.href, sampledAt: new Date().toISOString(), savedLoopKeys };
    const activityStage = document.querySelector(".mp-det h3")?.textContent?.trim() || state.stage;
    const familyExperience = /家族\s*(?:经验|EXP)|family\s*exp/i.test(text);
    if (encounter) {
      const eventKey = JSON.stringify([activityStage, state.progress?.step, encounter.pokemon, encounter.shiny]);
      pendingWildEncounter = { ...encounter, key: eventKey, stage: activityStage };
      if (encounter.shiny && eventKey !== lastEncounterKey && !familyExperience) {
        addActivity({ kind: "wild", action: "encounter", pokemon: encounter.pokemon, shiny: true, key: `${eventKey}:encounter` });
      }
      lastEncounterKey = eventKey;
    } else {
      lastEncounterKey = "";
    }
    const captureCandidate = pendingWildEncounter && isPokemonCaptured(text, pendingWildEncounter.pokemon);
    if (captureCandidate && !familyExperience) {
      addActivity({ kind: "wild", action: "capture", pokemon: pendingWildEncounter.pokemon, shiny: pendingWildEncounter.shiny, key: `${pendingWildEncounter.key}:capture` });
      pendingWildEncounter = null;
    }
    if (pendingWildEncounter && pendingWildEncounter.shiny && /逃走|逃跑|逃掉|没能捕获|捕获失败|未能捕获|没有抓住/.test(text)) {
      addActivity({ kind: "wild", action: "failed", pokemon: pendingWildEncounter.pokemon, shiny: true, key: `${pendingWildEncounter.key}:failed` });
      pendingWildEncounter = null;
    }
    const defeated = text.includes("你的队伍全部倒下了");
    if (defeated && !lastDefeatVisible) {
      const location = visibleGameLocation(text) || activityStage || stageFromHeader(text) || "未知关卡";
      const defeatKey = `defeat:${location}:${Date.now()}`;
      addActivity({ kind: "defeat", key: defeatKey, location });
    }
    lastDefeatVisible = defeated;
    const stageStep = state.progress?.step ?? null;
    if (screen === "progress" && activityStage && stageStep === 1 && (lastObservedStage !== activityStage || lastObservedStageStep !== 1)) {
      addActivity({ kind: "stage", key: `stage:${activityStage}:${Date.now()}`, location: activityStage });
    }
    if (screen === "progress") {
      lastObservedStage = activityStage || lastObservedStage;
      lastObservedStageStep = stageStep;
    }
    if (text !== lastRawVisibleText) {
      state.rawObservations ||= [];
      state.rawObservations.push({
        at: state.raw.sampledAt,
        title: document.title,
        url: location.href,
        changedLines: newlyVisibleLines(lastRawVisibleText, text),
        visibleText: text.slice(0, 8000),
      });
      state.rawObservations = state.rawObservations.slice(-200);
      lastRawVisibleText = text;
      safeStorageSet({ pokeCatchRaw: state.rawObservations });
    }
    publish();
  }

  function addActivity(event) {
    if (event.key && state.events.some((item) => item.key === event.key)) return;
    state.events.push({ ...event, at: new Date().toISOString() });
    state.events = state.events.slice(-100);
    safeStorageSet({ pokeCatchEvents: state.events });
  }

  function newlyVisibleLines(previous, current) {
    const oldLines = new Set(previous.split("\n").map((line) => line.trim()).filter(Boolean));
    return current.split("\n").map((line) => line.trim()).filter((line) => line.length > 1 && !oldLines.has(line)).slice(-30);
  }

  function isRecentActivityEvent(event) {
    return Boolean(event && (
      (event.kind === "wild" && typeof event.pokemon === "string" && (
        event.action === "capture" || (event.shiny && ["encounter", "failed"].includes(event.action))
      ))
      || ["defeat", "stage"].includes(event.kind)
    ));
  }

  function stageFromHeader(text) {
    return text.match(/(?:关都|城都|丰缘|神奥|合众|卡洛斯)\s*·\s*第\s*\d+章\s*\n([^\n]+)/)?.[1]?.trim() || null;
  }

  function visibleGameLocation(text) {
    return text.match(/[一二三四五六七八九十\d]+号道路/)?.[0]
      || text.match(/[\u4e00-\u9fa5]{2,8}(?:森林|洞窟|道馆|宝可梦中心)/)?.[0]
      || null;
  }

  function parseEncounter(text) {
    const line = text.split("\n").find((item) => /野生的.+出现了[！!]?/.test(item));
    if (!line) return null;
    const match = line.match(/(?:野生的\s*)?([^\n！!]{1,24}?)出现了[！!]?/);
    if (!match) return null;
    const rawName = match[1].trim();
    const shiny = /异色|闪光|shiny/i.test(rawName);
    const pokemon = rawName.replace(/^(?:异色|闪光|shiny)\s*/i, "").trim();
    return pokemon ? { pokemon, shiny } : null;
  }

  function isPokemonCaptured(text, pokemon) {
    const escaped = pokemon.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:捕获了|捕获到|收服了)\\s*${escaped}|caught\\s+${escaped}`, "i").test(text);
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

  function checkRotationAtStep(savedGame) {
    if (!savedGame || savedGame.node === null || savedGame.chapter === null) return;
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
    if (!capped.length) return;
    void rotateCappedMembers(levelCapForMember(savedGame, capped[0]), new Set(capped.map((member) => member.uid)));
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
    addActivity({ kind: "stage", key: `stage:${startedStage}:${Date.now()}`, location: startedStage });
    lastObservedStage = startedStage;
    lastObservedStageStep = 1;
    startButton.click();
    capturePreparing = false;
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
    if (!state.autoLevelEnabled || rotationBusy || capturePreparing || rotationBlocked || !cap) return;
    rotationBusy = true;
    const previousScreen = currentScreen();
    try {
      state.rotationStatus = `正在检查是否有队员达到 Lv.${cap}…`;
      publish();
      const teamButton = document.querySelector('button[data-screen="team"]');
      if (!teamButton || !isVisible(teamButton) || !document.querySelector("#team-slots") || !document.querySelector("#pc-grid")) {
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

      const savedGame = readSavedGameState();
      if (!savedGame) throw new Error("无法读取当前游戏存档。");
      const monsByUid = new Map(savedGame.mons.map((mon) => [mon.uid, mon]));

      const teamSlots = [...document.querySelectorAll("#team-slots .slot.filled")].map((element) => {
        const match = (element.querySelector(".lv")?.textContent || "").match(/Lv\.(\d+)/);
        return {
          uid: element.dataset.uid || element.dataset.teamUid || "",
          name: element.querySelector(".name")?.textContent?.trim() || "未知宝可梦",
          level: Number(match?.[1] || 0),
          index: [...(element.parentElement?.children || [])].indexOf(element),
        };
      });
      const boxed = [...document.querySelectorAll("#pc-grid .pc-cell[data-uid]")].map((element) => {
        const match = (element.getAttribute("title") || "").match(/^(.*?)\s+Lv\.(\d+)/);
        return { uid: element.dataset.uid || "", name: match?.[1] || "未知宝可梦", level: Number(match?.[2] || 0) };
      }).filter((member) => {
        const mon = monsByUid.get(member.uid);
        const memberCap = mon && levelCapForMember(savedGame, mon);
        return memberCap && mon.level > 0 && mon.level < memberCap;
      })
        .sort((a, b) => b.level - a.level);
      const activeUids = new Set(teamSlots.map((member) => member.uid).filter(Boolean));
      const eligibleBoxed = boxed.filter((member) => !activeUids.has(member.uid));
      const capped = teamSlots.filter((member) => cappedUids.has(member.uid));
      if (!capped.length) {
        state.rotationStatus = state.pendingTeamSwaps.length ? rotationStatusText() : `当前队伍没有 Lv.${cap} 的队员。`;
        publish();
        return;
      }
      if (!eligibleBoxed.length) {
        state.rotationStatus = `队员已达到 Lv.${cap}，但电脑中没有低于此等级的宝可梦。`;
        publish();
        return;
      }

      const count = Math.min(capped.length, eligibleBoxed.length);
      for (let index = 0; index < count; index += 1) {
        if (!state.autoLevelEnabled) break;
        const outgoing = capped[index];
        const incoming = eligibleBoxed[index];
        if (!outgoing || !incoming) continue;
        const source = document.querySelector(`#pc-grid .pc-cell[data-uid="${CSS.escape(incoming.uid)}"]`);
        const destination = document.querySelectorAll("#team-slots .slot")[outgoing.index];
        if (!source || !destination) throw new Error("队伍或电脑中的宝可梦位置已变化，无法继续替换。");
        const succeeded = await dragPokemon(source, destination, incoming.uid, outgoing.index);
        if (!succeeded) throw new Error(`无法将${incoming.name}加入队伍。为避免误操作，轮换已暂停。`);
        state.pendingTeamSwaps.push({
          from: outgoing.name,
          fromLevel: outgoing.level,
          to: incoming.name,
          toLevel: incoming.level,
          uid: outgoing.uid,
          toUid: incoming.uid,
          at: new Date().toISOString(),
        });
        safeStorageSet({ pendingTeamSwaps: state.pendingTeamSwaps });
        state.rotationStatus = rotationStatusText();
        publish();
      }
      if (!state.pendingTeamSwaps.length) state.rotationStatus = rotationStatusText();
    } catch (error) {
      rotationBlocked = true;
      state.rotationStatus = `轮换已暂停：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      await restoreScreen(previousScreen);
      rotationBusy = false;
      publish();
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
    if (!screen || screen === "team") return;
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
