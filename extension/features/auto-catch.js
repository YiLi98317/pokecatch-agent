// Apply the save-based planner's decisions using the game's controls.
(() => {
  const features = globalThis.PokeCatchFeatures ||= {};
  features.autoCatch = ctx => {
    const clickButton = pattern => {
      const button = [...document.querySelectorAll("button")]
        .find(el => pattern.test(el.textContent?.trim() || "") && ctx.isVisible(el));
      if (!button) throw new Error("找不到游戏操作按钮。");
      button.click();
    };
    async function applyChapter(chapter) {
      ctx.capturePreparing = true;
      try {
        clickButton(/^进度$/);
        await ctx.sleep(400);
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
        if (!confirmed || confirmed.length !== 1 || confirmed[0] !== key) {
          throw new Error("游戏存档尚未确认目标循环设置。");
        }
        const saved = ctx.cachedSavedGame;
        const control = await loopControl(key);
        const row = control?.closest(".mp-row");
        if (!row) throw new Error("找不到目标关卡操作按钮。");
        row.click();
        await ctx.sleep(250);
        const buttons = [...document.querySelectorAll(".mp-det button")]
          .filter(el => ctx.isVisible(el) && /^(重新开始|继续|开始)$/.test(el.textContent?.trim() || ""));
        const start = (saved?.chapter === chapter && buttons.find(el => el.textContent.trim() === "继续")) ||
          buttons.find(el => el.textContent.trim() === "开始") ||
          buttons.find(el => el.textContent.trim() === "重新开始") || buttons.find(el => el.textContent.trim() === "继续");
        if (!start) throw new Error("找不到目标关卡的开始按钮。");
        start.click();
        for (let attempt = 0; attempt < 20; attempt++) {
          await ctx.sleep(250);
          const updated = ctx.cachedSavedGame;
          if (updated?.chapter === chapter && !updated.paused && updated.nodeCount > 0) return;
        }
        throw new Error("已点击开始，但游戏存档尚未确认目标关卡运行。");
      } finally {
        ctx.capturePreparing = false;
      }
    }
    async function runCaptureLoop() {
      if (!ctx.state.targetId) throw new Error("请选择图鉴中的目标宝可梦。");
      if (!ctx.cachedSavedGame) throw new Error("无法读取游戏存档。");
      const targetId = ctx.state.targetId;
      const ownedBefore = new Set(ctx.cachedSavedGame.mons.map(mon => String(mon.uid)));
      ctx.capturePreparing = true;
      ctx.berryNavigationFailed = false;
      ctx.refreshState();
      let plan = ctx.capturePlan;
      if (!plan?.best) throw new Error(plan?.reason || "无法计算目标关卡。");
      if (ctx.state.captureMode === "roaming" && !plan.best.roaming) throw new Error("目标当前没有有效的漫游位置。");
      let selected = plan.best.chapter;
      await applyChapter(selected);
      ctx.state.phase = "运行中";
      ctx.state.message = `正在捕捉${ctx.state.target}。循环已设为所选关卡。`;
      ctx.updateBerryAutomation();
      ctx.publish();
      while (!ctx.stopCapture) {
        await ctx.sleep(1000);
        ctx.refreshState();
        const captured = ctx.cachedSavedGame?.mons.some(mon =>
          mon?.uid != null && String(mon.id) === targetId && !ownedBefore.has(String(mon.uid)));
        if (captured) {
          ctx.state.captureActive = false;
          ctx.state.phase = "已捕获";
          ctx.state.message = `已捕获${ctx.state.target}，自动捕捉已停止。`;
          ctx.updateBerryAutomation();
          ctx.publish();
          return;
        }
        plan = ctx.capturePlan;
        if (!plan?.best) throw new Error(plan?.reason || "当前没有可用关卡。");
        if (ctx.state.captureMode === "roaming" && !plan.best.roaming) throw new Error("漫游目标已离开当前地区或计时结束，自动追踪已停止。");
        if (plan.best.chapter !== selected && !ctx.rotationBusy) {
          selected = plan.best.chapter;
          await applyChapter(selected);
          ctx.state.message = `已根据当前条件更新${ctx.state.target}的捕捉关卡。`;
          ctx.updateBerryAutomation();
          ctx.publish();
        }
      }
      ctx.state.captureActive = false;
      ctx.state.phase = "空闲";
      ctx.state.message = "已手动停止自动捕捉。";
      ctx.updateBerryAutomation();
      ctx.publish();
    }
    function fail(error) {
      ctx.capturePreparing = false;
      ctx.stopCapture = true;
      ctx.state.captureActive = false;
      ctx.state.phase = "错误";
      ctx.state.message = error instanceof Error ? error.message : String(error);
      ctx.updateBerryAutomation();
      ctx.publish();
    }
    return { runCaptureLoop, fail };
  };
})();
