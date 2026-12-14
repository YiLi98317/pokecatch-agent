(() => {
  if (window.__pokeCatchHelperLoaded) return;
  window.__pokeCatchHelperLoaded = true;

  const aliases = { "大针蜂": ["大针蜂"] };
  const state = { captureActive: false, autoLevelEnabled: false, rotationStatus: "已关闭。", pendingTeamSwaps: [], target: "大针蜂", phase: "空闲", message: "自动捕捉已关闭。", stage: null, progress: null, activity: null, cycleStrategy: null, team: null, events: [], raw: {} };
  let stopCapture = false;
  let loopPromise = null;
  let lastEventKey = "";
  let ownsStageCycle = false;
  let lastRawSavedAt = 0;
  let rotationBusy = false;
  let lastRotationKey = "";
  let rotationBlocked = false;
  let capturePreparing = false;
  let lastKnownScreen = document.querySelector("button[data-screen].active")?.dataset.screen || "";
  let cachedCapStage = "";
  let cachedLevelCap = null;

  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("button[data-screen]") : null;
    if (button?.dataset.screen) lastKnownScreen = button.dataset.screen;
  }, true);

  chrome.storage.local.get({ target: "大针蜂", pokeCatchEvents: [], pokeCatchRaw: [], autoLevelTeamEnabled: false, pendingTeamSwaps: [] }, (stored) => {
    state.target = stored.target === "Beedrill" ? "大针蜂" : String(stored.target || "大针蜂");
    chrome.storage.local.set({ target: state.target });
    state.events = Array.isArray(stored.pokeCatchEvents) ? stored.pokeCatchEvents.slice(-100) : [];
    state.rawObservations = Array.isArray(stored.pokeCatchRaw) ? stored.pokeCatchRaw.slice(-30) : [];
    state.autoLevelEnabled = Boolean(stored.autoLevelTeamEnabled);
    state.pendingTeamSwaps = Array.isArray(stored.pendingTeamSwaps) ? stored.pendingTeamSwaps : [];
    state.rotationStatus = state.autoLevelEnabled ? rotationStatusText() : "已关闭。";
    refreshState();
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_STATE") {
      refreshState();
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "GET_RAW") {
      sendResponse({ observations: state.rawObservations || [], latest: snapshot().raw });
      return false;
    }
    if (message?.type === "SET_TARGET") {
      if (state.captureActive) { sendResponse(snapshot()); return false; }
      state.target = String(message.target || "大针蜂").trim();
      chrome.storage.local.set({ target: state.target });
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_AUTO_LEVEL") {
      state.autoLevelEnabled = Boolean(message.enabled);
      if (state.autoLevelEnabled) rotationBlocked = false;
      lastRotationKey = "";
      state.rotationStatus = state.autoLevelEnabled ? "正在读取队伍等级…" : rotationStatusText();
      chrome.storage.local.set({ autoLevelTeamEnabled: state.autoLevelEnabled });
      if (state.autoLevelEnabled) refreshState();
      else publish();
      sendResponse(snapshot());
      return false;
    }
    if (message?.type === "SET_CAPTURE") {
      state.target = String(message.target || state.target || "大针蜂").trim();
      if (message.enabled && !state.captureActive) {
        stopCapture = false;
        state.events = [];
        state.rawObservations = [];
        lastEventKey = "";
        lastRawSavedAt = 0;
        chrome.storage.local.set({ pokeCatchEvents: [], pokeCatchRaw: [] });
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

  function refreshState() {
    const text = document.body?.innerText || "";
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    const progressMatch = text.match(/第\s*(\d+)\s*步\s*\/\s*共\s*(\d+)\s*步(?:\s*[·•]\s*(\d+)\s*%)?/);
    const currentRow = document.querySelector(".mp-row.current");
    const currentStage = currentRow?.querySelector(".t b")?.textContent?.trim() || null;
    const cycleStages = [...document.querySelectorAll(".mp-row .pg-loop")]
      .filter((control) => control.getAttribute("aria-checked") === "true")
      .map((control) => control.closest(".mp-row")?.querySelector(".t b")?.textContent?.trim())
      .filter(Boolean);
    const activityLine = lines.filter((line) => /第\s*\d+\s*步\s*\/\s*共\s*\d+\s*步|野生的.+出现了|向你发起了.+对战|正在对战|等你|等待选择/.test(line)).at(-1) || null;
    const encounter = text.match(/(?:野生的\s*)?([^\n！!]{1,24})出现了[！!]?/);
    state.stage = currentStage || stageFromHeader(text) || state.stage;
    state.levelCap = currentLevelCap();
    state.progress = progressMatch ? { step: Number(progressMatch[1]), total: Number(progressMatch[2]), percent: progressMatch[3] ? Number(progressMatch[3]) : null } : null;
    state.activity = activityLine || encounter?.[1]?.trim() || (state.captureActive ? "遭遇战之间" : null);
    state.cycleStrategy = cycleStages.length === 1 ? `每轮重复：${cycleStages[0]}` : cycleStages.length > 1 ? `按顺序循环 ${cycleStages.length} 个关卡` : "未选择循环关卡";
    const team = readProgressTeam() || readVisibleTeam(lines);
    if (team) state.team = team;
    if (state.pendingTeamSwaps.length && /宝可梦中心/.test(text)) {
      state.pendingTeamSwaps = [];
      lastRotationKey = "";
      chrome.storage.local.set({ pendingTeamSwaps: [] });
    }
    if (state.pendingTeamSwaps.length) state.rotationStatus = rotationStatusText();
    state.raw = { title: document.title, url: location.href, sampledAt: new Date().toISOString(), cycleStages };
    const eventKey = JSON.stringify([state.stage, state.progress, state.activity, getTargetStatus(state.target)]);
    if (eventKey !== lastEventKey && (state.stage || state.progress || state.activity)) {
      state.events.push({ at: new Date().toISOString(), stage: state.stage, progress: state.progress, activity: state.activity, targetStatus: getTargetStatus(state.target) });
      state.events = state.events.slice(-100);
      lastEventKey = eventKey;
      chrome.storage.local.set({ pokeCatchEvents: state.events });
    }
    if (Date.now() - lastRawSavedAt >= 30_000) {
      state.rawObservations ||= [];
      state.rawObservations.push({ at: state.raw.sampledAt, ...state.raw, visibleText: text.slice(0, 8000) });
      state.rawObservations = state.rawObservations.slice(-30);
      lastRawSavedAt = Date.now();
      chrome.storage.local.set({ pokeCatchRaw: state.rawObservations });
    }
    publish();
    if (state.autoLevelEnabled) checkVisibleRosterForCap(team);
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

  function checkVisibleRosterForCap(team) {
    const cap = state.levelCap;
    if (!cap || !team?.roster?.length) return;
    const pendingNames = new Set(state.pendingTeamSwaps.map((swap) => swap.from));
    const capped = team.roster.filter((member) => member.level >= cap && !pendingNames.has(member.name));
    if (!capped.length) return;
    const key = `${state.stage || ""}:${cap}:${capped.map((member) => `${member.name}:${member.level}`).sort().join(",")}`;
    if (key === lastRotationKey) return;
    lastRotationKey = key;
    void rotateCappedMembers(cap);
  }

  function getTargetStatus(target) {
    const names = aliases[target] || [target];
    const entry = [...document.querySelectorAll(".mp-pk [data-dex]")].find((element) => names.some((name) => element.getAttribute("title")?.includes(name)));
    return entry?.className || null;
  }

  async function runCaptureLoop() {
    capturePreparing = true;
    if (!state.target) throw new Error("请先输入目标宝可梦。");
    const continueButton = findTextButton(/^继续$/);
    if (continueButton) { continueButton.click(); await sleep(1000); }
    await dismissWelcomeBack();
    await setBlackScreenNever();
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
    startButton.click();
    capturePreparing = false;
    state.phase = "运行中";
    state.message = `正在运行${state.stage || "当前关卡"}，捕获${state.target}或手动关闭后停止。`;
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

  function currentLevelCap() {
    const stage = document.querySelector(".mp-row.current .t b")?.textContent?.trim() || state.stage || "";
    if (stage && stage === cachedCapStage && cachedLevelCap) return cachedLevelCap;
    const match = (document.body?.innerText || "").match(/Lv\.\s*\d+\s*[–—-]\s*(\d+)/);
    const cap = match ? Number(match[1]) : null;
    if (stage && cap) {
      cachedCapStage = stage;
      cachedLevelCap = cap;
    }
    return cap;
  }

  function rotationStatusText() {
    const count = state.pendingTeamSwaps.length;
    if (count) return `已编辑 ${count} 项队伍替换，阵容将在下一个宝可梦中心生效。`;
    return state.autoLevelEnabled ? "根据主页面队伍等级等待轮换时机。" : "已关闭。";
  }

  async function rotateCappedMembers(cap) {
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
      }).filter((member) => member.uid && member.level > 0 && member.level < cap)
        .sort((a, b) => b.level - a.level);
      const pendingNames = new Set(state.pendingTeamSwaps.map((swap) => swap.from));
      const capped = teamSlots.filter((member) => member.uid && member.level >= cap && !pendingNames.has(member.name));
      if (!capped.length) {
        state.rotationStatus = state.pendingTeamSwaps.length ? rotationStatusText() : `当前队伍没有 Lv.${cap} 的队员。`;
        publish();
        return;
      }
      if (!boxed.length) {
        state.rotationStatus = `队员已达到 Lv.${cap}，但电脑中没有低于此等级的宝可梦。`;
        publish();
        return;
      }

      const count = Math.min(capped.length, boxed.length);
      for (let index = 0; index < count; index += 1) {
        if (!state.autoLevelEnabled) break;
        const outgoing = capped[index];
        const incoming = boxed[index];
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
          at: new Date().toISOString(),
        });
        chrome.storage.local.set({ pendingTeamSwaps: state.pendingTeamSwaps });
        state.events.push({
          at: new Date().toISOString(),
          stage: state.stage,
          activity: `已排入队伍替换：${outgoing.name} → ${incoming.name}`,
          targetStatus: "将在下一个宝可梦中心生效",
        });
        state.events = state.events.slice(-100);
        chrome.storage.local.set({ pokeCatchEvents: state.events });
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
    return lastKnownScreen || document.querySelector("button[data-screen].active")?.dataset.screen || "";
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

  async function setBlackScreenNever() {
    const settings = document.querySelector('button[aria-label="设置"]');
    if (!findExactText("从不")) settings?.click();
    await sleep(300);
    const battery = findExactText("电池");
    if (!findExactText("从不")) battery?.click();
    await sleep(250);
    const never = findExactText("从不");
    if (!never) throw new Error("找不到黑屏计时的“从不”选项。");
    if (never.getAttribute("aria-checked") !== "true") never.click();
    await sleep(200);
    if (never.getAttribute("aria-checked") !== "true") throw new Error("无法将黑屏计时设为“从不”。");
    const close = document.querySelector('button[aria-label="关闭"]');
    if (close && isVisible(close)) close.click();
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

  setInterval(refreshState, 1000);
  refreshState();
})();
