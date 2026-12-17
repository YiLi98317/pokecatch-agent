// berries feature. Shared game state and helpers are provided by content.js.
(() => {
  const features = globalThis.PokeCatchFeatures ||= {};
  features.berries = (ctx) => {
    const visibleElement = selector => [...document.querySelectorAll(selector)].find(ctx.isVisible) || null;
    function scheduleBerryWake(at) {
      if (ctx.berryWakeTimer !== null) clearTimeout(ctx.berryWakeTimer);
      ctx.berryWakeTimer = null;
      if ((!ctx.berrySettings.enabled && !ctx.state.captureActive) || !Number.isFinite(at)) return;
      ctx.berryWakeTimer = setTimeout(() => {
        ctx.berryWakeTimer = null;
        updateBerryAutomation();
        ctx.publish();
      }, Math.max(1, Math.min(at - Date.now(), 2147483647)));
    }

    function updateBerryAutomation() {
      // Recalculate from absolute save timestamps after every relevant change.
      scheduleBerryWake(null);
      const saved = ctx.cachedSavedGame;
      const now = Date.now();
      const rows = ctx.berryFamilies.map((berry) => {
        const active = saved?.buffs?.[berry.family];
        const until = Number(active?.until) || 0;
        const matching = active?.key === berry.key || Boolean(berry.fallback && active?.key === berry.fallback);
        const plannedForCapture = ctx.state.captureActive && ctx.capturePlan?.best && (
          berry.family === "capture" || berry.key === ctx.capturePlan.best.berry ||
          (ctx.capturePlan.best.roaming && berry.key === "rowap-berry")
        );
        return {
          ...berry, enabled: Boolean(berry.required || plannedForCapture || ctx.berrySettings.optional.includes(berry.key)),
          quantity: saved?.items ? Number(saved.items[berry.key]) || 0 : null,
          fallbackQuantity: berry.fallback && saved?.items ? Number(saved.items[berry.fallback]) || 0 : 0,
          activeKey: until > now ? active?.key : null,
          until: until > now ? until : 0,
          matching: until > now && matching,
        };
      });
      const captureRow = rows.find(b => b.family === "capture");
      if (ctx.state.captureActive && ctx.capturePlan?.best && captureRow) {
        ctx.state.captureBerryStatus = ctx.berryNavigationFailed ? "无法打开消耗品，未确认使用树果。" :
          ctx.berryPending?.family === "capture" ? "正在等待存档确认捕获树果。" :
          captureRow.activeKey === "golden-razz-berry" ? "金色蔓莓果加成已生效。" :
          captureRow.activeKey === "razz-berry" && !(captureRow.quantity > 0) ? "普通蔓莓果加成已生效。" :
          captureRow.quantity > 0 || captureRow.fallbackQuantity > 0 ? "正在准备使用捕获树果。" :
          captureRow.activeKey ? "普通蔓莓果加成已生效。" : "背包中没有可用的捕获树果。";
      } else ctx.state.captureBerryStatus = null;
      const roamingRow = rows.find(b => b.key === "rowap-berry");
      if (ctx.state.captureActive && ctx.capturePlan?.best?.roaming && roamingRow) {
        ctx.state.roamingBerryStatus = ctx.berryNavigationFailed ? "无法打开消耗品，未确认使用漫游时长树果。" :
          ctx.berryPending?.family === "roam" ? "正在等待存档确认漫游时长树果。" :
          roamingRow.activeKey === "rowap-berry" ? "漫游时长加成已生效。" :
          roamingRow.quantity > 0 ? "正在准备使用漫游时长树果。" :
          "背包中没有可用的漫游时长树果。";
      } else ctx.state.roamingBerryStatus = null;
      ctx.state.berryAutomation = {
        enabled: ctx.berrySettings.enabled, optional: [...ctx.berrySettings.optional], rows,
        status: !ctx.berrySettings.enabled && ctx.state.captureActive && ctx.capturePlan?.best ? "自动捕捉期间按计划使用树果。" : !ctx.berrySettings.enabled ? "已关闭。" : !saved?.items || !saved?.buffs ? "等待读取游戏存档。" : "自动维持已启用的加成，耗尽后暂停。",
      };
      if (!ctx.berrySettings.enabled && !ctx.state.captureActive) {
        void restoreBerryScreen();
        return;
      }
      if (!ctx.storageReady || !saved?.items || !saved?.buffs) return;
      const expirations = rows.filter((row) => row.enabled && row.until > now).map((row) => row.until);
      if (expirations.length) scheduleBerryWake(Math.min(...expirations));
      if (ctx.rotationBusy || ctx.capturePreparing || ctx.berryNavigating) return;
      // Consume at most one berry per pass. Wait for the game to save before
      // attempting another click, including when the UI fails to respond.
      if (ctx.berryPending) {
        const quantity = Number(saved.items[ctx.berryPending.key]) || 0;
        const buff = saved.buffs[ctx.berryPending.family];
        if (quantity < ctx.berryPending.quantity || (buff?.key === ctx.berryPending.key && Number(buff.until) > now)) {
          ctx.traceFeature?.("berries.use_confirmed", { key: ctx.berryPending.key, family: ctx.berryPending.family });
          ctx.berryPending = null;
        } else {
          const confirmationDeadline = ctx.berryLastAttempt + 30000;
          ctx.state.berryAutomation.status = now >= confirmationDeadline
            ? "使用未确认，请关闭并重新开启自动吃树果以重试。"
            : "正在使用树果，等待游戏存档确认。";
          if (now < confirmationDeadline) scheduleBerryWake(Math.min(confirmationDeadline, ...expirations));
          else {
            ctx.traceFeature?.("berries.use_unconfirmed", { key: ctx.berryPending.key, family: ctx.berryPending.family });
            void restoreBerryScreen();
          }
          return;
        }
      }
      const upgradeCapture = Boolean(ctx.state.captureActive && ctx.capturePlan?.best &&
        captureRow?.activeKey === "razz-berry" && captureRow.quantity > 0);
      const row = (upgradeCapture && captureRow) || rows.find(b => {
        const plannedForCapture = ctx.state.captureActive && ctx.capturePlan?.best && (
          b.family === "capture" || b.key === ctx.capturePlan.best.berry ||
          (ctx.capturePlan.best.roaming && b.key === "rowap-berry")
        );
        return b.enabled && (ctx.berrySettings.enabled || plannedForCapture) && !b.activeKey &&
          (b.quantity > 0 || b.fallbackQuantity > 0);
      });
      if (!row) {
        void restoreBerryScreen();
        return;
      }
      const key = row.quantity > 0 ? row.key : row.fallback;
      const button = visibleElement('.bag-cell.berry[data-k="' + CSS.escape(key) + '"]');
      if (!button || !ctx.isVisible(button) || button.disabled) {
        if (ctx.berryNavigationFailed) {
          ctx.state.berryAutomation.status = "无法打开消耗品，请检查游戏页面并重新开启自动吃树果。";
          return;
        }
        ctx.state.berryAutomation.status = "正在寻找冒险页面的消耗品。";
        if (!ctx.berryPreviousScreen && ctx.currentScreen() !== "adventure") {
          void openBerryScreen();
        } else {
          const head = visibleElement(".bag-box .zone-head");
          if (head?.getAttribute("aria-expanded") === "false" && ctx.isVisible(head)) {
            ctx.berryOpenedPanel = true;
            head.click();
            queueMicrotask(updateBerryAutomation);
          }
        }
        return;
      }
      ctx.berryLastAttempt = now;
      ctx.berryPending = { key, family: row.family, quantity: Number(saved.items[key]) || 0 };
      ctx.traceFeature?.("berries.use_attempt", { key, family: row.family, quantity: ctx.berryPending.quantity });
      ctx.state.berryAutomation.status = "正在使用树果，等待游戏存档确认。";
      scheduleBerryWake(Math.min(ctx.berryLastAttempt + 30000, ...expirations));
      button.click();
    }

    async function openBerryScreen() {
      const previous = ctx.currentScreen();
      const button = document.querySelector('button[data-screen="adventure"]');
      if (!button || !ctx.isVisible(button) || ctx.berryNavigating) return;
      ctx.berryNavigating = true;
      ctx.berryPreviousScreen = previous;
      ctx.traceFeature?.("berries.open_inventory", { previousScreen: previous });
      try {
        button.click();
        if (!await waitForGameElement(".bag-box", 3000)) ctx.berryNavigationFailed = true;
      } finally {
        ctx.berryNavigating = false;
        if (ctx.berryNavigationFailed) ctx.traceFeature?.("berries.inventory_navigation_failed", { previousScreen: previous });
        if (ctx.berryNavigationFailed) await restoreBerryScreen();
        updateBerryAutomation();
        ctx.publish();
      }
    }

    async function waitForGameElement(selector, timeout) {
      const deadline = Date.now() + timeout;
      do {
        if (visibleElement(selector)) return true;
        await ctx.sleep(100);
      } while (Date.now() < deadline);
      return false;
    }

    async function restoreBerryScreen() {
      if (ctx.berryNavigating || (!ctx.berryPreviousScreen && !ctx.berryOpenedPanel)) return;
      const previous = ctx.berryPreviousScreen;
      ctx.berryPreviousScreen = null;
      ctx.berryNavigating = true;
      ctx.traceFeature?.("berries.restore_screen", { previousScreen: previous });
      try {
        if (ctx.currentScreen() === "adventure") {
          if (ctx.berryOpenedPanel) {
            const head = visibleElement(".bag-box .zone-head");
            if (head?.getAttribute("aria-expanded") === "true") head.click();
          }
          if (previous) await ctx.restoreScreen(previous);
        }
      } finally {
        ctx.berryOpenedPanel = false;
        ctx.berryNavigating = false;
      }
    }

    return { scheduleBerryWake, updateBerryAutomation, openBerryScreen, waitForGameElement, restoreBerryScreen };
  };
})();
