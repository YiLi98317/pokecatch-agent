// berries feature. Shared game state and helpers are provided by content.js.
(() => {
  const features = globalThis.PokeCatchFeatures ||= {};
  features.berries = (ctx) => {
    function scheduleBerryWake(at) {
      if (ctx.berryWakeTimer !== null) clearTimeout(ctx.berryWakeTimer);
      ctx.berryWakeTimer = null;
      if (!ctx.berrySettings.enabled || !Number.isFinite(at)) return;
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
        return {
          ...berry, enabled: Boolean(berry.required || ctx.berrySettings.optional.includes(berry.key)),
          quantity: saved?.items ? Number(saved.items[berry.key]) || 0 : null,
          fallbackQuantity: berry.fallback && saved?.items ? Number(saved.items[berry.fallback]) || 0 : 0,
          activeKey: until > now ? active?.key : null,
          until: until > now ? until : 0,
          matching: until > now && matching,
        };
      });
      ctx.state.berryAutomation = {
        enabled: ctx.berrySettings.enabled, optional: [...ctx.berrySettings.optional], rows,
        status: !ctx.berrySettings.enabled ? "已关闭。" : !saved?.items || !saved?.buffs ? "等待读取游戏存档。" : "自动维持已启用的加成，耗尽后暂停。",
      };
      if (!ctx.berrySettings.enabled) {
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
          ctx.berryPending = null;
        } else {
          const confirmationDeadline = ctx.berryLastAttempt + 30000;
          ctx.state.berryAutomation.status = now >= confirmationDeadline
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
      if (!button || !ctx.isVisible(button) || button.disabled) {
        if (ctx.berryNavigationFailed) {
          ctx.state.berryAutomation.status = "无法打开消耗品，请检查游戏页面并重新开启自动吃树果。";
          return;
        }
        ctx.state.berryAutomation.status = "正在寻找冒险页面的消耗品。";
        if (!ctx.berryPreviousScreen && ctx.currentScreen() !== "adventure") {
          void openBerryScreen();
        } else {
          const head = document.querySelector(".bag-box .zone-head");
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
      ctx.state.berryAutomation.status = "正在使用树果，等待游戏存档确认。";
      scheduleBerryWake(Math.min(ctx.berryLastAttempt + 30000, ...expirations));
      button.click();
    }

    async function openBerryScreen() {
      const previous = ctx.currentScreen();
      const button = document.querySelector('button[data-screen="adventure"]');
      if (!previous || !button || !ctx.isVisible(button) || ctx.berryNavigating) return;
      ctx.berryNavigating = true;
      ctx.berryPreviousScreen = previous;
      try {
        button.click();
        if (!await waitForGameElement(".bag-box", 3000)) ctx.berryNavigationFailed = true;
      } finally {
        ctx.berryNavigating = false;
        if (ctx.berryNavigationFailed) await restoreBerryScreen();
        updateBerryAutomation();
        ctx.publish();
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
      if (ctx.berryNavigating || (!ctx.berryPreviousScreen && !ctx.berryOpenedPanel)) return;
      const previous = ctx.berryPreviousScreen;
      ctx.berryPreviousScreen = null;
      ctx.berryNavigating = true;
      try {
        if (ctx.currentScreen() === "adventure") {
          if (ctx.berryOpenedPanel) {
            const head = document.querySelector(".bag-box .zone-head");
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
