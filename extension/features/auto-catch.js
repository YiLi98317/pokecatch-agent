// auto-catch feature. Shared game state and helpers are provided by content.js.
(() => {
  const features = globalThis.PokeCatchFeatures ||= {};
  features.autoCatch = (ctx) => {
    const aliases = { "大针蜂": ["大针蜂"] };

    function getTargetStatus(target) {
      const names = aliases[target] || [target];
      const entry = [...document.querySelectorAll(".mp-pk [data-dex]")].find((element) => names.some((name) => element.getAttribute("title")?.includes(name)));
      return entry?.className || null;
    }

    async function runCaptureLoop() {
      ctx.capturePreparing = true;
      if (!ctx.state.target) throw new Error("请先输入目标宝可梦。");
      ctx.state.message = "请在游戏设置中手动开启“黑屏计时：从不”；助手不会更改此设置。";
      ctx.publish();
      const continueButton = findTextButton(/^继续$/);
      if (continueButton) { continueButton.click(); await ctx.sleep(1000); }
      await dismissWelcomeBack();
      clickNav(/^进度$/);
      await ctx.sleep(700);
      const stageRow = document.querySelector(".mp-row.current");
      if (!stageRow) throw new Error("在进度页面中找不到当前关卡。");
      stageRow.click();
      await ctx.sleep(300);
      const targetEntry = findTargetPreview(ctx.state.target);
      if (!targetEntry) throw new Error(`当前关卡预览中没有发现${ctx.state.target}。`);
      ctx.state.stage = document.querySelector(".mp-det h3")?.textContent?.trim() || ctx.state.stage;
      ctx.ownsStageCycle = await enableStageCycle(stageRow);
      const startButton = [...document.querySelectorAll(".mp-det button")].filter((button) => /重新开始|继续/.test(button.textContent || "")).at(-1);
      if (!startButton) throw new Error("找不到当前关卡的开始按钮。");
      const startedStage = document.querySelector(".mp-det h3")?.textContent?.trim() || ctx.state.stage || "未知关卡";
      ctx.state.stage = startedStage;
      startButton.click();
      ctx.capturePreparing = false;
      ctx.updateBerryAutomation();
      ctx.state.phase = "运行中";
      ctx.state.message = `正在运行${ctx.state.stage || "当前关卡"}，捕获${ctx.state.target}或手动关闭后停止。请手动确认黑屏计时设为“从不”。`;
      ctx.publish();

      while (!ctx.stopCapture) {
        await ctx.sleep(1000);
        ctx.refreshState();
        const names = aliases[ctx.state.target] || [ctx.state.target];
        const entry = [...document.querySelectorAll(".mp-pk [data-dex]")].find((element) => names.some((name) => element.getAttribute("title")?.includes(name)));
        const text = document.body?.innerText || "";
        if (entry?.className.includes("got") || names.some((name) => text.includes(`捕获了${name}`))) {
          await disableOwnedStageCycle();
          ctx.state.captureActive = false;
          ctx.state.phase = "已捕获";
          ctx.state.message = `已捕获${ctx.state.target}，自动捕捉已停止。`;
          ctx.state.activity = `已捕获${ctx.state.target}`;
          ctx.publish();
          return;
        }
        if (/轻触屏幕观看对战|点击观看对战/.test(text)) {
          if (ctx.rotationBusy) continue;
          const prompt = [...document.querySelectorAll("body *")].find((element) => element.children.length === 0 && /轻触屏幕观看对战|点击观看对战/.test(element.textContent || ""));
          if (prompt && ctx.isVisible(prompt)) prompt.click();
        }
      }
      await disableOwnedStageCycle();
      ctx.state.captureActive = false;
      ctx.state.phase = "空闲";
      ctx.state.message = "已手动停止自动捕捉。";
      ctx.publish();
    }

    async function dismissWelcomeBack() {
      const acknowledge = findTextButton(/^太棒了！?$/);
      if (acknowledge) { acknowledge.click(); await ctx.sleep(500); }
      const close = document.querySelector(".modal-body .dc-x");
      if (close && ctx.isVisible(close)) { close.click(); await ctx.sleep(400); }
    }

    async function enableStageCycle(row) {
      const toggle = row.querySelector(".pg-loop");
      if (!toggle) throw new Error("找不到当前关卡的循环开关。");
      const changedByHelper = toggle.getAttribute("aria-checked") !== "true";
      if (changedByHelper) toggle.click();
      await ctx.sleep(200);
      if (toggle.getAttribute("aria-checked") !== "true") throw new Error("无法开启当前关卡循环。");
      return changedByHelper;
    }

    async function disableOwnedStageCycle() {
      if (!ctx.ownsStageCycle) return;
      ctx.ownsStageCycle = false;
      const toggle = document.querySelector(".mp-row.current .pg-loop");
      if (toggle?.getAttribute("aria-checked") === "true") {
        toggle.click();
        await ctx.sleep(150);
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
      return [...document.querySelectorAll("button")].find((element) => pattern.test(element.textContent?.trim() || "") && ctx.isVisible(element));
    }

    function findExactText(text) {
      return [...document.querySelectorAll("[role=radio],button,[role=button],label,span")].find((element) => element.textContent?.trim() === text && ctx.isVisible(element));
    }

    function fail(error) {
      ctx.capturePreparing = false;
      ctx.stopCapture = true;
      disableOwnedStageCycle().catch(() => {});
      ctx.state.captureActive = false;
      ctx.state.phase = "错误";
      ctx.state.message = error instanceof Error ? error.message : String(error);
      ctx.publish();
    }

    return { getTargetStatus, runCaptureLoop, dismissWelcomeBack, enableStageCycle, disableOwnedStageCycle, findTargetPreview, clickNav, findTextButton, findExactText, fail };
  };
})();
