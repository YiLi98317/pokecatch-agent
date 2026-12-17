// team-rotation feature. Shared game state and helpers are provided by content.js.
(() => {
  const features = globalThis.PokeCatchFeatures ||= {};
  features.teamRotation = (ctx) => {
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

    function reconcilePendingSwaps(savedGame) {
      if (!ctx.state.pendingTeamSwaps.length || !savedGame) return;
      let changed = false;
      const remaining = [];
      for (const swap of ctx.state.pendingTeamSwaps) {
        const stillPlanned = Boolean(swap.toUid && savedGame.team.includes(swap.toUid) && (!swap.uid || !savedGame.team.includes(swap.uid)));
        const replacementIsDeployed = Boolean(swap.toUid && savedGame.road?.includes(swap.toUid) && (!swap.uid || !savedGame.road.includes(swap.uid)));
        if (!stillPlanned || replacementIsDeployed) {
          changed = true;
          continue;
        }
        remaining.push(swap);
      }
      if (!changed) return;
      ctx.state.pendingTeamSwaps = remaining;
      ctx.safeStorageSet({ pendingTeamSwaps: ctx.state.pendingTeamSwaps });
      ctx.state.rotationStatus = rotationStatusText();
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
    const count = ctx.state.pendingTeamSwaps.length;
    if (count) return `已编辑 ${count} 项队伍替换，阵容将在下一个宝可梦中心生效。`;
    return "暂无待生效替换。";
  }

  function checkRotationAtStep(savedGame) {
    if (!savedGame || savedGame.node === null || savedGame.chapter === null) return;
    if (ctx.rotationBusy || ctx.capturePreparing) return;
    const stepKey = `${savedGame.chapter}:${savedGame.runs}:${savedGame.node}`;
    if (stepKey === ctx.lastRotationStepKey) return;
    ctx.lastRotationStepKey = stepKey;
    const cap = currentLevelCap(savedGame);
    if (!cap) return;
    const pendingUids = new Set(ctx.state.pendingTeamSwaps.map((swap) => swap.uid));
    const capped = savedGame.team.map((uid) => savedGame.mons.find((mon) => mon.uid === uid))
      .filter((member) => {
        const memberCap = member && levelCapForMember(savedGame, member);
        return memberCap && member.level >= memberCap && !pendingUids.has(member.uid);
      });
    const hasEmptySlot = savedGame.team.length < 6;
    if (!capped.length && !hasEmptySlot) return;
    void rotateCappedMembers(cap, new Set(capped.map((member) => member.uid)));
  }

  async function rotateCappedMembers(cap, cappedUids) {
    if (!ctx.state.autoLevelEnabled || ctx.rotationBusy || ctx.capturePreparing || ctx.berryNavigating || ctx.berryPreviousScreen || ctx.berryOpenedPanel || (ctx.berrySettings.enabled && ctx.berryPending && Date.now() - ctx.berryLastAttempt < 30000) || ctx.rotationBlocked || !cap) return;
    ctx.rotationBusy = true;
    const previousScreen = ctx.currentScreen();
    ctx.traceFeature?.("team_rotation.started", { cap, cappedCount: cappedUids.size, previousScreen });
    try {
      ctx.state.rotationStatus = `正在检查是否有队员达到 Lv.${cap}…`;
      ctx.publish();
      const teamButton = document.querySelector('button[data-screen="team"]');
      if (!teamButton || !ctx.isVisible(teamButton)) {
        ctx.traceFeature?.("team_rotation.game_screen_unavailable");
        ctx.state.rotationStatus = "请先进入游戏存档。";
        ctx.publish();
        return;
      }
      if (!previousScreen) {
        ctx.traceFeature?.("team_rotation.current_screen_unknown");
        ctx.state.rotationStatus = "未能识别当前页面，已跳过队伍检查以避免切换页面。";
        ctx.publish();
        return;
      }
      teamButton.click();
      await ctx.sleep(350);
      if (!document.querySelector("#team-slots") || !document.querySelector("#pc-grid")) {
        throw new Error("无法读取队伍或电脑页面。");
      }

      const savedGame = ctx.readSavedGameState();
      if (!savedGame) throw new Error("无法读取当前游戏存档。");
      const monsByUid = new Map(savedGame.mons.map((mon) => [mon.uid, mon]));
      const attempted = new Set();
      let failed = false;
      while (ctx.state.autoLevelEnabled) {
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
        ctx.traceFeature?.("team_rotation.swap_attempt", { slot: target.index, outgoing: target.name, incoming: candidate.element.getAttribute("title") || null, level: incoming.level });
        const succeeded = await dragPokemon(candidate.element, slots[target.index], incoming.uid, target.index);
        if (!succeeded) {
          ctx.traceFeature?.("team_rotation.swap_failed", { slot: target.index, incomingId: incoming.id });
          failed = true;
          continue;
        }
        ctx.state.pendingTeamSwaps.push({
          from: target.filled ? target.name : null,
          fromLevel: target.filled ? target.level : null,
          to: candidate.element.getAttribute("title")?.replace(/\s+Lv\..*$/, "") || `#${incoming.id}`,
          toLevel: incoming.level,
          uid: target.uid || null,
          toUid: incoming.uid,
          at: new Date().toISOString(),
        });
        ctx.safeStorageSet({ pendingTeamSwaps: ctx.state.pendingTeamSwaps });
        ctx.traceFeature?.("team_rotation.swap_planned", { slot: target.index, incomingId: incoming.id, pendingCount: ctx.state.pendingTeamSwaps.length });
        ctx.state.rotationStatus = rotationStatusText();
        ctx.publish();
      }
      if (!ctx.state.pendingTeamSwaps.length) {
        ctx.state.rotationStatus = failed ? "部分宝可梦未能加入队伍，将在下一步重新检查。" : rotationStatusText();
      }
    } catch (error) {
      ctx.traceFeature?.("team_rotation.failed", { error: String(error?.message || error) });
      ctx.rotationBlocked = true;
      ctx.state.rotationStatus = `轮换已暂停：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      await ctx.restoreScreen(previousScreen);
      ctx.rotationBusy = false;
      ctx.traceFeature?.("team_rotation.finished", { pendingCount: ctx.state.pendingTeamSwaps.length });
      ctx.updateBerryAutomation();
      ctx.publish();
      if (ctx.state.autoLevelEnabled) checkRotationAtStep(ctx.readSavedGameState());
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
    await ctx.sleep(450);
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
    await ctx.sleep(450);
    slot = document.querySelectorAll("#team-slots .slot")[slotIndex];
    return slot?.dataset.uid === incomingUid;
  }

    return { reconcilePendingSwaps, readTeamFromPanel, currentLevelCap, levelCapForMember, rotationStatusText, checkRotationAtStep, rotateCappedMembers, dragPokemon };
  };
})();
