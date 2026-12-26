// Encounter planning uses the generated public client index and the player's save.
// No game DOM is consulted here.
(() => {
  const data = globalThis.PokeCatchEncounterIndex;
  if (!data) return;
  const regions = ["kanto", "johto", "hoenn", "sinnoh", "unova", "kalos"];
  const limits = [151, 251, 386, 493, 649, 721];
  const indoor = step => step.indoor ?? (
    /^(cave|gym|pokecenter)$/.test(step.bg || "") ||
    (step.areas?.length && step.areas.every(a =>
      /cave|tunnel|tower|mansion|silph|power-plant|well|ice-path|whirl|mortar|falls|dragons-den|seafoam|mt-moon|victory-road|-b?\d+f\b|underground|dojo|rocket-hq|house|lab|department|game-corner|pokemon-center/.test(a)))
  );
  function hash(text) {
    let h = 2166136261;
    for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h ^= h >>> 16; h = Math.imul(h, 2246822507);
    h ^= h >>> 13; h = Math.imul(h, 3266489909); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function climate(step, region) {
    const w = data.WEATHER;
    const base = typeof step.climate === "string" ? w.CLIMATES[step.climate] :
      step.climate || w.CLIMATES[step.bg];
    if (!base) return null;
    const result = { ...base };
    for (const key of w.REGION_OFF?.[region] || []) delete result[key];
    for (const group of [w.REGION_WEIGHTS?.[region]?.all, w.REGION_WEIGHTS?.[region]?.[step.bg]]) {
      for (const [key, mult] of Object.entries(group || {})) if (result[key]) result[key] *= mult;
    }
    return result;
  }
  function phase(date) {
    const hour = date.getHours();
    return hour < 8 || hour >= 20 ? "night" : hour < 10 ? "morning" : "day";
  }
  function weather(chapter, region, step, date, time) {
    if (indoor(step)) return null;
    const w = data.WEATHER, slot = Math.floor(date.getTime() / w.SLOT_MS);
    if (chapter.weather) return Array.isArray(chapter.weather) ? chapter.weather[slot % chapter.weather.length] : chapter.weather;
    const weights = {};
    for (const route of chapter.steps) {
      if (route.kind !== "route" || indoor(route)) continue;
      for (const [key, value] of Object.entries(climate(route, region) || {})) weights[key] = (weights[key] || 0) + value;
    }
    const seed = "ch" + chapter.index;
    let run = 0;
    while (run < 64 && hash(seed + "|" + (slot - run)) < w.CHANCE) run++;
    if (run % 2 === 0) return null;
    const choices = Object.entries(weights).filter(([key, val]) => val > 0 && !(time === "night" && w.TYPES[key]?.daylight));
    if (!choices.length) return null;
    let roll = hash(slot + "|" + seed) * choices.reduce((sum, [, val]) => sum + val, 0);
    let selected = choices[0][0];
    for (const [key, val] of choices) { selected = key; if ((roll -= val) <= 0) break; }
    const local = climate(step, region);
    if (!local) return null;
    if (local[selected] && !(time === "night" && w.TYPES[selected]?.daylight)) return selected;
    return (w.TRANSLATE?.[selected] || []).find(key => local[key] && !(time === "night" && w.TYPES[key]?.daylight)) || null;
  }
  function pool(step, chapter, region, time, sky, season) {
    const key = step.habitat || (step.areas?.length ? step.name + "|" + step.areas.join("+") : null);
    const habitat = data.habitats[key];
    const weights = {};
    if (habitat) {
      const base = habitat.base || {};
      Object.assign(weights, base);
      const active = indoor(step) ? new Set() : new Set([time, sky, season, ...(time === "morning" ? ["day"] : [])]);
      for (const [condition, entries] of Object.entries(habitat)) {
        if (["base", "lv", "allow"].includes(condition) || condition.startsWith("quest:") ||
            !active.has(condition) || !entries || typeof entries !== "object") continue;
        for (const [id, value] of Object.entries(entries)) {
          if (typeof value !== "number") continue;
          weights[id] = base[id] > 0 ? weights[id] * value / base[id] : value;
        }
      }
      // A zero in a time override applies only while that condition is active.
      // Species without an active override retain their base weight.
    } else {
      for (const area of step.areas || []) {
        for (const row of data.encounters[area] || []) {
          const [id, , , weight, method, timed] = row;
          if (!/walk|surf|rod/.test(method) || row[2] >= 100) continue;
          const index = time === "morning" ? 0 : time === "day" ? 1 : 2;
          let w = timed ? (indoor(step) ? Math.max(...timed) : timed[index]) :
            weight * (indoor(step) ? 1 : data.TIME_WEIGHTS[id]?.[index] ?? 1);
          if (!method.includes("walk")) w *= method.includes("surf") ? 0.5 : 0.15;
          weights[id] = (weights[id] || 0) + w;
        }
      }
      const total = Object.values(weights).reduce((sum, w) => sum + w, 0);
      for (const area of step.areas || []) for (const entry of data.rare[area] || []) {
        const id = typeof entry === "number" ? entry : entry.id;
        const share = typeof entry === "number" ? 0.03 : entry.share ?? 0.03;
        if (total && id) weights[id] = (weights[id] || 0) + total * share;
      }
    }
    return weights;
  }
  // A saved run contains the actual generated nodes, including trainers,
  // items and healing. Use the full saved list for a per-step estimate.
  let runSave, runKey, runResult;
  function currentRun(targetId, save, now = Date.now()) {
    const unavailable = reason => ({ complete: false, reason });
    if (!targetId) return unavailable("请先选择目标宝可梦。");
    if (!save) return unavailable("尚未读取到游戏存档。");
    const chapter = data.chapters[save?.chapter];
    if (!chapter) return unavailable("当前关卡不在本地遭遇索引中。");
    if (!Array.isArray(save.nodes) || !save.nodes.length) return unavailable("存档中暂无本轮步骤列表。");
    const key = `${targetId}|${Math.floor(now / 60000)}`;
    if (runSave === save && runKey === key) return runResult;
    const region = chapter.reg || "kanto";
    const date = new Date(now);
    const time = chapter.day && save.unlocked <= save.chapter ? "day" : phase(date);
    const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5);
    const season = ["spring", "summer", "autumn", "winter"][Math.floor(day / 3) % 4];
    const buff = save.buffs?.dex;
    const mult = Number(buff?.until) > now && buff.key === "enigma-berry" ? 3 : 1;
    const byName = new Map();
    for (const step of chapter.steps) {
      if (step.kind !== "route" || !(step.wild > 0)) continue;
      const weights = pool(step, chapter, region, time, weather(chapter, region, step, date, time), season);
      const total = Object.values(weights).reduce((sum, w) => sum + Math.max(0, w), 0);
      const unseen = Object.entries(weights).reduce((sum, [id, w]) =>
        sum + (save.dex?.[id]?.regs?.[region] ? 0 : Math.max(0, w)), 0);
      const target = Math.max(0, weights[targetId] || 0) * (save.dex?.[targetId]?.regs?.[region] ? 1 : mult);
      const denominator = total + unseen * (mult - 1);
      byName.set(step.name, { name: step.label || step.name, share: denominator ? target / denominator : 0, target, total: denominator });
    }
    const counts = {};
    const contributions = new Map();
    const missing = new Set();
    let sum = 0, wild = 0, known = 0;
    for (const node of save.nodes) {
      counts[node.type] = (counts[node.type] || 0) + 1;
      if (node.type !== "wild") continue;
      wild++;
      const route = byName.get(node.name);
      if (!route) {
        missing.add(node.name || "未知地点");
        continue;
      }
      known++;
      sum += route.share;
      const entry = contributions.get(node.name) || { name: route.name, count: 0, share: route.share };
      entry.count++;
      contributions.set(node.name, entry);
    }
    const node = save.nodes[save.node];
    const route = node?.type === "wild" ? byName.get(node.name) : null;
    runSave = save;
    runKey = key;
    return runResult = {
      route: route || null, location: node?.name || null, type: node?.type || null,
      wild, total: save.nodes.length, counts, complete: known === wild,
      reason: !wild ? "本轮没有普通野生步骤。" : missing.size
        ? `本地索引无法匹配以下野生地点：${[...missing].join("，")}。` : null,
      perWild: known === wild && wild ? sum / wild : null,
      perStep: known === wild ? sum / save.nodes.length : null,
      contributions: [...contributions.values()]
    };
  }
  let cacheKey = "", cached = null;
  function plan(targetId, save, now = Date.now()) {
    if (!targetId || !save || !Number.isInteger(save.unlocked)) return { reason: "无法读取关卡解锁进度。", best: null };
    const date = new Date(now);
    const key = [targetId, save.unlocked, save.chapter, Math.floor(now / 60000), save.buffs?.rare?.key, save.buffs?.dex?.key,
      save.buffs?.dex?.until, Number(save.items?.["enigma-berry"]) > 0,
      Object.keys(save.dex || {}).length].join("|");
    if (key === cacheKey) return cached;
    const time = data.chapters[save.chapter]?.day && save.unlocked <= save.chapter ? "day" : phase(date);
    const dayNumber = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5);
    const season = ["spring", "summer", "autumn", "winter"][Math.floor(dayNumber / 3) % 4];
    const candidates = [];
    let conditional = false;
    for (const chapter of data.chapters) {
      const region = chapter.reg || "kanto", limit = limits[regions.indexOf(region)] || 151;
      if (+targetId > limit || chapter.league) continue;
      let sum = 0, boostedSum = 0, battles = 0;
      const details = [];
      const caughtHere = id => Boolean(save.dex?.[id]?.regs?.[region]);
      const activeDex = save.buffs?.dex;
      const dexMult = Number(activeDex?.until) > now && activeDex?.key === "enigma-berry" ? 3 : 1;
      const canBoost = dexMult === 1 && !(Number(activeDex?.until) > now) &&
        Number(save.items?.["enigma-berry"]) > 0 && !caughtHere(targetId);
      for (const step of chapter.steps) {
        if (step.kind !== "route" || !(step.wild > 0)) continue;
        const sky = weather(chapter, region, step, date, time);
        const weights = pool(step, chapter, region, time, sky, season);
        const total = Object.values(weights).reduce((a, b) => a + Math.max(0, b), 0);
        const unseen = Object.entries(weights).reduce((n, [id, w]) => n + (caughtHere(id) ? 0 : Math.max(0, w)), 0);
        const raw = Math.max(0, weights[targetId] || 0);
        const targetUnseen = !caughtHere(targetId);
        const share = total ? raw * (targetUnseen ? dexMult : 1) / (total + unseen * (dexMult - 1)) : 0;
        const boosted = canBoost && total ? raw * (targetUnseen ? 3 : 1) / (total + unseen * 2) : share;
        if (raw > 0 && total > 0) details.push({
          name: step.label || step.name, battles: step.wild, raw, total, unseen, targetUnseen
        });
        sum += share * step.wild;
        boostedSum += boosted * step.wild;
        battles += step.wild;
        if (!share) {
          const h = data.habitats[step.habitat || step.name + "|" + (step.areas || []).join("+")];
          if (h && Object.values(h).some(v => v && typeof v === "object" && v[targetId] > 0)) conditional = true;
        }
      }
      if (sum > 0 && battles) {
        const useDex = boostedSum > sum + 1e-9;
        candidates.push({ chapter: chapter.index, name: chapter.label || chapter.name,
          chance: (useDex ? boostedSum : sum) / battles,
          berry: useDex ? "enigma-berry" : null, unlocked: chapter.index <= save.unlocked,
          details: { steps: details, battles, dexMultiplier: useDex ? 3 : dexMult, plannedDex: useDex } });
      }
    }
    candidates.sort((a, b) => b.chance - a.chance || a.chapter - b.chapter);
    const best = candidates.find(c => c.unlocked) || null;
    const locked = candidates.find(c => !c.unlocked);
    const reason = best ? (locked && locked.chance > best.chance ? "更高概率的关卡尚未解锁，使用当前最佳可用关卡。" : null)
      : conditional ? "目标目前受时间或天气限制，或所在关卡尚未解锁。" : locked ? "目标所在关卡尚未解锁。" : "当前没有可用的普通野生遭遇地点，可能需要特殊获取方式。";
    cacheKey = key;
    return cached = { best, locked, reason };
  }
  function planRoaming(targetId, save, now = Date.now()) {
    const id = Number(targetId), caught = save?.roam?.caught || [];
    const placement = save?.roam?.at?.[String(targetId)] || save?.roam?.at?.[id];
    if (!Number.isInteger(id) || !placement || caught.some(value => Number(value) === id)) return null;
    const chapter = Number(placement.ch), until = Number(placement.until);
    if (!Number.isInteger(chapter) || !data.chapters[chapter] || !Number.isFinite(until) || until <= now) return null;
    return { id, chapter, until, remaining: until - now, record: placement };
  }
  const rotomSpecialForms = {
    "47901": { name: "洛托姆（加热形态）", area: "dppt:sinnoh-route-227-area", weather: "ash" },
    "47902": { name: "洛托姆（清洗形态）", area: "dppt:sinnoh-route-213-area", weather: "rain" },
    "47903": { name: "洛托姆（结冰形态）", area: "dppt:sinnoh-route-217-area", time: "night" },
    "47904": { name: "洛托姆（旋转形态）", area: "dppt:valley-windworks-area", weather: "storm" },
    "47905": { name: "洛托姆（切割形态）", area: "dppt:trophy-garden-area" },
  };
  function planSpecial(targetId, save, now = Date.now()) {
    const id = String(targetId || "");
    const form = rotomSpecialForms[id];
    if (!form) return { best: null, reason: "请选择一种洛托姆电器形态。" };
    if (!save) return { best: null, reason: "尚未读取到游戏存档。" };
    const registered = value => Boolean(save.dex?.[String(value)]?.regs && Object.keys(save.dex[String(value)].regs).length);
    if (!(Array.isArray(save.mons) && save.mons.some(mon => String(mon?.id) === "479")) && !registered(479)) {
      return { best: null, reason: "需要先捕获基础形态洛托姆，才能触发电器形态遭遇。" };
    }
    if ((Array.isArray(save.mons) && save.mons.some(mon => String(mon?.id) === id)) || registered(id)) {
      return { best: null, reason: `${form.name}已在存档中，自动捕捉无需启动。` };
    }
    const chapter = data.chapters.find(item => item.steps?.some(step => step.kind === "route" && step.wild > 0 && step.areas?.includes(form.area)));
    if (!chapter) return { best: null, reason: `本地遭遇索引中没有${form.name}的地点。` };
    if (!Number.isInteger(save.unlocked) || chapter.index > save.unlocked) {
      return { best: null, reason: `${form.name}的遭遇章节尚未解锁。` };
    }
    const step = chapter.steps.find(item => item.kind === "route" && item.wild > 0 && item.areas?.includes(form.area));
    const date = new Date(now);
    const time = chapter.day && save.unlocked <= chapter.index ? "day" : phase(date);
    if (form.time && time !== form.time) {
      return { best: null, reason: `${form.name}只会在夜晚出现。` };
    }
    if (form.weather && weather(chapter, chapter.reg || "sinnoh", step, date, time) !== form.weather) {
      const labels = { storm: "雷暴", rain: "下雨", blizzard: "暴风雪", ash: "火山灰" };
      return { best: null, reason: `${form.name}需要${labels[form.weather]}天气；条件满足后再启动。` };
    }
    return {
      best: { chapter: chapter.index, name: step.label || step.name, chance: null, unlocked: true,
        special: id, targetName: form.name, area: form.area },
      reason: null,
    };
  }
  function specialRunStatus(targetId, save) {
    const form = rotomSpecialForms[String(targetId || "")];
    if (!form) return { status: "unsupported" };
    if (!Array.isArray(save?.nodes) || !save.nodes.length) return { status: "unknown", reason: "存档中暂无本轮步骤列表。" };
    const chapter = data.chapters.find(item => item.steps?.some(step => step.kind === "route" && step.wild > 0 && step.areas?.includes(form.area)));
    if (!chapter || Number(save.chapter) !== chapter.index) {
      return { status: "unknown", reason: "当前生成步骤不属于目标所在章节，无法确认本轮结果。" };
    }
    // The generated save node carries the static encounter's species/form id.
    // This is the authoritative event marker; no tooltip text or DOM parsing is needed.
    const staticEncounterIndex = save.nodes.findIndex(node => node?.type === "static" && Number(node.id) === Number(targetId));
    return staticEncounterIndex >= 0
      ? { status: "present", nodeIndex: staticEncounterIndex }
      : { status: "absent" };
  }
  globalThis.PokeCatchPlanner = { plan, planRoaming, planSpecial, specialRunStatus, currentRun };
})();
