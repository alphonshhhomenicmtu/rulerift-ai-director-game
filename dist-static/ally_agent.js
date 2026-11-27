/**
 * RuleRift Ally Agent (Flagship Agent Engineering Architecture).
 * Explicit Goal -> Belief -> Utility Breakdown -> Action reasoning loop.
 * Features genuine player-agent combo synergies:
 *   - EMP Mark / Boss Shield Breaker -> Player hits deal 2.5x Shatter Burst!
 *   - Guard Interception Field -> Deflects enemy projectiles & charges Sync
 *   - Beacon Hack -> Heals Player & fuels Player Rule Hack charge
 *   - Sync Overdrive Nova -> AoE EMP stun & Boss shield shatter
 * Pure deterministic logic (no DOM, no Math.random).
 */
(function (root) {
  const MODES = {
    1: "guard",
    2: "flank",
    3: "hack",
    4: "sync"
  };
  const MODE_NAME = {
    guard: "护卫",
    flank: "侧翼游走",
    hack: "骇入信标",
    sync: "协同超载"
  };
  const MODE_SHORT = {
    guard: "护卫",
    flank: "侧翼",
    hack: "骇入",
    sync: "超载"
  };
  const MODE_KEYS = ["guard", "flank", "hack", "sync"];

  function safeNum(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function dist(a, b) {
    const dx = safeNum(a.x, 0) - safeNum(b.x, 0);
    const dy = safeNum(a.y, 0) - safeNum(b.y, 0);
    return Math.hypot(dx, dy);
  }

  function clamp(v, a, b) {
    if (!Number.isFinite(v)) return a;
    return Math.max(a, Math.min(b, v));
  }

  function AllyAgent() {
    this.reset(180, 360);
  }

  AllyAgent.MODES = MODES;
  AllyAgent.MODE_NAME = MODE_NAME;
  AllyAgent.SHATTER_MULTIPLIER = 2.5;

  AllyAgent.prototype.reset = function (x, y) {
    this.x = safeNum(x, 180);
    this.y = safeNum(y, 360);
    this.vx = 0;
    this.vy = 0;
    this.hp = 90;
    this.maxHp = 90;
    this.mode = "guard";
    this.lock = null;
    this.state = "approach";
    this.confidence = 0.5;
    this.reason = "等待战场数据。默认贴着你。";
    this.sync = 0;
    this.targetId = null;
    this.channel = 0;
    this.fireCd = 0;
    this.empCd = 1.1; // Quick first EMP mark to showcase player-agent synergy early
    this.guardBlockCd = 0;
    this.markedTargetId = null;
    this.comboCount = 0;
    this.respawn = 0;
    this.hurtCd = 0;
    this.evalCd = 0;
    this.scores = { guard: 0.5, flank: 0.2, hack: 0.2, sync: 0.15 };
    this.alive = true;
    this.llmCallout = null;
    this.reasoning = {
      goal: "护卫主控 · 扫描近距威胁",
      belief: {
        playerHpPct: 100,
        allyHpPct: 100,
        threats: 0,
        shooters: 0,
        unhacked: 3,
        bossAlive: false,
        bossShielded: false,
        syncPct: 0,
        kiteDist: 360
      },
      beliefText: "威胁 0 · 射手 0 · 未骇信标 3 · 协同 0%",
      utilities: [
        { mode: "guard", name: "护卫", score: 0.5, pct: 48, active: true, why: "初始护航阵位" },
        { mode: "flank", name: "侧翼", score: 0.2, pct: 19, active: false, why: "待探测远程目标" },
        { mode: "hack", name: "骇入", score: 0.2, pct: 19, active: false, why: "待接入裂隙信标" },
        { mode: "sync", name: "超载", score: 0.15, pct: 14, active: false, why: "充能蓄积中" }
      ],
      action: "伴飞警戒 · 准备EMP破盾标记",
      comboStatus: "EMP就绪"
    };
  };

  AllyAgent.prototype.command = function (n) {
    if (n === 0) {
      this.unlock();
      return;
    }
    const mode = MODES[n];
    if (!mode) return;
    this.lock = mode;
    this.mode = mode;
    if (mode === "sync" && this.sync >= 100 && this.alive) {
      this.state = "ult";
      this.reason = "指令：协同超载。充能已满，释放冲击。置信 0.96。";
      this.confidence = 0.96;
      this.reasoning.goal = "协同超载 · 立即释放破盾冲击";
      this.reasoning.action = "引爆超载脉冲 · 震荡敌群";
    } else if (mode === "sync") {
      this.reason = "指令：协同超载。充能 " + Math.round(this.sync) + "%，先打满再爆。";
      this.confidence = 0.7;
      this.reasoning.goal = "协同超载 · 快速蓄能至100%";
      this.reasoning.action = "贴近交火充能 (" + Math.round(this.sync) + "%)";
    } else {
      this.reason = "指令锁定：" + MODE_NAME[mode] + "。自主评分先让位。";
      this.reasoning.goal = "指令锁定 · " + MODE_NAME[mode];
      this.reasoning.action = "切入 " + MODE_NAME[mode] + " 战术站位";
    }
    this.syncUtilityActive();
  };

  AllyAgent.prototype.unlock = function () {
    this.lock = null;
    this.evalCd = 0;
    this.reason = "解除手动锁定，切回自主效用评分模式。";
    this.reasoning.goal = "自主协同 · 实时效用最优决策";
    this.syncUtilityActive();
  };

  AllyAgent.prototype.syncUtilityActive = function () {
    if (!this.reasoning || !Array.isArray(this.reasoning.utilities)) return;
    for (let i = 0; i < this.reasoning.utilities.length; i += 1) {
      const u = this.reasoning.utilities[i];
      u.active = u.mode === this.mode;
    }
  };

  AllyAgent.prototype.noteShatterCombo = function () {
    this.comboCount += 1;
    this.sync = Math.min(100, this.sync + 6);
    this.reasoning.comboStatus = "碎盾连携 ×" + this.comboCount + " (2.5x)";
  };

  AllyAgent.prototype.attachCallout = function (text) {
    if (typeof text !== "string") return;
    const clean = text.trim().slice(0, 80);
    if (clean) this.llmCallout = clean;
  };

  AllyAgent.prototype.buildReasoning = function (ctx, info, sum) {
    const player = ctx.player || { hp: 100, maxHp: 100 };
    const playerMax = Math.max(1, safeNum(player.maxHp, 100));
    const playerHpPct = Math.round(clamp(safeNum(player.hp, 100) / playerMax, 0, 1) * 100);
    const allyHpPct = Math.round(clamp(this.hp / this.maxHp, 0, 1) * 100);
    const boss = (ctx.enemies || []).find(function (e) { return e.kind === "boss" && !e.dead; });
    const bossShielded = Boolean(boss && boss.shield > 0);
    const markedLive = Boolean(
      this.markedTargetId && (ctx.enemies || []).some(function (e) {
        return e.id === this.markedTargetId && !e.dead && e.markedT > 0;
      }, this)
    );

    const whyMap = {
      guard: info.threats > 0 ? "近距威胁 " + info.threats + " · 拦截护航" : (playerHpPct < 45 ? "主控低血护卫" : "常规侧后护航"),
      flank: info.shooters > 0 ? "压制 " + info.shooters + " 名远程射手" : "侧翼拉扯创造交叉火力",
      hack: info.unhacked > 0 ? info.unhacked + " 座未骇信标（回血+反制能）" : "信标已全部接入",
      sync: this.sync >= 100 ? "超载充能 100% 随时引爆" : (ctx.bossAlive ? "Boss在场 · 积攒破盾超载" : "充能 " + Math.round(this.sync) + "%")
    };

    const utilities = MODE_KEYS.map(function (k) {
      const s = this.scores[k];
      return {
        mode: k,
        name: MODE_SHORT[k],
        score: Number(s.toFixed(2)),
        pct: Math.round((s / (sum || 1)) * 100),
        active: this.mode === k,
        why: whyMap[k]
      };
    }, this);

    let goal = "护卫主控 · 拦截近距弹幕";
    if (!this.alive) goal = "损毁重组 · 倒计时恢复中";
    else if (this.state === "retreat") goal = "生存回撤 · 脱离集火区";
    else if (bossShielded) goal = "破盾协同 · EMP击穿执行官力场";
    else if (this.mode === "flank") goal = "侧翼压制 · 标记高危目标(2.5x)";
    else if (this.mode === "hack") goal = "信标骇入 · 补给护盾与反制能";
    else if (this.mode === "sync") goal = this.sync >= 100 ? "协同超载 · 范围破盾收割" : "蓄能交火 · 冲刺超载爆发";

    let action = "保持编队 · 扫描目标";
    if (!this.alive) action = "紧急重组 (" + Math.max(0, this.respawn).toFixed(1) + "s)";
    else if (this.state === "ult") action = "释放协同超载冲击波";
    else if (this.state === "retreat") action = "向主控侧后紧急回撤";
    else if (this.state === "channel") action = "占用信标信道 " + Math.round(this.channel * 100) + "%";
    else if (markedLive) action = "EMP破盾已锁定 → 玩家攻击 2.5x 碎盾!";
    else if (this.mode === "guard") action = "卡位护盾拦截 · 压制最近威胁";
    else if (this.mode === "flank") action = "绕翼交叉射击 · 准备EMP标记";
    else if (this.mode === "hack") action = info.unhacked > 0 ? "高速切入最近未骇信标" : "信标清空 · 转为掩护射击";
    else if (this.mode === "sync") action = this.sync >= 100 ? "切入敌群引爆超载" : "高频齐射加速充能";

    const beliefText = "威胁 " + info.threats +
      " · 射手 " + info.shooters +
      " · 信标 " + info.unhacked +
      (bossShielded ? " · Boss护盾激活!" : " · 充能 " + Math.round(this.sync) + "%");

    const comboStatus = markedLive
      ? "⚡ 目标已EMP标记 · 玩家命中 2.5x 碎盾爆发!"
      : (bossShielded
        ? "⚡ 锁定执行官护盾 · 准备EMP破盾!"
        : (this.empCd <= 0.15 ? "EMP破盾标记就绪" : "EMP标记冷却 " + this.empCd.toFixed(1) + "s"));

    this.reasoning = {
      goal: goal,
      belief: {
        playerHpPct: playerHpPct,
        allyHpPct: allyHpPct,
        threats: info.threats,
        shooters: info.shooters,
        unhacked: info.unhacked,
        bossAlive: Boolean(ctx.bossAlive),
        bossShielded: bossShielded,
        syncPct: Math.round(this.sync),
        kiteDist: Math.round(info.kite)
      },
      beliefText: beliefText,
      utilities: utilities,
      action: action,
      comboStatus: comboStatus
    };
  };

  AllyAgent.prototype.evaluate = function (ctx) {
    const enemies = Array.isArray(ctx.enemies) ? ctx.enemies : [];
    const beacons = Array.isArray(ctx.beacons) ? ctx.beacons : [];
    let threats = 0;
    let shooters = 0;
    let nearest = null;
    let nearestD = 1e9;
    for (let i = 0; i < enemies.length; i += 1) {
      const e = enemies[i];
      if (e.dead) continue;
      if (e.kind === "boss") threats += 1;
      const d = dist(e, ctx.player);
      if (d < nearestD) {
        nearestD = d;
        nearest = e;
      }
      if (d < 170) threats += 1;
      if (e.kind === "shooter") shooters += 1;
    }
    const unhacked = beacons.filter(function (b) { return !b.hacked; }).length;
    const kite = nearest ? nearestD : 360;
    this.scores = {
      guard: 0.22 + threats * 0.28 + (ctx.player.hp < 45 ? 0.55 : 0) + (kite < 150 ? 0.2 : 0),
      flank: 0.18 + shooters * 0.34 + (kite > 220 ? 0.28 : 0) + (enemies.length >= 4 ? 0.15 : 0),
      hack: 0.12 + unhacked * 0.42 + (ctx.player.hp < 75 ? 0.18 : 0) - (threats >= 3 ? 0.15 : 0),
      sync: 0.08 + (this.sync / 100) * 0.7 + (enemies.length >= 6 ? 0.4 : 0) + (ctx.bossAlive ? 0.25 : 0)
    };
    if (this.scores.hack < 0.05) this.scores.hack = 0.05;
    let best = "guard";
    let bestV = -1;
    let sum = 0;
    for (let i = 0; i < MODE_KEYS.length; i += 1) {
      const v = this.scores[MODE_KEYS[i]];
      sum += v;
      if (v > bestV) {
        bestV = v;
        best = MODE_KEYS[i];
      }
    }
    const confidence = clamp(bestV / (sum || 1), 0.34, 0.97);
    if (!this.lock) {
      this.mode = best;
      this.confidence = confidence;
    } else {
      this.mode = this.lock;
      const mine = this.scores[this.lock];
      this.confidence = clamp(mine / (sum || 1) + 0.18, 0.4, 0.98);
    }
    this.targetId = nearest ? nearest.id : null;
    const info = { best: best, confidence: confidence, threats: threats, shooters: shooters, unhacked: unhacked, kite: kite, nearest: nearest };
    this.buildReasoning(ctx, info, sum);
    return info;
  };

  AllyAgent.prototype.explain = function (info) {
    if (!this.alive) {
      this.reason = "机体解体。重组倒计时 " + Math.max(0, this.respawn).toFixed(1) + " 秒。";
      this.confidence = 1;
      return;
    }
    if (this.state === "ult") {
      this.reason = "超载释放中。冲击波覆盖身边敌群。置信 " + this.confidence.toFixed(2) + "。";
      return;
    }
    const head = this.lock ? "指令·" + MODE_NAME[this.mode] : "自主·" + MODE_NAME[this.mode];
    const bits = "威胁 " + info.threats + "，射手 " + info.shooters + "，未骇信标 " + info.unhacked + "，充能 " + Math.round(this.sync) + "%";
    let tail = "贴住最近的目标。";
    if (this.mode === "guard") tail = info.threats > 0 ? "插到你和最近敌人之间。" : "周围干净，保持侧后。";
    if (this.mode === "flank") tail = "绕到敌群侧翼，打远离你的那侧。";
    if (this.mode === "hack") tail = info.unhacked > 0 ? "靠近信标并占用信道。" : "信标已清空，改为掩护射击。";
    if (this.mode === "sync") tail = this.sync >= 100 ? "充能已满，遇敌就爆。" : "边打边充，不满不爆。";
    if (this.state === "retreat") tail = "伤势过低，先撤到你身边。";
    if (this.state === "channel") tail = "信道占用中 " + Math.round(this.channel * 100) + "%。";
    this.reason = head + "。" + bits + "。" + tail + " 置信 " + this.confidence.toFixed(2) + "。";
  };

  AllyAgent.prototype.pickEmpTarget = function (enemies, player) {
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < enemies.length; i += 1) {
      const e = enemies[i];
      if (e.dead || e.clone) continue;
      const d = dist(this, e);
      if (d > 520) continue;
      // Don't waste EMP on an already heavily marked non-boss target
      if (e.markedT > 1.2 && !(e.kind === "boss" && e.shield > 0)) continue;
      let score = 520 - d;
      if (e.kind === "boss" && e.shield > 0) score += 2000;
      else if (e.kind === "boss") score += 700;
      else if (e.kind === "brute") score += 320;
      else if (e.bounty) score += 260;
      else if (e.kind === "shooter") score += 180;
      const pd = dist(player, e);
      if (pd < 240) score += 120;
      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  };

  AllyAgent.prototype.update = function (dt, ctx) {
    const stepDt = clamp(safeNum(dt, 1 / 60), 0, 5);
    const out = { shots: [], nova: false, hacked: null, empMark: null, interceptField: false };
    this.fireCd = Math.max(0, this.fireCd - stepDt);
    this.hurtCd = Math.max(0, this.hurtCd - stepDt);
    this.empCd = Math.max(0, this.empCd - stepDt);
    this.guardBlockCd = Math.max(0, this.guardBlockCd - stepDt);

    const bounds = (ctx && ctx.bounds) ? ctx.bounds : { w: 1280, h: 720 };
    const enemies = (ctx && Array.isArray(ctx.enemies)) ? ctx.enemies : [];
    const beacons = (ctx && Array.isArray(ctx.beacons)) ? ctx.beacons : [];

    if (!this.alive) {
      this.respawn -= stepDt;
      this.state = "rebuild";
      this.explain({ threats: 0, shooters: 0, unhacked: 0 });
      this.buildReasoning(ctx, { threats: 0, shooters: 0, unhacked: 0, kite: 360 }, 1);
      if (this.respawn <= 0) {
        this.alive = true;
        this.hp = this.maxHp;
        this.x = clamp(ctx.player.x - 48, 24, bounds.w - 24);
        this.y = clamp(ctx.player.y + 36, 24, bounds.h - 24);
        this.reason = "重组完成。回到护卫位置。";
      }
      return out;
    }

    this.evalCd -= stepDt;
    let info = null;
    if (this.evalCd <= 0) {
      this.evalCd = 0.35;
      info = this.evaluate(ctx);
      this.explain(info);
    } else {
      info = {
        threats: 0,
        shooters: 0,
        unhacked: 0,
        nearest: null
      };
      let nearestD = 1e9;
      for (let i = 0; i < enemies.length; i += 1) {
        const d = dist(enemies[i], ctx.player);
        if (d < nearestD) {
          nearestD = d;
          info.nearest = enemies[i];
        }
      }
    }

    if (this.hp < 28 && this.state !== "ult") this.state = "retreat";

    let target = null;
    for (let i = 0; i < enemies.length; i += 1) {
      if (enemies[i].id === this.targetId) target = enemies[i];
    }
    if (!target && enemies.length) target = info.nearest;

    let gx = ctx.player.x - 56;
    let gy = ctx.player.y + 42;
    if (this.mode === "guard" && target) {
      const d = dist(target, ctx.player) || 1;
      gx = ctx.player.x + ((target.x - ctx.player.x) / d) * 78;
      gy = ctx.player.y + ((target.y - ctx.player.y) / d) * 78;
      this.state = this.hp < 28 ? "retreat" : "engage";
    } else if (this.mode === "flank") {
      let cx = ctx.player.x + 160;
      let cy = ctx.player.y;
      if (enemies.length) {
        cx = 0;
        cy = 0;
        for (let i = 0; i < enemies.length; i += 1) {
          cx += enemies[i].x;
          cy += enemies[i].y;
        }
        cx /= enemies.length;
        cy /= enemies.length;
      }
      const dx = cx - ctx.player.x;
      const dy = cy - ctx.player.y;
      const len = Math.hypot(dx, dy) || 1;
      gx = ctx.player.x + (-dy / len) * 168;
      gy = ctx.player.y + (dx / len) * 168;
      this.state = target ? "engage" : "approach";
    } else if (this.mode === "hack") {
      let beacon = null;
      let best = 1e9;
      for (let i = 0; i < beacons.length; i += 1) {
        const b = beacons[i];
        if (b.hacked) continue;
        const d = dist(this, b);
        if (d < best) {
          best = d;
          beacon = b;
        }
      }
      if (beacon) {
        gx = beacon.x;
        gy = beacon.y;
        if (best < 34) {
          this.state = "channel";
          this.channel += stepDt / 1.55;
          if (this.channel >= 1) {
            this.channel = 0;
            beacon.hacked = true;
            out.hacked = beacon;
            this.sync = Math.min(100, this.sync + 18);
            this.reason = "信标已骇入。护盾脉冲已交给你。置信 " + this.confidence.toFixed(2) + "。";
          }
        } else {
          this.state = "approach";
          this.channel = Math.max(0, this.channel - stepDt);
        }
      } else {
        this.state = target ? "engage" : "approach";
        this.channel = 0;
      }
    } else if (this.mode === "sync") {
      if (target) {
        gx = (ctx.player.x + target.x) * 0.5;
        gy = (ctx.player.y + target.y) * 0.5;
      }
      if (this.sync >= 100 && target && dist(this, target) < 240) {
        this.state = "ult";
      } else {
        this.state = target ? "engage" : "approach";
      }
    }

    if (this.state === "retreat") {
      gx = ctx.player.x - 40;
      gy = ctx.player.y + 20;
    }

    gx = clamp(gx, 48, bounds.w - 48);
    gy = clamp(gy, 48, bounds.h - 48);
    const dx = gx - this.x;
    const dy = gy - this.y;
    const len = Math.hypot(dx, dy) || 1;
    const speed = this.state === "channel" ? 40 : 210;
    const wishX = (dx / len) * speed;
    const wishY = (dy / len) * speed;
    if (len < 12 && this.state !== "channel") {
      this.vx *= 0.8;
      this.vy *= 0.8;
    } else {
      this.vx += (wishX - this.vx) * Math.min(1, stepDt * 6.5);
      this.vy += (wishY - this.vy) * Math.min(1, stepDt * 6.5);
    }
    this.x += this.vx * stepDt;
    this.y += this.vy * stepDt;
    this.x = clamp(this.x, 20, bounds.w - 20);
    this.y = clamp(this.y, 20, bounds.h - 20);

    // Guard Interception Field active signal
    if (this.mode === "guard" && this.state !== "retreat") {
      out.interceptField = true;
    }

    // Player-Agent Synergy: EMP Shield-Break & 2.5x Tactical Mark
    if (this.empCd <= 0 && this.state !== "retreat" && this.state !== "channel" && enemies.length > 0) {
      const empTarget = this.pickEmpTarget(enemies, ctx.player);
      if (empTarget) {
        const shieldBreak = Boolean(empTarget.kind === "boss" && empTarget.shield > 0);
        this.markedTargetId = empTarget.id;
        this.empCd = (this.mode === "flank" || this.mode === "sync") ? 3.2 : 4.2;
        this.sync = Math.min(100, this.sync + 5);
        out.empMark = {
          targetId: empTarget.id,
          x: empTarget.x,
          y: empTarget.y,
          shatterBossShield: shieldBreak,
          multiplier: AllyAgent.SHATTER_MULTIPLIER
        };
        this.reasoning.action = shieldBreak
          ? "⚡ EMP击穿Boss护盾 → 玩家攻击 2.5x 碎盾爆发!"
          : "⚡ EMP战术标记目标 → 玩家攻击 2.5x 碎盾爆发!";
        this.reasoning.comboStatus = "⚡ 2.5x 碎盾窗口激活!";
      }
    }

    if (this.state === "ult") {
      out.nova = true;
      this.sync = 0;
      this.state = "engage";
      this.reason = "超载已释放。充能归零，回到输出。置信 0.93。";
      this.confidence = 0.93;
      this.reasoning.action = "超载脉冲释放完毕 · 敌群震荡破盾";
    } else if (this.state === "engage" && target && this.fireCd <= 0 && dist(this, target) < 460 && this.mode !== "hack") {
      this.fireCd = 0.28;
      const lead = 0.15;
      const tx = target.x + (target.vx || 0) * lead;
      const ty = target.y + (target.vy || 0) * lead;
      const a = Math.atan2(ty - this.y, tx - this.x);
      out.shots.push({
        x: this.x + Math.cos(a) * 16,
        y: this.y + Math.sin(a) * 16,
        vx: Math.cos(a) * 560,
        vy: Math.sin(a) * 560,
        damage: 8,
        team: "ally",
        r: 3
      });
      this.sync = Math.min(100, this.sync + 3.2);
    } else if (this.state === "engage" && this.mode === "hack" && target && this.fireCd <= 0 && dist(this, target) < 300) {
      this.fireCd = 0.45;
      const a = Math.atan2(target.y - this.y, target.x - this.x);
      out.shots.push({
        x: this.x + Math.cos(a) * 16,
        y: this.y + Math.sin(a) * 16,
        vx: Math.cos(a) * 520,
        vy: Math.sin(a) * 520,
        damage: 7,
        team: "ally",
        r: 3
      });
    }

    if (this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + 3 * stepDt);
    return out;
  };

  AllyAgent.prototype.hurt = function (amount) {
    if (!this.alive || this.hurtCd > 0) return false;
    this.hp -= Math.max(0, safeNum(amount, 0));
    this.hurtCd = 0.35;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.respawn = 5;
      this.state = "rebuild";
      this.reason = "受到致命伤，开始重组。";
    }
    return true;
  };

  AllyAgent.prototype.publicState = function () {
    return {
      x: this.x,
      y: this.y,
      hp: this.hp,
      maxHp: this.maxHp,
      alive: this.alive,
      mode: this.mode,
      modeName: MODE_NAME[this.mode],
      lock: this.lock,
      state: this.state,
      confidence: this.confidence,
      reason: this.reason,
      sync: this.sync,
      targetId: this.targetId,
      markedTargetId: this.markedTargetId,
      empCd: this.empCd,
      comboCount: this.comboCount,
      channel: this.channel,
      llmCallout: this.llmCallout,
      scores: Object.assign({}, this.scores),
      reasoning: {
        goal: this.reasoning.goal,
        belief: Object.assign({}, this.reasoning.belief),
        beliefText: this.reasoning.beliefText,
        utilities: this.reasoning.utilities.map(function (u) { return Object.assign({}, u); }),
        action: this.reasoning.action,
        comboStatus: this.reasoning.comboStatus
      }
    };
  };

  root.AllyAgent = AllyAgent;
})(typeof window !== "undefined" ? window : globalThis);
