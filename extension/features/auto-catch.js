// Apply the save-based planner's decisions using the game's controls.
(() => {
  const features = globalThis.PokeCatchFeatures ||= {};
  features.autoCatch = ctx => {
    const trace = (event, details = {}) => {
      // Keep tracing scoped to an active auto-catch action. In particular, do
      // not collect page state while the extension is idle or after it stops.
      if (!ctx.state.captureActive) return;
      const saved = ctx.cachedSavedGame;
      const entry = { event, mode: ctx.state.captureMode, targetId: ctx.state.targetId,
        screen: ctx.currentScreen(), visibility: document.visibilityState,
        captureActive: ctx.state.captureActive, stopRequested: ctx.stopCapture,
        chapter: saved?.chapter ?? null, node: saved?.node ?? null,
        nodeCount: saved?.nodeCount ?? null, runs: saved?.runs ?? null,
        paused: saved?.paused ?? null, roamBattle: saved?.roamBattle ?? null,
        loops: ctx.savedLoopKeys, details,
        dialogs: [...document.querySelectorAll(".mp-det")].slice(0, 10).map(panel => ({
          visible: ctx.isVisible(panel), buttons: [...panel.querySelectorAll("button")].map(button => ({
            text: (button.textContent || "").trim().slice(0, 120), visible: ctx.isVisible(button), disabled: button.disabled
          }))
        })) };
      try { const request = chrome.runtime.sendMessage({ type: "POKECATCH_TRACE", entry }); if (request?.catch) request.catch(() => {}); } catch {}
    };
    const clickButton = pattern => {
      const button = [...document.querySelectorAll("button")]
        .find(el => pattern.test(el.textContent?.trim() || "") && ctx.isVisible(el));
      if (!button) throw new Error("找不到游戏操作按钮。");
      button.click();
    };
    async function waitForRoamingPlacement(plan, hasCapturedTarget) {
      if (plan?.best?.roaming) return plan;
      // The old location can expire a moment before the game saves the new one.
      ctx.capturePreparing = false;
      const deadline = Date.now() + 30000;
      while (!ctx.stopCapture && Date.now() < deadline) {
        await ctx.sleep(1000);
        ctx.refreshState();
        if (hasCapturedTarget()) break;
        plan = ctx.capturePlan;
        if (plan?.best?.roaming) break;
      }
      ctx.capturePreparing = true;
      return plan;
    }
    async function applyChapter(chapter, { restart = false } = {}) {
      ctx.capturePreparing = true;
      trace("chapter.begin", { requestedChapter: chapter, restart });
      try {
        clickButton(/^进度$/);
        await ctx.sleep(400);
        trace("chapter.progress_opened", { requestedChapter: chapter, restart });
        const key = String(chapter);
        const loops = ctx.savedLoopKeys;
        if (!Array.isArray(loops)) throw new Error("无法读取游戏循环设置。");
        const loopControl = async value => {
          const selector = `.pg-loop[data-loop="${CSS.escape(value)}"]`;
          let control = document.querySelector(selector);
          if (control && ctx.isVisible(control)) return control;
          const region = value.startsWith("L:") ? value.slice(2) :
            value === "L" ? "kanto" : globalThis.PokeCatchEncounterIndex?.chapters[Number(value)]?.reg || "kanto";
          const tab = document.querySelector(`.rg[data-rg="${CSS.escape(region)}"]`);
          if (tab) {
            tab.click();
            await ctx.sleep(300);
            control = document.querySelector(selector);
          }
          return control;
        };
        const clickLoop = async value => {
          const control = await loopControl(value);
          if (!control) throw new Error("找不到关卡循环操作按钮。");
          control.click();
          await ctx.sleep(250);
        };
        // Clear broad selections before enabling the chosen chapter.
        for (const old of [...loops].sort((a, b) => Number(b.startsWith("L")) - Number(a.startsWith("L")))) {
          if (old !== key) await clickLoop(old);
        }
        if (!ctx.savedLoopKeys?.includes(key)) await clickLoop(key);
        const confirmed = ctx.savedLoopKeys;
        trace("chapter.loops_checked", { requestedChapter: chapter, restart });
        if (!confirmed || confirmed.length !== 1 || confirmed[0] !== key) {
          throw new Error("游戏存档尚未确认目标循环设置。");
        }
        const saved = ctx.cachedSavedGame;
        const previousNode = saved?.node;
        const previousRuns = saved?.runs;
        const previousNodeCount = saved?.nodeCount;
        const previousNodes = JSON.stringify(saved?.nodes || null);
        const control = await loopControl(key);
        const row = control?.closest(".mp-row");
        if (!row) throw new Error("找不到目标关卡操作按钮。");
        row.click();
        trace("chapter.row_clicked", { requestedChapter: chapter, restart, rowVisible: ctx.isVisible(row) });
        const findStartButton = () => {
          const buttons = [...document.querySelectorAll(".mp-det button")]
            .filter(el => ctx.isVisible(el) && !el.disabled);
          const action = label => buttons.find(el => (el.textContent?.trim() || "").includes(label));
          const replay = action("重玩本章");
          const restartButton = action("重新开始");
          const continueButton = action("继续");
          const start = restart
            // Off stage, the game offers replay; in the active stage, it offers
            // restart and continue. Both begin a fresh roaming search run.
            ? replay || restartButton
            : (saved?.chapter === chapter && continueButton) ||
            action("开始") || replay || restartButton || continueButton;
          return { start, buttons };
        };
        let { start, buttons } = findStartButton();
        for (let attempt = 0; !start && attempt < 25; attempt++) {
          await ctx.sleep(100);
          ({ start, buttons } = findStartButton());
        }
        if (!start) {
          const labels = buttons.map(el => el.textContent?.trim()).filter(Boolean);
          trace("chapter.action_missing", { requestedChapter: chapter, restart, labels });
          throw new Error(`找不到目标关卡的开始按钮${labels.length ? `（当前选项：${labels.join(" / ")}）` : "（没有显示可用的关卡操作按钮）"}。`);
        }
        trace("chapter.action_clicked", { requestedChapter: chapter, restart, action: start.textContent?.trim() });
        start.click();
        for (let attempt = 0; attempt < 20; attempt++) {
          await ctx.sleep(250);
          const updated = ctx.cachedSavedGame;
          const restarted = !restart || updated?.runs !== previousRuns ||
            (Number.isInteger(previousNode) && Number.isInteger(updated?.node) && updated.node < previousNode) ||
            updated?.nodeCount !== previousNodeCount || JSON.stringify(updated?.nodes || null) !== previousNodes ||
            (attempt >= 5 && previousNode === 0 && updated?.node === 0 && updated?.chapter === chapter && !updated?.paused);
          if (updated?.chapter === chapter && !updated.paused && updated.nodeCount > 0 && restarted) {
            trace("chapter.confirmed", { requestedChapter: chapter, restart });
            return;
          }
        }
        throw new Error("已点击开始，但游戏存档尚未确认目标关卡运行。");
      } catch (error) {
        trace("chapter.failed", { requestedChapter: chapter, restart, error: String(error?.message || error) });
        throw error;
      } finally {
        ctx.capturePreparing = false;
      }
    }
    async function findSpecialRun(targetId, selected) {
      while (!ctx.stopCapture) {
        ctx.refreshState();
        if (!ctx.capturePlan?.best?.special) throw new Error(ctx.capturePlan?.reason || "条件遭遇当前不可用，已停止自动捕捉。");
        const saved = ctx.cachedSavedGame;
        const result = globalThis.PokeCatchPlanner?.specialRunStatus(targetId, saved);
        const alreadyPassed = result?.status === "present" && Number.isInteger(result.nodeIndex) &&
          Number.isInteger(saved?.node) && saved.node > result.nodeIndex;
        trace("special.run_checked", { status: result?.status || "unknown", eventNode: result?.nodeIndex ?? null,
          passed: alreadyPassed, chapter: saved?.chapter, node: saved?.node, runs: saved?.runs, nodeCount: saved?.nodeCount });
        if (result?.status === "present" && !alreadyPassed) return result;
        if (result?.status !== "absent" && !alreadyPassed) throw new Error(result?.reason || "无法读取条件遭遇生成结果；自动捕捉已停止。");
        trace("special.run_rerolled", { chapter: selected, runs: saved?.runs, reason: alreadyPassed ? "event-step-passed" : "event-not-generated" });
        await applyChapter(selected, { restart: true });
      }
    }
    async function runCaptureLoop() {
      trace("capture.started");
      if (!ctx.state.targetId) throw new Error("请选择图鉴中的目标宝可梦。");
      if (!ctx.cachedSavedGame) throw new Error("无法读取游戏存档。");
      const targetId = ctx.state.targetId;
      const ownedBefore = new Set(ctx.cachedSavedGame.mons.map(mon => String(mon.uid)));
      const hasCapturedTarget = () => ctx.cachedSavedGame?.mons.some(mon =>
        mon?.uid != null && String(mon.id) === targetId && !ownedBefore.has(String(mon.uid)));
      const finishCapturedTarget = () => {
        ctx.capturePreparing = false;
        ctx.state.captureActive = false;
        ctx.state.phase = "已捕获";
        if (ctx.state.captureMode !== "roaming") ctx.state.message = `已捕获${ctx.state.target}，自动捕捉已停止。`;
        ctx.updateBerryAutomation();
        ctx.publish();
      };
      ctx.capturePreparing = true;
      ctx.berryNavigationFailed = false;
      ctx.refreshState();
      let plan = ctx.capturePlan;
      if (ctx.state.captureMode === "roaming" && !plan?.best?.roaming) {
        plan = await waitForRoamingPlacement(plan, hasCapturedTarget);
      }
      if (hasCapturedTarget()) {
        finishCapturedTarget();
        return;
      }
      if (ctx.stopCapture) {
        ctx.state.captureActive = false;
        ctx.state.phase = "空闲";
        ctx.state.message = "";
        ctx.updateBerryAutomation();
        ctx.publish();
        return;
      }
      if (!plan?.best) throw new Error(plan?.reason || "无法计算目标关卡。");
      if (ctx.state.captureMode === "roaming" && !plan.best.roaming) throw new Error("目标当前没有有效的漫游位置。");
      let selected = plan.best.chapter;
      // If the target chapter is already active, the normal path chooses
      // Continue and preserves the user's in-progress run or battle.
      await applyChapter(selected);
      if (ctx.state.captureMode === "special") await findSpecialRun(targetId, selected);
      let roamingBattleSeen = false;
      let roamingBattleMissingPasses = 0;
      ctx.state.phase = "运行中";
      if (ctx.state.captureMode === "special") ctx.state.message = `正在寻找${plan.best.targetName}。符合地点与天气条件时检查本轮生成结果。`;
      else if (ctx.state.captureMode !== "roaming") ctx.state.message = `正在捕捉${ctx.state.target}。循环已设为所选关卡。`;
      ctx.updateBerryAutomation();
      ctx.publish();
      while (!ctx.stopCapture) {
        await ctx.sleep(1000);
        ctx.refreshState();
        if (hasCapturedTarget()) {
          trace("capture.caught");
          finishCapturedTarget();
          return;
        }
        if (ctx.state.captureMode === "roaming") {
          const inTargetBattle = Number(ctx.cachedSavedGame?.roamBattle) === Number(targetId);
          if (inTargetBattle) {
            if (!roamingBattleSeen) trace("roaming.battle_started");
            roamingBattleSeen = true;
            roamingBattleMissingPasses = 0;
          } else if (roamingBattleSeen) {
            roamingBattleMissingPasses++;
            // Wait for two save observations after the battle disappears. This
            // avoids restarting on a transient save between battle states.
            if (roamingBattleMissingPasses >= 2 && !ctx.rotationBusy) {
              trace("roaming.battle_ended");
              roamingBattleSeen = false;
              roamingBattleMissingPasses = 0;
              await applyChapter(selected, { restart: true });
              ctx.updateBerryAutomation();
              ctx.publish();
              continue;
            }
          }
        }
        let specialEventPending = false;
        if (ctx.state.captureMode === "special") {
          const result = globalThis.PokeCatchPlanner?.specialRunStatus(targetId, ctx.cachedSavedGame);
          if (result?.status === "present" && Number.isInteger(result.nodeIndex) && Number.isInteger(ctx.cachedSavedGame?.node)) {
            if (ctx.cachedSavedGame.node > result.nodeIndex && !ctx.rotationBusy) {
              trace("special.event_step_passed", { eventNode: result.nodeIndex, node: ctx.cachedSavedGame.node });
              await applyChapter(selected, { restart: true });
              await findSpecialRun(targetId, selected);
              ctx.updateBerryAutomation();
              ctx.publish();
              continue;
            }
            specialEventPending = ctx.cachedSavedGame.node <= result.nodeIndex;
          }
        }
        plan = ctx.capturePlan;
        if (ctx.state.captureMode === "roaming" && !plan?.best?.roaming) {
          plan = await waitForRoamingPlacement(plan, hasCapturedTarget);
          if (hasCapturedTarget()) {
            finishCapturedTarget();
            return;
          }
          if (ctx.stopCapture) break;
        }
        if (!plan?.best && !specialEventPending) throw new Error(plan?.reason || "当前没有可用关卡。");
        if (ctx.state.captureMode === "roaming" && !plan.best.roaming) throw new Error("漫游目标已离开当前地区或计时结束，自动追踪已停止。");
        if (plan?.best && plan.best.chapter !== selected && !ctx.rotationBusy) {
          trace("capture.chapter_changed", { previousChapter: selected, requestedChapter: plan.best.chapter });
          selected = plan.best.chapter;
          await applyChapter(selected);
          if (ctx.state.captureMode === "special") await findSpecialRun(targetId, selected);
          if (ctx.state.captureMode !== "roaming") ctx.state.message = `已根据当前条件更新${ctx.state.target}的捕捉关卡。`;
          ctx.updateBerryAutomation();
          ctx.publish();
        }
      }
      ctx.state.captureActive = false;
      ctx.state.phase = "空闲";
      if (ctx.state.captureMode !== "roaming") ctx.state.message = "已手动停止自动捕捉。";
      ctx.updateBerryAutomation();
      ctx.publish();
    }
    function fail(error) {
      trace("capture.failed", { error: String(error?.message || error) });
      ctx.capturePreparing = false;
      ctx.stopCapture = true;
      ctx.state.captureActive = false;
      ctx.state.phase = "错误";
      ctx.state.message = error instanceof Error ? error.message : String(error);
      ctx.state.errorMessage = ctx.state.message;
      ctx.updateBerryAutomation();
      ctx.publish();
    }
    return { runCaptureLoop, fail };
  };
})();
