/**
 * RuleRift AI Director (Flagship Protocol).
 * Pure deterministic logic:
 *   1) Rolling telemetry window (120 buckets x 10 frames = 20s)
 *   2) Interpretable 4-archetype player-behavior classifier
 *   3) Weighted rule choice (zero repeat) + adaptive counter-rule synthesis
 *   4) Player "Rule Hack / 反制协议" risk-reward counter-protocol (Hijack & Invert)
 * No DOM, no Math.random (injectable RNG only).
 */
(function (root) {
  const RULES = {
    gravity: "重力倒转",
    ricochet: "弹射壁",
    overclock: "超频区",
    clones: "镜像分身",
    emp: "电磁迷雾",
    bounty: "赏金潮"
  };

  const ARCHETYPES = {
    kiter: {
      id: "kiter",
      name: "游击风筝手",
      short: "游击风筝",
      counterRule: "bounty",
      hint: "高机动远距拉扯 → 倾向以赏金潮逼迫进场"
    },
    fortress: {
      id: "fortress",
      name: "墙角堡垒",
      short: "墙角堡垒",
      counterRule: "gravity",
      hint: "角隅停驻偏高 → 倾向以重力倒转强行清场"
    },
    rusher: {
      id: "rusher",
      name: "激进突击",
      short: "激进突击",
      counterRule: "clones",
      hint: "贴脸高压突进 → 倾向以镜像分身打乱集火"
    },
    marksman: {
      id: "marksman",
      name: "精准点射",
      short: "精准点射",
      counterRule: "ricochet",
      hint: "高命中率点杀 → 倾向以弹射壁重构弹道"
    }
  };

  const ARCHETYPE_ORDER = ["kiter", "fortress", "rusher", "marksman"];

  const HACK_EFFECTS = {
    gravity: {
      name: "零重悬浮反制",
      desc: "玩家免疫重力牵引且移速+30%，敌群受重压减速",
      hijackDesc: "完美劫持重力协议：敌群悬浮减速，玩家极速机动"
    },
    ricochet: {
      name: "超导折射反制",
      desc: "玩家子弹双次折射且每次弹射伤害×1.6",
      hijackDesc: "完美劫持弹射壁：全弹幕获得高能双折射爆发"
    },
    overclock: {
      name: "全域超频反制",
      desc: "超频力场扩大并锁定跟随玩家，射速爆发",
      hijackDesc: "完美劫持超频区：随身满功率超频力场展开"
    },
    clones: {
      name: "代码覆写反制",
      desc: "瞬间净化全部镜像分身并引发电磁连锁爆破",
      hijackDesc: "完美劫持镜像协议：分身反噬清场并充能协同体"
    },
    emp: {
      name: "声呐透视反制",
      desc: "驱散迷雾并标记全图弱点，玩家暴击伤害+35%",
      hijackDesc: "完美劫持电磁迷雾：全图弱点透视+暴击增幅"
    },
    bounty: {
      name: "赏金劫持反制",
      desc: "赏金目标减速且易伤+50%，击杀立即回复护盾",
      hijackDesc: "完美劫持赏金潮：全赏金怪易伤并掉落高额护盾"
    }
  };

  const CYCLE = 1200; // 20s at 60fps
  const TELEGRAPH = 90; // 1.5s warning before the rule lands

  function safeNum(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp01(v) {
    if (!Number.isFinite(v)) return 0;
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function AIDirector(rng) {
    this.rng = typeof rng === "function" ? rng : Math.random;
    this.reset();
  }

  AIDirector.RULES = RULES;
  AIDirector.ARCHETYPES = ARCHETYPES;
  AIDirector.ARCHETYPE_ORDER = ARCHETYPE_ORDER;
  AIDirector.HACK_EFFECTS = HACK_EFFECTS;
  AIDirector.CYCLE = CYCLE;
  AIDirector.TELEGRAPH = TELEGRAPH;

  function newBucket() {
    return { n: 0, speed: 0, camp: 0, shots: 0, hits: 0, kite: 0, damage: 0, dashes: 0 };
  }

  function emptyTel() {
    return { speed: 0, camp: 0, accuracy: 0.4, kite: 280, damage: 0, samples: 0, shots: 0, hits: 0, dashes: 0 };
  }

  function defaultArchetype() {
    return {
      id: "kiter",
      name: ARCHETYPES.kiter.name,
      short: ARCHETYPES.kiter.short,
      counterRule: ARCHETYPES.kiter.counterRule,
      hint: ARCHETYPES.kiter.hint,
      scores: { kiter: 0.25, fortress: 0.25, rusher: 0.25, marksman: 0.25 },
      dominantScore: 0.25,
      confidence: 0.25
    };
  }

  AIDirector.prototype.reset = function () {
    this.frame = 0;
    this.current = null;
    this.pending = null;
    this.buckets = [];
    this.bucket = newBucket();
    this.bucketFrames = 0;
    this.log = [];
    this.logVersion = 0;
    this.gravitySign = 1;
    this.lastTelemetry = emptyTel();
    this.archetype = defaultArchetype();
    this.counterMod = null;
    this.hackActive = null; // { mode: "hijack"|"invert", ruleId, effectName, desc }
    this.hackFrames = 0;
    this.hackMaxFrames = 0;
    this.hackCount = 0;
    this.threatLevel = 0;
    this.llmNote = null;
  };

  AIDirector.prototype.note = function (sample) {
    const s = sample || {};
    const b = this.bucket;
    b.n += 1;
    b.speed += Math.max(0, safeNum(s.speed, 0));
    b.camp += s.camp ? 1 : 0;
    b.shots += s.shot ? Math.max(1, safeNum(s.shot, 1)) : 0;
    b.hits += s.hit ? Math.max(1, safeNum(s.hit, 1)) : 0;
    b.kite += Math.max(0, safeNum(s.kite, 0));
    b.damage += Math.max(0, safeNum(s.damage, 0));
    b.dashes += s.dash ? 1 : 0;
    this.bucketFrames += 1;
    if (this.bucketFrames >= 10) {
      this.buckets.push(b);
      if (this.buckets.length > 120) this.buckets.shift();
      this.bucket = newBucket();
      this.bucketFrames = 0;
    }
  };

  AIDirector.prototype.aggregate = function () {
    const all = this.buckets.concat(this.bucket);
    let n = 0;
    let speed = 0;
    let camp = 0;
    let shots = 0;
    let hits = 0;
    let kite = 0;
    let damage = 0;
    let dashes = 0;
    for (let i = 0; i < all.length; i += 1) {
      const b = all[i];
      n += b.n;
      speed += b.speed;
      camp += b.camp;
      shots += b.shots;
      hits += b.hits;
      kite += b.kite;
      damage += b.damage;
      dashes += b.dashes || 0;
    }
    if (!n) return emptyTel();
    return {
      speed: speed / n,
      camp: camp / n,
      accuracy: shots > 0 ? clamp01(hits / shots) : 0.4,
      kite: kite / n,
      damage: damage,
      samples: n,
      shots: shots,
      hits: hits,
      dashes: dashes
    };
  };

  /**
   * Interpretable multi-archetype behavioral classifier.
   * Produces normalized affinity scores across 4 tactical archetypes.
   */
  AIDirector.prototype.classify = function (tel) {
    const t = tel || this.aggregate();
    if (!t || !t.samples) return defaultArchetype();
    const speedNorm = clamp01(safeNum(t.speed, 0) / 230);
    const campNorm = clamp01(safeNum(t.camp, 0));
    const accNorm = clamp01(safeNum(t.accuracy, 0.4));
    const kiteDist = safeNum(t.kite, 260);
    const kiteNorm = clamp01((kiteDist - 110) / 240);
    const closeNorm = clamp01((230 - kiteDist) / 160);
    const dmgNorm = clamp01(safeNum(t.damage, 0) / 45);
    const shotActivity = clamp01(safeNum(t.shots, 0) / Math.max(8, t.samples * 0.08));

    const raw = {
      kiter: 0.12 + speedNorm * 0.48 + kiteNorm * 0.56 + (1 - campNorm) * 0.20,
      fortress: 0.10 + campNorm * 1.25 + (1 - speedNorm) * 0.42,
      rusher: 0.10 + closeNorm * 0.68 + speedNorm * 0.24 + dmgNorm * 0.34,
      marksman: 0.10 + Math.pow(accNorm, 1.35) * (0.65 + 0.35 * shotActivity) + (1 - dmgNorm) * 0.22
    };

    let sum = 0;
    for (let i = 0; i < ARCHETYPE_ORDER.length; i += 1) sum += raw[ARCHETYPE_ORDER[i]];
    const scores = {};
    let bestId = "kiter";
    let bestScore = -1;
    for (let i = 0; i < ARCHETYPE_ORDER.length; i += 1) {
      const id = ARCHETYPE_ORDER[i];
      const norm = sum > 0 ? raw[id] / sum : 0.25;
      scores[id] = norm;
      if (norm > bestScore) {
        bestScore = norm;
        bestId = id;
      }
    }
    const meta = ARCHETYPES[bestId];
    return {
      id: bestId,
      name: meta.name,
      short: meta.short,
      counterRule: meta.counterRule,
      hint: meta.hint,
      scores: scores,
      dominantScore: bestScore,
      confidence: clamp01(bestScore * 1.6)
    };
  };

  /**
   * Adaptive Counter-Rule Synthesis: adjusts concrete arena parameters
   * based on detected archetype intensity and Director threat escalation.
   */
  AIDirector.prototype.synthesizeCounter = function (tel, id, arch) {
    const a = arch || this.classify(tel);
    const threatBoost = Math.min(0.45, this.threatLevel * 0.12);
    const intensity = clamp01(a.dominantScore * 1.2 + threatBoost);
    const base = {
      ruleId: id,
      archetypeId: a.id,
      archetypeName: a.name,
      intensity: intensity,
      enemySpeedMul: 1 + threatBoost * 0.55,
      gravityMul: 1,
      bounceBonus: 1,
      bountyMul: 3,
      overclockRate: 1,
      cloneSlow: 0,
      label: "标准协议",
      detail: "按基准参数执行"
    };

    if (id === "gravity") {
      const strong = a.id === "fortress" || tel.camp >= 0.35;
      base.gravityMul = strong ? 1.28 : 1.05;
      base.label = strong ? "角隅强牵引 +" + Math.round((base.gravityMul - 1) * 100) + "%" : "轴向重力扰动";
      base.detail = strong ? "针对墙角停驻，牵引力放大" : "周期性改变垂直位移惯性";
    } else if (id === "ricochet") {
      const sharp = a.id === "marksman" || tel.accuracy >= 0.6;
      base.bounceBonus = sharp ? 1.35 : 1.15;
      base.label = sharp ? "高能折射壁 ×" + base.bounceBonus.toFixed(2) : "边缘反弹协议";
      base.detail = sharp ? "针对精准点射，鼓励反弹角度博弈" : "边缘墙体激活单次反弹";
    } else if (id === "overclock") {
      base.overclockRate = tel.damage > 25 ? 1.25 : 1.12;
      base.label = "动态超频窗 ×" + base.overclockRate.toFixed(2);
      base.detail = "在移动超频圈内获得高射速与加速";
    } else if (id === "clones") {
      const rush = a.id === "rusher" || tel.kite < 180;
      base.cloneSlow = rush ? 0.25 : 0.1;
      base.label = rush ? "近距镜像伏击" : "多目标视觉干扰";
      base.detail = rush ? "针对贴脸突击，生成幻影打乱集火" : "生成低血镜像分身混淆弹道";
    } else if (id === "emp") {
      base.label = a.id === "fortress" ? "角隅盲区封锁" : "短距电磁迷雾";
      base.detail = "视野收缩，依赖协同体声呐标记";
    } else if (id === "bounty") {
      const kiting = a.id === "kiter" || tel.kite > 240;
      base.bountyMul = kiting ? 3.5 : 3;
      base.enemySpeedMul += kiting ? 0.1 : 0;
      base.label = kiting ? "进场悬赏协议 ×3.5" : "高危悬赏潮 ×3.0";
      base.detail = kiting ? "针对远程风筝，击杀赏金怪高额回血" : "击杀金框悬赏目标触发高分与回复";
    }
    return base;
  };

  AIDirector.prototype.pick = function (tel) {
    const items = [
      ["gravity", 1 + tel.camp * 4 + (tel.speed < 90 ? 1.1 : 0)],
      ["ricochet", 1 + tel.accuracy * 3.2],
      ["overclock", 1 + (1 - tel.accuracy) * 2.6 + (tel.damage > 28 ? 1.3 : 0)],
      ["clones", 1.1 + tel.accuracy * 2.4 + (tel.kite < 170 ? 0.9 : 0)],
      ["emp", 1 + tel.camp * 2.2 + (tel.speed < 100 ? 1.1 : 0)],
      ["bounty", 1 + (tel.damage > 22 ? 1.6 : 0) + (tel.kite > 250 ? 1.15 : 0)]
    ].filter(function (item) { return item[0] !== this.current; }, this);
    let sum = 0;
    for (let i = 0; i < items.length; i += 1) sum += items[i][1];
    let r = this.rng() * sum;
    for (let i = 0; i < items.length; i += 1) {
      r -= items[i][1];
      if (r <= 0) return items[i][0];
    }
    return items[items.length - 1][0];
  };

  AIDirector.prototype.explain = function (tel, id, arch) {
    const camp = Math.round(tel.camp * 100);
    const acc = Math.round(tel.accuracy * 100);
    const a = arch || this.classify(tel);
    const why = {
      gravity: camp >= 40 ? "贴角过久，用牵引力把人从掩体里拖出来" : "走位偏慢，倒转牵引打乱站桩节奏",
      ricochet: "命中稳定，弹射壁会把精准点射变成要计算的反弹",
      overclock: tel.damage > 28 ? "承伤偏高，开一块超频区让你换输出窗口" : "命中偏低，超频区提高射速给你修正的机会",
      clones: "你在点名清理，镜像分身迫使你确认真目标",
      emp: "要么缩在角落，要么贴得太死，迷雾会吃掉远距离信息",
      bounty: tel.damage > 22 ? "这轮你在挨打，赏金潮把风险换成高回报目标" : "拉扯距离很长，赏金标记逼你主动进场"
    };
    return "观测：均速 " + Math.round(tel.speed) + "，贴角 " + camp + "%，命中 " + acc +
      "%，拉扯 " + Math.round(tel.kite) + "px，承伤 " + Math.round(tel.damage) +
      "。画像：" + a.name + "(" + Math.round(a.dominantScore * 100) + "%)。判定：" + why[id] +
      "。协议改写 → " + RULES[id] + "。";
  };

  AIDirector.prototype.pushLog = function (frame, text, id) {
    this.log.unshift({ frame: frame, text: text, rule: id || null });
    if (this.log.length > 6) this.log.pop();
    this.logVersion += 1;
  };

  /**
   * Player Rule Hack / 反制协议 risk-reward counter-mechanic.
   * - During Telegraph (1.5s window): HIJACK (0 HP cost, +350 score, 10s player-buffed inversion!)
   * - During Active Rule: INVERT (12 HP/shield feedback cost, Threat +1, 8s inverted rule advantage!)
   */
  AIDirector.prototype.hackRule = function (opts) {
    const isTelegraph = Boolean(this.pending);
    const targetRule = isTelegraph ? this.pending : this.current;
    if (!targetRule || !HACK_EFFECTS[targetRule]) {
      return { ok: false, reason: "等待导演写入规则后再发动反制协议" };
    }
    const effect = HACK_EFFECTS[targetRule];
    this.hackCount += 1;
    this.threatLevel = Math.min(4, this.threatLevel + 1);
    const mode = isTelegraph ? "hijack" : "invert";
    const durationFrames = isTelegraph ? 600 : 480; // 10s hijack vs 8s invert
    this.hackActive = {
      mode: mode,
      ruleId: targetRule,
      effectName: effect.name,
      desc: isTelegraph ? effect.hijackDesc : effect.desc
    };
    this.hackFrames = durationFrames;
    this.hackMaxFrames = durationFrames;
    const hpCost = isTelegraph ? 0 : 12;
    const scoreBonus = isTelegraph ? 350 : 160;
    // Nominal invert cost is 12. The arena passes the HP actually lost after the floor at 15.
    let hpShown = hpCost;
    if (hpCost > 0 && opts && Number.isFinite(opts.hpDelta)) {
      hpShown = Math.max(0, Math.round(opts.hpDelta));
    }
    const text = (isTelegraph ? "⚡ 完美劫持 [" : "⚡ 反制协议 [") +
      RULES[targetRule] + " → " + effect.name + "]：" + this.hackActive.desc +
      (hpCost > 0 ? "（神经反噬 -" + hpShown + " · 导演警觉 Lv." + this.threatLevel + "）" : "（零反噬 · 导演警觉 Lv." + this.threatLevel + "）");
    this.pushLog(this.frame, text, targetRule);
    return {
      ok: true,
      mode: mode,
      ruleId: targetRule,
      effectName: effect.name,
      desc: this.hackActive.desc,
      hpCost: hpCost,
      scoreBonus: scoreBonus,
      threatLevel: this.threatLevel,
      text: text
    };
  };

  AIDirector.prototype.attachCommentary = function (noteText) {
    if (typeof noteText !== "string") return;
    const clean = noteText.trim().slice(0, 120);
    if (!clean) return;
    this.llmNote = clean;
    this.pushLog(this.frame, "Qwen 导演评注：" + clean, this.current || this.pending);
  };

  AIDirector.prototype.tick = function (sample) {
    this.frame += 1;
    this.note(sample || {});
    const events = [];
    const frame = this.frame;

    if (this.hackFrames > 0) {
      this.hackFrames -= 1;
      if (this.hackFrames === 0 && this.hackActive) {
        const ended = this.hackActive;
        this.hackActive = null;
        events.push({ type: "hack_end", ruleId: ended.ruleId, effectName: ended.effectName });
      }
    }

    // Refresh live telemetry + behavioral archetype every 10 frames for real-time HUD radar
    if (frame % 10 === 0) {
      this.lastTelemetry = this.aggregate();
      this.archetype = this.classify(this.lastTelemetry);
    }

    if (frame > TELEGRAPH && frame % CYCLE === CYCLE - TELEGRAPH) {
      const tel = this.aggregate();
      this.lastTelemetry = tel;
      this.archetype = this.classify(tel);
      const id = this.pick(tel);
      this.pending = id;
      const counterMod = this.synthesizeCounter(tel, id, this.archetype);
      const text = this.explain(tel, id, this.archetype);
      this.pushLog(frame, text, id);
      events.push({
        type: "telegraph",
        id: id,
        name: RULES[id],
        text: text,
        telemetry: tel,
        archetype: this.archetype,
        counterMod: counterMod
      });
    }
    if (frame > 0 && frame % CYCLE === 0 && this.pending) {
      const tel = this.aggregate();
      this.lastTelemetry = tel;
      this.archetype = this.classify(tel);
      this.current = this.pending;
      if (this.current === "gravity") this.gravitySign *= -1;
      const id = this.current;
      this.pending = null;
      this.counterMod = this.synthesizeCounter(tel, id, this.archetype);
      // Keep active hijack if player just hijacked this exact incoming rule; otherwise clear old hack
      if (this.hackActive && !(this.hackActive.mode === "hijack" && this.hackActive.ruleId === id)) {
        this.hackActive = null;
        this.hackFrames = 0;
      }
      const text = RULES[id] + " 已写入竞技场。" + " [" + this.counterMod.label + "]";
      this.pushLog(frame, text, id);
      events.push({
        type: "apply",
        id: id,
        name: RULES[id],
        text: text,
        gravitySign: this.gravitySign,
        archetype: this.archetype,
        counterMod: this.counterMod,
        hijacked: Boolean(this.hackActive && this.hackActive.mode === "hijack" && this.hackActive.ruleId === id)
      });
    }
    return events;
  };

  /** Immediate apply, used by the 1.5s telegraph follow-through and by tests. */
  AIDirector.prototype.force = function (id) {
    if (!RULES[id]) return null;
    const tel = this.aggregate();
    this.lastTelemetry = tel;
    this.archetype = this.classify(tel);
    this.pending = null;
    this.current = id;
    if (id === "gravity") this.gravitySign *= -1;
    this.counterMod = this.synthesizeCounter(tel, id, this.archetype);
    const text = "手动覆写：" + this.explain(tel, id, this.archetype);
    this.pushLog(this.frame, text, id);
    return {
      type: "apply",
      id: id,
      name: RULES[id],
      text: text,
      gravitySign: this.gravitySign,
      telemetry: tel,
      archetype: this.archetype,
      counterMod: this.counterMod
    };
  };

  AIDirector.prototype.publicState = function () {
    const mod = this.frame % CYCLE;
    const framesLeft = CYCLE - mod;
    return {
      frame: this.frame,
      rule: this.current,
      ruleName: this.current ? RULES[this.current] : "稳定协议",
      pending: this.pending,
      pendingName: this.pending ? RULES[this.pending] : null,
      gravitySign: this.gravitySign,
      telemetry: this.lastTelemetry,
      archetype: this.archetype,
      counterMod: this.counterMod,
      hack: {
        active: Boolean(this.hackActive && this.hackFrames > 0),
        mode: this.hackActive ? this.hackActive.mode : null,
        ruleId: this.hackActive ? this.hackActive.ruleId : null,
        effectName: this.hackActive ? this.hackActive.effectName : null,
        desc: this.hackActive ? this.hackActive.desc : null,
        remainingSec: this.hackFrames / 60,
        ratio: this.hackMaxFrames > 0 ? this.hackFrames / this.hackMaxFrames : 0,
        count: this.hackCount
      },
      threatLevel: this.threatLevel,
      cycleProgress: mod / CYCLE,
      secondsLeft: framesLeft / 60,
      llmNote: this.llmNote,
      logVersion: this.logVersion,
      log: this.log.slice()
    };
  };

  root.AIDirector = AIDirector;
})(typeof window !== "undefined" ? window : globalThis);
