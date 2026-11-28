/**
 * RuleRift Flagship Arena Engine (60fps Fixed Timestep, Seeded RNG, Input Replay).
 * Upgrades:
 *  - AI Director: live 4-archetype behavioral radar, adaptive counter-rule synthesis,
 *    and player "Rule Hack / 反制协议" (E / Right-Click / HUD button) Hijack & Invert.
 *  - Ally Agent: Goal -> Belief -> Utility -> Action live HUD card, EMP Shield-Break Mark
 *    (2.5x Shatter Burst synergy), Guard projectile interception, Beacon hack fuel.
 *  - Game Feel ("Juice"): hitstop micro-freeze (clock-exact), directional knockback,
 *    white hit-flash, shockwave rings, dash afterimages, telegraphed 3-phase Boss 执行官·零.
 *  - Optional ModelScope Qwen API hook (/api/health, /api/arena/director, /api/arena/ally)
 *    with strict zero-latency offline deterministic fallback.
 * Headless hook: window.__RULERIFT_TEST__
 */
(function () {
  const W = 1280;
  const H = 720;
  const DT = 1 / 60;
  const MAX_RECORDED_FRAMES = 36000;

  const canvas = document.getElementById("view");
  const ctx = canvas.getContext("2d");

  const el = {
    title: document.getElementById("title"),
    hud: document.getElementById("hud"),
    end: document.getElementById("end"),
    banner: document.getElementById("banner"),
    wave: document.getElementById("wave"),
    score: document.getElementById("score"),
    combo: document.getElementById("combo"),
    rule: document.getElementById("rulechip"),
    ruleProg: document.getElementById("rule-prog"),
    btnHack: document.getElementById("btn-hack"),
    hackLabel: document.getElementById("hack-label"),
    engineBadge: document.getElementById("engine-badge"),
    hp: document.getElementById("hp-fill"),
    shield: document.getElementById("shield-fill"),
    hpLabel: document.getElementById("hp-label"),
    shieldLabel: document.getElementById("shield-label"),
    bossbar: document.getElementById("bossbar"),
    bossName: document.getElementById("boss-name"),
    bossShieldHint: document.getElementById("boss-shield-hint"),
    bossHpFill: document.getElementById("boss-hp-fill"),
    bossShieldWrap: document.getElementById("boss-shield-wrap"),
    bossShieldFill: document.getElementById("boss-shield-fill"),
    dirTimer: document.getElementById("dir-timer"),
    archDominant: document.getElementById("arch-dominant"),
    dirThreat: document.getElementById("dir-threat"),
    counterChip: document.getElementById("counter-chip"),
    log: document.getElementById("log"),
    allyState: document.getElementById("ally-state"),
    allyReason: document.getElementById("ally-reason"),
    allyGoal: document.getElementById("ally-goal"),
    allyBelief: document.getElementById("ally-belief"),
    allyAction: document.getElementById("ally-action"),
    allyCombo: document.getElementById("ally-combo"),
    btnAllyAuto: document.getElementById("btn-ally-auto"),
    conf: document.getElementById("conf-fill"),
    confVal: document.getElementById("conf-val"),
    sync: document.getElementById("sync-fill"),
    syncVal: document.getElementById("sync-val"),
    endTitle: document.getElementById("end-title"),
    endCopy: document.getElementById("end-copy"),
    endKicker: document.getElementById("end-kicker"),
    endStats: document.getElementById("end-stats"),
    telSpeed: document.getElementById("tel-speed"),
    telCamp: document.getElementById("tel-camp"),
    telAcc: document.getElementById("tel-acc"),
    telKite: document.getElementById("tel-kite"),
    telDmg: document.getElementById("tel-dmg"),
    telFrame: document.getElementById("tel-frame")
  };

  // Cached interactive & bar nodes (avoid querySelectorAll inside 60fps loop)
  const modeButtons = Array.prototype.slice.call(document.querySelectorAll("#ally .modes button"));
  const archBarNodes = {};
  document.querySelectorAll("#arch-bars .mbar").forEach(function (node) {
    archBarNodes[node.getAttribute("data-arch")] = {
      row: node,
      fill: node.querySelector("i"),
      val: node.querySelector("em")
    };
  });
  const utilBarNodes = {};
  document.querySelectorAll("#ally-utils .ubar").forEach(function (node) {
    utilBarNodes[node.getAttribute("data-u")] = {
      row: node,
      fill: node.querySelector("i"),
      val: node.querySelector("em")
    };
  });

  const WAVES = {
    1: plan(8, "chaser", 40, 44),
    2: plan(6, "chaser", 30, 40).concat(plan(4, "shooter", 84, 64)),
    3: plan(6, "chaser", 24, 36).concat(plan(4, "shooter", 68, 56)).concat([
      { d: 150, k: "brute" },
      { d: 215, k: "brute" },
      { d: 280, k: "brute" }
    ])
  };

  function plan(n, kind, start, gap) {
    const out = [];
    for (let i = 0; i < n; i += 1) out.push({ d: start + i * gap, k: kind });
    return out;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function rng() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, a, b) {
    if (!Number.isFinite(v)) return a;
    return Math.max(a, Math.min(b, v));
  }

  const keys = { up: false, down: false, left: false, right: false };
  const pointer = { x: 900, y: 360, down: false };
  let dashEdge = false;
  let allyEdge = 0;
  let allyAutoEdge = false;
  let hackEdge = false;
  let override = false;
  const held = { ax: 0, ay: 0, mx: 900, my: 360, shoot: false, dash: false, ally: 0, hack: false };

  let rng = mulberry32(1);
  let director = null;
  let ally = null;
  let player = null;
  let enemies = [];
  let bullets = [];
  let particles = [];
  let rings = [];
  let trails = [];
  let beams = [];
  let floats = [];
  let pickups = [];
  let beacons = [];
  let nextId = 1;
  let wave = 1;
  let waveStart = 0;
  let spawnIndex = 0;
  let between = 0;
  let score = 0;
  let combo = 1;
  let comboShown = 1;
  let comboT = 0;
  let shatterHits = 0;
  let kills = 0;
  let hackCharge = 100;
  let phase = "title";
  let recorded = [];
  let runSeed = 1;
  let lastWin = false;
  let loopLive = true;
  let shake = 0;
  let hitstopT = 0;
  let flash = 0;
  let flashColor = "rgba(92,225,255,";
  let announce = "";
  let announceT = 0;
  let bannerT = 0;
  let bannerText = "";
  let bountySlots = 0;
  let activeRule = null;
  let zone = { x: 640, y: 360, r: 150 };
  let fit = { ox: 0, oy: 0, scale: 1, dpr: 1 };
  let audioOn = false;
  let audioCtx = null;
  let lastTs = 0;
  let acc = 0;
  let attractFrame = 0;
  let lastLogVersion = -1;
  let qwenEnabled = false;
  let qwenBusy = false;

  // Optional non-blocking ModelScope Qwen backend probe (HTTP/HTTPS only; skipped on file://)
  function probeBackend() {
    // Static Studio export only. This origin has no /api, so the Qwen probe stays off
    // and does not 404 in the console. web/game.js is unchanged and still probes.
    return;
    if (typeof window === "undefined" || !window.location) return;
    if (window.location.protocol !== "http:" && window.location.protocol !== "https:") return;
    if (typeof fetch !== "function") return;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 1500) : null;
    fetch("/api/health", ctrl ? { signal: ctrl.signal } : undefined)
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (timer) clearTimeout(timer);
        if (data && data.model === "configured") {
          qwenEnabled = true;
          if (el.engineBadge) {
            el.engineBadge.textContent = "ModelScope Qwen 增强";
            el.engineBadge.classList.add("qwen");
          }
        }
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
      });
  }

  function requestQwenDirectorNote(ruleId, tel, arch) {
    if (!qwenEnabled || qwenBusy || typeof fetch !== "function") return;
    qwenBusy = true;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 4200) : null;
    fetch("/api/arena/director", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ruleId: ruleId, telemetry: tel, archetype: arch, allowModel: true }),
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (timer) clearTimeout(timer);
        qwenBusy = false;
        if (data && data.source === "modelscope" && data.noteZh && director) {
          director.attachCommentary(data.noteZh);
        }
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        qwenBusy = false;
      });
  }

  function reset(seed) {
    runSeed = seed >>> 0;
    rng = mulberry32(runSeed);
    director = new AIDirector(rng);
    ally = new AllyAgent();
    ally.reset(560, 430);
    player = {
      x: 520, y: 400, vx: 0, vy: 0, angle: 0,
      hp: 100, maxHp: 100, shield: 20, maxShield: 45,
      fireCd: 0, dashCd: 0, dashT: 0, iframe: 0, muzzleT: 0
    };
    enemies = [];
    bullets = [];
    particles = [];
    rings = [];
    trails = [];
    beams = [];
    floats = [];
    pickups = [];
    beacons = [
      { x: 185, y: 155, hacked: false },
      { x: 1095, y: 175, hacked: false },
      { x: 640, y: 585, hacked: false }
    ];
    nextId = 1;
    wave = 1;
    waveStart = 0;
    spawnIndex = 0;
    between = 0;
    score = 0;
    combo = 1;
    comboShown = 1;
    comboT = 0;
    shatterHits = 0;
    kills = 0;
    hackCharge = 100;
    recorded = [];
    shake = 0;
    hitstopT = 0;
    flash = 0;
    announce = "波次 1 · 裂隙展开";
    announceT = 2.0;
    bannerT = 0;
    bannerText = "";
    bountySlots = 0;
    activeRule = null;
    lastLogVersion = -1;
    held.mx = 900;
    held.my = 360;
    held.hack = false;
  }

  function captureInput() {
    if (override) {
      const dash = held.dash ? 1 : 0;
      const allyN = held.ally || 0;
      const hack = held.hack ? 1 : 0;
      held.dash = false;
      held.ally = 0;
      held.hack = false;
      return {
        ax: clamp(held.ax, -1, 1),
        ay: clamp(held.ay, -1, 1),
        mx: clamp(held.mx, 0, W),
        my: clamp(held.my, 0, H),
        shoot: held.shoot ? 1 : 0,
        dash: dash,
        ally: allyN,
        allyAuto: 0,
        hack: hack
      };
    }
    let ax = 0;
    let ay = 0;
    if (keys.left) ax -= 1;
    if (keys.right) ax += 1;
    if (keys.up) ay -= 1;
    if (keys.down) ay += 1;
    const dash = dashEdge ? 1 : 0;
    const allyN = allyEdge || 0;
    const allyAuto = allyAutoEdge ? 1 : 0;
    const hack = hackEdge ? 1 : 0;
    dashEdge = false;
    allyEdge = 0;
    allyAutoEdge = false;
    hackEdge = false;
    return {
      ax: ax,
      ay: ay,
      mx: clamp(pointer.x, 0, W),
      my: clamp(pointer.y, 0, H),
      shoot: pointer.down ? 1 : 0,
      dash: dash,
      ally: allyN,
      allyAuto: allyAuto,
      hack: hack
    };
  }

  function makeEnemy(kind, x, y, extra) {
    const spec = {
      chaser: { hp: 28, r: 15, speed: 98, mass: 1.0 },
      shooter: { hp: 36, r: 15, speed: 72, mass: 1.1 },
      brute: { hp: 118, r: 24, speed: 60, mass: 2.8 },
      boss: { hp: 1850, r: 44, speed: 82, mass: 12.0 }
    }[kind];
    const e = {
      id: nextId++,
      kind: kind,
      x: clamp(x, spec.r, W - spec.r),
      y: clamp(y, spec.r, H - spec.r),
      vx: 0,
      vy: 0,
      hp: spec.hp,
      maxHp: spec.hp,
      shield: 0,
      maxShield: kind === "boss" ? 360 : 0,
      shieldCd: 0,
      bossPhase: 1,
      telegraphT: 0,
      telegraphType: null,
      telegraphAngle: 0,
      phaseInvulnT: 0,
      r: spec.r,
      speed: spec.speed,
      mass: spec.mass,
      fireCd: 0.6 + rng() * 0.4,
      touchCd: 0,
      charge: 0,
      hitFlash: 0,
      markedT: 0,
      empStunT: 0,
      slowT: 0,
      bounty: false,
      clone: false,
      dead: false
    };
    if (extra) Object.assign(e, extra);
    return e;
  }

  function addRing(x, y, maxR, color, dur, lineWidth) {
    if (rings.length >= 36) rings.shift();
    rings.push({
      x: x,
      y: y,
      r: 8,
      maxR: maxR || 90,
      color: color || "#5ce1ff",
      life: dur || 0.35,
      maxLife: dur || 0.35,
      lineWidth: lineWidth || 2.5
    });
  }

  function addTrail(x, y, angle, color, r) {
    if (trails.length >= 42) trails.shift();
    trails.push({ x: x, y: y, angle: angle, color: color, r: r || 14, life: 0.22, maxLife: 0.22 });
  }

  function addBeam(x1, y1, x2, y2, color, dur) {
    if (beams.length >= 16) beams.shift();
    beams.push({ x1: x1, y1: y1, x2: x2, y2: y2, color: color || "#c58aff", life: dur || 0.42, maxLife: dur || 0.42 });
  }

  function burst(x, y, color, n, speed) {
    for (let i = 0; i < n && particles.length < 240; i += 1) {
      const a = rng() * Math.PI * 2;
      const s = speed * (0.35 + rng() * 0.85);
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life: 0.22 + rng() * 0.34,
        max: 0.56,
        color: color,
        r: 1.6 + rng() * 2.6
      });
    }
  }

  function floatText(x, y, text, color, big) {
    if (floats.length >= 36) floats.shift();
    floats.push({ x: x, y: y, text: text, life: big ? 1.05 : 0.78, maxLife: big ? 1.05 : 0.78, color: color || "#ffd36a", big: !!big });
  }

  function tone(freq, dur, type, gain, slide) {
    if (!audioOn || !audioCtx) return;
    try {
      const t = audioCtx.currentTime;
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t + dur);
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g);
      g.connect(audioCtx.destination);
      o.onended = function () {
        try { o.disconnect(); g.disconnect(); } catch (_) {}
      };
      o.start(t);
      o.stop(t + dur + 0.02);
    } catch (_) {}
  }

  function noise(dur, gain) {
    if (!audioOn || !audioCtx) return;
    try {
      const n = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
      const buf = audioCtx.createBuffer(1, n, audioCtx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < n; i += 1) data[i] = (rng() * 2 - 1) * (1 - i / n);
      const src = audioCtx.createBufferSource();
      const g = audioCtx.createGain();
      src.buffer = buf;
      g.gain.setValueAtTime(gain, audioCtx.currentTime);
      src.connect(g);
      g.connect(audioCtx.destination);
      src.onended = function () {
        try { src.disconnect(); g.disconnect(); } catch (_) {}
      };
      src.start();
    } catch (_) {}
  }

  function armAudio() {
    if (audioOn) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = audioCtx || new AC();
      if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
        const p = audioCtx.resume();
        if (p && typeof p.catch === "function") p.catch(function () {});
      }
      audioOn = true;
    } catch (_) {}
  }

  function activeHackFor(ruleId) {
    return Boolean(director && director.hackActive && director.hackFrames > 0 && director.hackActive.ruleId === ruleId);
  }

  function inZone(x, y) {
    const r = activeHackFor("overclock") ? zone.r * 1.85 : zone.r;
    return Math.hypot(x - zone.x, y - zone.y) < r;
  }

  function invertHpLoss(hp, shield, cost) {
    let rem = cost;
    if (shield > 0) rem -= Math.min(shield, rem);
    if (rem <= 0) return 0;
    const next = Math.max(Math.min(hp, 15), hp - rem);
    return hp - next;
  }

  function triggerRuleHack() {
    if (!director || (phase !== "combat" && phase !== "replay")) return null;
    if (hackCharge < 100) {
      floatText(player.x, player.y - 24, "反制充能 " + Math.floor(hackCharge) + "%", "#8aa5ba");
      return null;
    }
    const res = director.hackRule({ hpDelta: invertHpLoss(player.hp, player.shield, 12) });
    if (!res.ok) {
      floatText(player.x, player.y - 24, "等待规则生效", "#ffd36a");
      return res;
    }
    hackCharge = 0;
    score += res.scoreBonus;
    // Apply non-lethal neural feedback cost on INVERT; HIJACK rewards +25 shield!
    if (res.hpCost > 0) {
      let rem = res.hpCost;
      if (player.shield > 0) {
        const absorbed = Math.min(player.shield, rem);
        player.shield -= absorbed;
        rem -= absorbed;
      }
      if (rem > 0) {
        player.hp = Math.max(Math.min(player.hp, 15), player.hp - rem);
      }
    } else {
      player.shield = Math.min(player.maxShield, player.shield + 25);
    }

    hitstopT = 0.042;
    shake = Math.max(shake, 6.5);
    flash = 0.34;
    flashColor = res.mode === "hijack" ? "rgba(124,255,196," : "rgba(255,211,106,";
    bannerText = (res.mode === "hijack" ? "⚡ 完美劫持 · " : "⚡ 反制协议 · ") + res.effectName;
    bannerT = 1.9;
    addRing(player.x, player.y, 260, res.mode === "hijack" ? "#7cffc4" : "#ffd36a", 0.45, 4);
    burst(player.x, player.y, "#ffd36a", 22, 240);
    floatText(player.x, player.y - 30, res.effectName + " +" + res.scoreBonus, "#ffd36a", true);
    tone(res.mode === "hijack" ? 780 : 620, 0.16, "triangle", 0.05, 1280);

    // Immediate battlefield inversion effect
    if (res.ruleId === "clones") {
      for (let i = 0; i < enemies.length; i += 1) {
        const e = enemies[i];
        if (!e.dead && e.clone) {
          addRing(e.x, e.y, 125, "#5ce1ff", 0.35, 3);
          burst(e.x, e.y, "#5ce1ff", 12, 180);
          e.dead = true;
          for (let j = 0; j < enemies.length; j += 1) {
            const other = enemies[j];
            if (!other.dead && !other.clone && Math.hypot(other.x - e.x, other.y - e.y) < 130) {
              damageEnemy(other, 28, e.x, e.y, "#5ce1ff", false);
            }
          }
        }
      }
    } else if (res.ruleId === "gravity" || res.mode === "hijack") {
      for (let i = 0; i < enemies.length; i += 1) {
        if (!enemies[i].dead) enemies[i].slowT = Math.max(enemies[i].slowT, 3.5);
      }
    }
    return res;
  }

  function applyRule(ev) {
    if (ev.type === "hack_end") {
      bannerText = "反制协议结束 · 导演恢复控制";
      bannerT = 1.1;
      return;
    }
    if (ev.type === "telegraph") {
      bannerText = "协议预载 · " + ev.name + (hackCharge >= 100 ? "  [按 E 完美劫持!]" : "");
      bannerT = 1.5;
      tone(520, 0.08, "square", 0.03, 880);
      requestQwenDirectorNote(ev.id, ev.telemetry, ev.archetype);
      return;
    }
    const prev = activeRule;
    activeRule = ev.id;
    if (prev === "clones" && activeRule !== "clones") {
      for (let i = 0; i < enemies.length; i += 1) {
        if (enemies[i].clone) enemies[i].dead = true;
      }
    }
    if (prev === "bounty" && activeRule !== "bounty") {
      bountySlots = 0;
      for (let i = 0; i < enemies.length; i += 1) enemies[i].bounty = false;
    }
    bannerText = ev.hijacked
      ? "⚡ 劫持生效 · " + ev.name + " 已反转为己用"
      : ev.name + " 生效" + (ev.counterMod ? " · " + ev.counterMod.label : "");
    bannerT = 1.5;
    flash = 0.25;
    flashColor = ev.hijacked ? "rgba(124,255,196," : "rgba(92,225,255,";
    addRing(W * 0.5, H * 0.5, 420, ev.hijacked ? "#7cffc4" : "#5ce1ff", 0.5, 3);
    if (ev.id === "clones" && !ev.hijacked) spawnClones();
    if (ev.id === "bounty") markBounties();
    if (ev.id === "gravity") noise(0.18, 0.05);
    else tone(660, 0.1, "triangle", 0.04, 220);
  }

  function spawnClones() {
    const hosts = enemies.filter(function (e) { return !e.clone && e.kind !== "boss" && !e.dead; }).slice(0, 5);
    const list = hosts.length ? hosts : [player];
    for (let i = 0; i < list.length; i += 1) {
      const h = list[i];
      enemies.push(makeEnemy("chaser", clamp(h.x + 42, 40, W - 40), clamp(h.y - 30, 40, H - 40), {
        clone: true, hp: 16, maxHp: 16, r: 13
      }));
    }
  }

  function markBounties() {
    const pool = enemies.filter(function (e) { return !e.dead && e.kind !== "boss"; });
    pool.sort(function (a, b) { return b.hp - a.hp; });
    const n = Math.min(3, pool.length);
    for (let i = 0; i < n; i += 1) pool[i].bounty = true;
    bountySlots = 3 - n;
  }

  function edgePoint() {
    const t = rng();
    if (t < 0.25) return { x: 48 + rng() * (W - 96), y: 40 };
    if (t < 0.5) return { x: W - 40, y: 48 + rng() * (H - 96) };
    if (t < 0.75) return { x: 48 + rng() * (W - 96), y: H - 40 };
    return { x: 40, y: 48 + rng() * (H - 96) };
  }

  function spawnBoss() {
    const b = makeEnemy("boss", W * 0.5, 160);
    enemies.push(b);
    announce = "执行官·零 · 降临";
    announceT = 2.4;
    shake = 9;
    flash = 0.35;
    flashColor = "rgba(255,77,141,";
    addRing(b.x, b.y, 320, "#ff4d8d", 0.65, 4);
    tone(180, 0.28, "sawtooth", 0.05, 65);
  }

  function updateSpawns(frame) {
    if (wave >= 4) return;
    const planW = WAVES[wave];
    while (spawnIndex < planW.length && frame >= waveStart + planW[spawnIndex].d && enemies.length < 16) {
      const p = edgePoint();
      const e = makeEnemy(planW[spawnIndex].k, p.x, p.y);
      if (bountySlots > 0 && e.kind !== "boss") {
        e.bounty = true;
        bountySlots -= 1;
      }
      enemies.push(e);
      addRing(e.x, e.y, 44, "#ff4d8d", 0.25, 1.5);
      spawnIndex += 1;
    }
    const adds = enemies.some(function (e) { return !e.dead && e.kind !== "boss"; });
    if (spawnIndex >= planW.length && !adds) {
      if (!between) between = frame + 55;
      if (frame >= between) {
        between = 0;
        if (wave < 3) {
          wave += 1;
          spawnIndex = 0;
          waveStart = frame;
          announce = "波次 " + wave;
          announceT = 1.6;
          player.shield = Math.min(player.maxShield, player.shield + 12);
          tone(540, 0.12, "sine", 0.03, 820);
        } else {
          wave = 4;
          spawnBoss();
        }
      }
    }
  }

  function fireBullet(x, y, a, speed, damage, team, r, extra) {
    const b = {
      x: x, y: y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      damage: damage,
      team: team,
      r: r,
      life: 1.4,
      bounces: 0,
      maxBounces: (team === "player" && activeHackFor("ricochet")) ? 2 : 1,
      bouncedDmgMul: (team === "player" && activeHackFor("ricochet")) ? 1.6 : (director && director.counterMod ? director.counterMod.bounceBonus : 1.15)
    };
    if (extra) Object.assign(b, extra);
    bullets.push(b);
  }

  function hurtPlayer(amount) {
    if (player.iframe > 0 || player.hp <= 0) return 0;
    let rem = amount;
    if (player.shield > 0) {
      const absorbed = Math.min(player.shield, rem);
      player.shield -= absorbed;
      rem -= absorbed;
      addRing(player.x, player.y, 44, "#5ce1ff", 0.24, 2);
    }
    if (rem > 0) {
      player.hp -= rem;
    }
    player.iframe = 0.65;
    shake = Math.min(11, shake + 6.5);
    flash = Math.max(flash, 0.16);
    flashColor = "rgba(255,77,141,";
    tone(140, 0.09, "sawtooth", 0.05, 60);
    if (player.hp <= 0) {
      player.hp = 0;
      burst(player.x, player.y, "#ff4d8d", 28, 240);
      addRing(player.x, player.y, 180, "#ff4d8d", 0.5, 3);
      lose();
    }
    return amount;
  }

  function damageEnemy(e, rawDamage, hitX, hitY, color, fromPlayer) {
    if (e.dead) return 0;
    if (e.kind === "boss" && e.phaseInvulnT > 0) {
      burst(hitX, hitY, "#ffd36a", 3, 70);
      return 0;
    }
    let dmg = rawDamage;
    let isShatter = false;

    // Player-Agent Combo Synergy: 2.5x Shatter Burst on EMP-marked / stunned target!
    if (fromPlayer && (e.markedT > 0 || e.empStunT > 0)) {
      dmg *= AllyAgent.SHATTER_MULTIPLIER;
      isShatter = true;
      shatterHits += 1;
      e.markedT = Math.max(0, e.markedT - 0.85);
      ally.noteShatterCombo();
      hackCharge = Math.min(100, hackCharge + 9);
      score += 45;
      hitstopT = Math.max(hitstopT, 0.032);
      shake = Math.max(shake, 4.2);
      addRing(e.x, e.y, e.r + 48, "#ffd36a", 0.28, 3);
      burst(hitX, hitY, "#ffd36a", 9, 170);
      tone(860, 0.08, "triangle", 0.04, 1320);
    }
    // EMP Hack sonar weakpoint bonus (+35%)
    if (fromPlayer && activeHackFor("emp")) {
      dmg *= 1.35;
    }
    // Bounty Hack vulnerability (+50%)
    if (fromPlayer && e.bounty && activeHackFor("bounty")) {
      dmg *= 1.5;
    }

    dmg = Math.round(dmg);
    // Boss Energy Shield mitigation (until Ally EMP shatters it!)
    if (e.kind === "boss" && e.shield > 0) {
      const shieldDmg = Math.max(2, Math.round(dmg * (isShatter ? 1.5 : 0.45)));
      e.shield = Math.max(0, e.shield - shieldDmg);
      e.hitFlash = 0.06;
      burst(hitX, hitY, "#5ce1ff", 4, 100);
      if (e.shield <= 0) {
        shatterBossShield(e);
      }
      return shieldDmg;
    }

    e.hp -= dmg;
    e.hitFlash = 0.08;

    // Directional knockback impulse
    const kdx = e.x - hitX;
    const kdy = e.y - hitY;
    const klen = Math.hypot(kdx, kdy) || 1;
    const kbForce = (135 / (e.mass || 1)) * (activeRule === "gravity" ? 1.5 : 1) * (isShatter ? 1.35 : 1);
    e.vx += (kdx / klen) * kbForce;
    e.vy += (kdy / klen) * kbForce;

    if (isShatter) {
      floatText(e.x, e.y - e.r - 8, "碎盾 2.5x! " + dmg, "#ffd36a", true);
    } else {
      burst(hitX, hitY, color || "#5ce1ff", 3, 90);
    }

    if (e.hp <= 0) {
      killEnemy(e);
    } else {
      ally.sync = Math.min(100, ally.sync + (fromPlayer ? 1.5 : 0.8));
      if (e.kind === "boss") checkBossPhases(e);
    }
    return dmg;
  }

  function shatterBossShield(boss) {
    boss.shield = 0;
    boss.shieldCd = 11.5;
    boss.empStunT = 3.2;
    boss.markedT = 5.0;
    hitstopT = 0.048;
    shake = Math.max(shake, 8.5);
    flash = 0.3;
    flashColor = "rgba(197,138,255,";
    addRing(boss.x, boss.y, 240, "#c58aff", 0.5, 4);
    addRing(boss.x, boss.y, 160, "#ffd36a", 0.38, 3);
    burst(boss.x, boss.y, "#c58aff", 28, 260);
    bannerText = "⚡ 协同体 EMP 击穿护盾！全火力 2.5x 碎盾爆发！";
    bannerT = 2.1;
    floatText(boss.x, boss.y - boss.r - 18, "护盾击碎 · 2.5x 易伤!", "#ffd36a", true);
    tone(980, 0.18, "sawtooth", 0.05, 220);
  }

  function checkBossPhases(boss) {
    const ratio = boss.hp / boss.maxHp;
    if (boss.bossPhase === 1 && ratio <= 0.72) {
      boss.bossPhase = 2;
      boss.shield = boss.maxShield;
      boss.phaseInvulnT = 0.75;
      hitstopT = 0.045;
      shake = 9;
      flash = 0.32;
      flashColor = "rgba(197,138,255,";
      addRing(boss.x, boss.y, 300, "#5ce1ff", 0.6, 4);
      bannerText = "执行官·零 · 二阶段：力场护盾启动！协同体 EMP 破盾触发 2.5x 爆发";
      bannerT = 2.4;
      announce = "阶段 II · 力场护盾";
      announceT = 1.6;
      tone(220, 0.24, "sawtooth", 0.05, 620);
    } else if (boss.bossPhase === 2 && ratio <= 0.36) {
      boss.bossPhase = 3;
      boss.shield = Math.round(boss.maxShield * 0.75);
      boss.phaseInvulnT = 0.75;
      hitstopT = 0.05;
      shake = 10;
      flash = 0.35;
      flashColor = "rgba(255,77,141,";
      addRing(boss.x, boss.y, 340, "#ff4d8d", 0.65, 4.5);
      bannerText = "执行官·零 · 三阶段：裂隙过载！注意全向弹幕";
      bannerT = 2.4;
      announce = "阶段 III · 裂隙过载";
      announceT = 1.6;
      tone(160, 0.28, "sawtooth", 0.06, 80);
    }
  }

  function killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    kills += 1;
    const base = { chaser: 100, shooter: 150, brute: 260, boss: 3000 }[e.kind] || 80;
    const bountyMul = e.bounty ? (director && director.counterMod ? director.counterMod.bountyMul : 3) : 1;
    const comboUsed = combo;
    const pts = Math.round(base * bountyMul * comboUsed);
    comboShown = comboUsed;
    combo = comboT > 0 ? Math.min(8, combo + 1) : 1;
    comboT = 1.6;
    score += pts;
    hackCharge = Math.min(100, hackCharge + (e.bounty ? 16 : 7));

    if (e.bounty && activeHackFor("bounty")) {
      player.shield = Math.min(player.maxShield, player.shield + 18);
    }
    if (e.kind === "brute" || e.kind === "boss") {
      hitstopT = Math.max(hitstopT, e.kind === "boss" ? 0.065 : 0.036);
      shake = Math.max(shake, e.kind === "boss" ? 11 : 5);
    }
    floatText(e.x, e.y - 12, (e.bounty ? "赏金 +" : "+") + pts, e.bounty ? "#ffd36a" : "#7cffc4", e.kind === "boss" || e.bounty);
    burst(e.x, e.y, e.clone ? "#9be7ff" : e.bounty ? "#ffd36a" : "#ff4d8d", e.kind === "boss" ? 42 : 14, e.kind === "boss" ? 280 : 190);
    addRing(e.x, e.y, e.kind === "boss" ? 280 : e.r * 3.4, e.bounty ? "#ffd36a" : "#ff4d8d", e.kind === "boss" ? 0.65 : 0.3, e.kind === "boss" ? 4 : 2);
    tone(e.kind === "boss" ? 90 : 240, 0.12, "triangle", 0.04, 70);
    if ((e.bounty || e.kind === "brute") && rng() < 0.85) {
      pickups.push({ x: e.x, y: e.y, kind: "heal", life: 9.5 });
    } else if (rng() < 0.2) {
      pickups.push({ x: e.x, y: e.y, kind: "heal", life: 9.5 });
    }
    ally.sync = Math.min(100, ally.sync + (e.kind === "boss" ? 0 : 8));
    if (e.kind === "boss") win();
  }

  function lose() {
    lastWin = false;
    if (phase === "replay") {
      phase = "replay_done";
      openEnd(false);
      return;
    }
    phase = "defeat";
    openEnd(false);
  }

  function win() {
    lastWin = true;
    if (phase === "replay") {
      phase = "replay_done";
      openEnd(true);
      return;
    }
    phase = "victory";
    openEnd(true);
  }

  function openEnd(victory) {
    el.end.hidden = false;
    el.title.hidden = true;
    el.hud.hidden = false;
    el.endKicker.textContent = victory ? "协议通关 · 执行官解体" : "链路断开";
    el.endTitle.textContent = victory ? "裂隙闭合" : "信号中断";
    const pub = director ? director.publicState() : null;
    const archName = pub && pub.archetype ? pub.archetype.name : "游击风筝手";
    el.endCopy.textContent = (victory ? "执行官·零已被击毁，AI导演协议全面解除。" : "机体停机，遥测已归档。") + " 即时回放将用同一随机种子重演整局输入。";
    if (el.endStats) {
      el.endStats.replaceChildren();
      const rows = [
        ["最终得分", String(score)],
        ["AI 行为画像", archName],
        ["反制协议次数", String(pub ? pub.hack.count : 0) + " 次"],
        ["2.5x 碎盾连携", String(shatterHits) + " 次"]
      ];
      for (let i = 0; i < rows.length; i += 1) {
        const box = document.createElement("div");
        box.className = "end-stat";
        const label = document.createTextNode(rows[i][0]);
        const val = document.createElement("b");
        val.textContent = rows[i][1];
        box.appendChild(label);
        box.appendChild(val);
        el.endStats.appendChild(box);
      }
    }
  }

  function steer(e, tx, ty, speed) {
    const dx = tx - e.x;
    const dy = ty - e.y;
    const len = Math.hypot(dx, dy) || 1;
    e.vx += ((dx / len) * speed - e.vx) * 0.085;
    e.vy += ((dy / len) * speed - e.vy) * 0.085;
  }

  function separate(e) {
    for (let i = 0; i < enemies.length; i += 1) {
      const o = enemies[i];
      if (o === e || o.dead) continue;
      let dx = e.x - o.x;
      let dy = e.y - o.y;
      let d = Math.hypot(dx, dy);
      const min = e.r + o.r;
      if (d < min) {
        if (d < 0.001) {
          dx = (e.id % 2 ? 1 : -1);
          dy = (o.id % 2 ? -1 : 1);
          d = Math.SQRT2;
        }
        e.vx += (dx / d) * 18;
        e.vy += (dy / d) * 18;
      }
    }
  }

  function updateEnemy(e, stepDt) {
    e.fireCd -= stepDt;
    e.touchCd = Math.max(0, e.touchCd - stepDt);
    e.hitFlash = Math.max(0, e.hitFlash - stepDt);
    e.markedT = Math.max(0, e.markedT - stepDt);
    e.empStunT = Math.max(0, e.empStunT - stepDt);
    e.slowT = Math.max(0, e.slowT - stepDt);
    e.phaseInvulnT = Math.max(0, e.phaseInvulnT - stepDt);

    const speedMul = (director && director.counterMod ? director.counterMod.enemySpeedMul : 1)
      * (e.empStunT > 0 ? 0.32 : 1)
      * (e.slowT > 0 ? 0.55 : 1)
      * (e.bounty && activeHackFor("bounty") ? 0.65 : 1);

    if (e.kind === "boss") {
      // Boss shield regen in Phase 2/3
      if (e.bossPhase >= 2 && e.shield <= 0) {
        e.shieldCd -= stepDt;
        if (e.shieldCd <= 0) {
          e.shield = Math.round(e.maxShield * (e.bossPhase === 3 ? 0.7 : 0.85));
          addRing(e.x, e.y, 140, "#5ce1ff", 0.4, 3);
          floatText(e.x, e.y - e.r - 14, "力场护盾再生", "#5ce1ff");
        }
      }

      const a0 = Math.atan2(player.y - e.y, player.x - e.x);
      const orbit = director.frame * 0.011;
      const tx = W * 0.5 + Math.cos(orbit) * 230;
      const ty = 195 + Math.sin(orbit * 1.35) * 75;

      if (e.telegraphT > 0) {
        e.telegraphT -= stepDt;
        e.vx *= 0.85;
        e.vy *= 0.85;
        if (e.telegraphT <= 0) {
          if (e.telegraphType === "lunge") {
            e.vx = Math.cos(e.telegraphAngle) * 390;
            e.vy = Math.sin(e.telegraphAngle) * 390;
            e.charge = 0.42;
            tone(190, 0.12, "sawtooth", 0.04, 90);
          } else if (e.telegraphType === "nova") {
            const count = e.bossPhase === 3 ? 16 : 12;
            for (let i = 0; i < count; i += 1) {
              fireBullet(e.x, e.y, orbit + (i / count) * Math.PI * 2, 180, 12, "enemy", 4.5);
            }
            addRing(e.x, e.y, 190, "#ff4d8d", 0.35, 3);
            if (enemies.length < 12) enemies.push(makeEnemy("chaser", clamp(e.x + 56, 50, W - 50), clamp(e.y + 24, 50, H - 50)));
            tone(260, 0.14, "triangle", 0.04, 110);
          }
          e.telegraphType = null;
        }
      } else if (e.charge > 0) {
        e.charge -= stepDt;
        addTrail(e.x, e.y, Math.atan2(e.vy, e.vx), "rgba(255,77,141,0.45)", e.r * 0.72);
      } else {
        if (Math.hypot(player.x - e.x, player.y - e.y) > 290 && rng() < 0.012 && e.empStunT <= 0) {
          e.telegraphT = 0.55;
          e.telegraphType = "lunge";
          e.telegraphAngle = a0;
        } else {
          steer(e, tx, ty, e.speed * speedMul);
        }
        if (e.fireCd <= 0 && e.empStunT <= 0) {
          if (e.bossPhase === 3) {
            e.telegraphT = 0.5;
            e.telegraphType = "nova";
            e.fireCd = 1.65;
          } else {
            const fan = e.bossPhase === 2 ? 5 : 3;
            for (let i = -Math.floor(fan / 2); i <= Math.floor(fan / 2); i += 1) {
              fireBullet(e.x, e.y, a0 + i * 0.17, 245, 11, "enemy", 4.2);
            }
            e.fireCd = e.bossPhase === 2 ? 0.85 : 1.08;
          }
        }
      }
    } else if (e.charge > 0) {
      e.charge -= stepDt;
      addTrail(e.x, e.y, Math.atan2(e.vy, e.vx), "rgba(255,138,61,0.4)", e.r * 0.7);
    } else if (e.kind === "chaser" || e.clone) {
      steer(e, player.x, player.y, e.speed * speedMul);
    } else if (e.kind === "shooter") {
      const d = Math.hypot(player.x - e.x, player.y - e.y);
      const side = Math.sin(director.frame * 0.05 + e.id);
      if (d < 190) steer(e, e.x - (player.x - e.x), e.y - (player.y - e.y), e.speed * speedMul);
      else if (d > 340) steer(e, player.x, player.y, e.speed * speedMul);
      else {
        e.vx += -Math.sin(side) * 8;
        e.vy += Math.cos(side) * 8;
      }
      if (e.fireCd <= 0 && e.empStunT <= 0) {
        e.fireCd = 1.22;
        let a = Math.atan2(player.y - e.y, player.x - e.x);
        if (activeRule === "emp") a += (rng() - 0.5) * 0.5;
        fireBullet(e.x, e.y, a, 250, 10, "enemy", 4);
      }
    } else if (e.kind === "brute") {
      if (e.telegraphT > 0) {
        e.telegraphT -= stepDt;
        e.vx *= 0.82;
        e.vy *= 0.82;
        if (e.telegraphT <= 0) {
          e.vx = Math.cos(e.telegraphAngle) * 330;
          e.vy = Math.sin(e.telegraphAngle) * 330;
          e.charge = 0.36;
          e.fireCd = 2.5;
          e.telegraphType = null;
        }
      } else if (Math.hypot(player.x - e.x, player.y - e.y) < 270 && e.fireCd <= 0 && e.empStunT <= 0) {
        e.telegraphT = 0.38;
        e.telegraphType = "lunge";
        e.telegraphAngle = Math.atan2(player.y - e.y, player.x - e.x);
      } else {
        steer(e, player.x, player.y, e.speed * speedMul);
      }
    }

    if (activeRule === "gravity") {
      const gMul = director && director.counterMod ? director.counterMod.gravityMul : 1;
      e.vy += director.gravitySign * 260 * gMul * (activeHackFor("gravity") ? 1.5 : 1) * stepDt;
    }
    separate(e);
    const sp = Math.hypot(e.vx, e.vy);
    const cap = e.kind === "boss" ? 310 : 245;
    if (sp > cap) {
      e.vx = (e.vx / sp) * cap;
      e.vy = (e.vy / sp) * cap;
    }
    e.x += e.vx * stepDt;
    e.y += e.vy * stepDt;
    e.x = clamp(e.x, e.r, W - e.r);
    e.y = clamp(e.y, e.r, H - e.r);
    if (!e.dead && e.touchCd <= 0 && Math.hypot(e.x - player.x, e.y - player.y) < e.r + 14) {
      const dmg = e.kind === "brute" ? 20 : e.kind === "boss" ? 18 : 11;
      const dealt = hurtPlayer(dmg);
      e.touchCd = 0.58;
      if (dealt) directorNoteDamage += dealt;
    }
  }

  let directorNoteDamage = 0;
  let shotNote = 0;
  let hitNote = 0;

  function simTick() {
    if (phase !== "combat" && phase !== "replay") return;
    if (phase === "replay" && director.frame >= recorded.length) {
      phase = "replay_done";
      openEnd(lastWin);
      return;
    }
    const index = director.frame;
    const inp = phase === "replay" ? recorded[index] : captureInput();
    if (phase === "combat" && recorded.length < MAX_RECORDED_FRAMES) recorded.push(inp);
    if (inp.allyAuto) ally.unlock();
    if (inp.ally) ally.command(inp.ally);

    // Hitstop micro-freeze: scales physics step to 0.08x for 2-3 frames while keeping 60Hz director clock exact!
    let stepDt = DT;
    if (hitstopT > 0) {
      hitstopT = Math.max(0, hitstopT - DT);
      stepDt = DT * 0.08;
    }

    directorNoteDamage = 0;
    shotNote = 0;
    hitNote = 0;
    let dashNote = 0;

    player.fireCd = Math.max(0, player.fireCd - stepDt);
    player.dashCd = Math.max(0, player.dashCd - stepDt);
    player.dashT = Math.max(0, player.dashT - stepDt);
    player.iframe = Math.max(0, player.iframe - stepDt);
    player.muzzleT = Math.max(0, player.muzzleT - DT);
    comboT = Math.max(0, comboT - stepDt);
    if (comboT === 0) {
      combo = 1;
      comboShown = 1;
    }
    hackCharge = Math.min(100, hackCharge + 5.5 * DT);

    if (inp.hack) {
      triggerRuleHack();
    }

    player.angle = Math.atan2(inp.my - player.y, inp.mx - player.x);
    const over = activeRule === "overclock" && inZone(player.x, player.y);
    const gravHacked = activeHackFor("gravity");

    if (inp.dash && player.dashCd <= 0) {
      let dx = inp.ax;
      let dy = inp.ay;
      if (!dx && !dy) {
        dx = Math.cos(player.angle);
        dy = Math.sin(player.angle);
      }
      const len = Math.hypot(dx, dy) || 1;
      player.vx = (dx / len) * 640;
      player.vy = (dy / len) * 640;
      player.dashT = 0.16;
      player.dashCd = 1.0;
      player.iframe = Math.max(player.iframe, 0.18);
      dashNote = 1;
      shake = Math.max(shake, 2.5);
      noise(0.08, 0.04);
      burst(player.x, player.y, "#5ce1ff", 10, 160);
      addRing(player.x, player.y, 58, "#5ce1ff", 0.25, 2);
    }
    if (player.dashT > 0) {
      addTrail(player.x, player.y, player.angle, "rgba(92,225,255,0.5)", 15);
    } else {
      const accel = (over || gravHacked) ? 2450 : 1820;
      if (inp.ax || inp.ay) {
        const len = Math.hypot(inp.ax, inp.ay) || 1;
        player.vx += (inp.ax / len) * accel * stepDt;
        player.vy += (inp.ay / len) * accel * stepDt;
      } else {
        player.vx *= 1 - Math.min(1, 7.5 * stepDt);
        player.vy *= 1 - Math.min(1, 7.5 * stepDt);
      }
    }
    if (activeRule === "gravity" && !gravHacked) {
      const gMul = director && director.counterMod ? director.counterMod.gravityMul : 1;
      player.vy += director.gravitySign * 460 * gMul * stepDt;
    }
    let psp = Math.hypot(player.vx, player.vy);
    const pcap = gravHacked ? 360 : over ? 365 : 278;
    if (psp > pcap && player.dashT <= 0) {
      player.vx = (player.vx / psp) * pcap;
      player.vy = (player.vy / psp) * pcap;
      psp = pcap;
    }
    player.x += player.vx * stepDt;
    player.y += player.vy * stepDt;
    player.x = clamp(player.x, 16, W - 16);
    player.y = clamp(player.y, 16, H - 16);

    if (inp.shoot && player.fireCd <= 0 && player.hp > 0) {
      const overRate = director && director.counterMod ? director.counterMod.overclockRate : 1;
      const interval = over ? (0.068 / Math.max(1, overRate * 0.9)) : 0.11;
      player.fireCd = interval;
      player.muzzleT = 0.05;
      let a = player.angle;
      if (activeRule === "emp" && !activeHackFor("emp")) a += (rng() - 0.5) * 0.18;
      else a += (rng() - 0.5) * 0.035;
      fireBullet(player.x + Math.cos(a) * 18, player.y + Math.sin(a) * 18, a, 760, 14, "player", 3.6);
      shotNote = 1;
      shake = Math.max(shake, 0.55);
      tone(920, 0.04, "square", 0.018, 480);
    }

    if (activeHackFor("overclock")) {
      zone.x = player.x;
      zone.y = player.y;
    } else {
      zone.x = W * 0.5 + Math.sin(director.frame * 0.02) * 300;
      zone.y = H * 0.5 + Math.cos(director.frame * 0.017) * 170;
    }

    const liveEnemies = enemies.filter(function (e) { return !e.dead; });
    const allyOut = ally.update(stepDt, {
      player: player,
      enemies: liveEnemies,
      beacons: beacons,
      bossAlive: liveEnemies.some(function (e) { return e.kind === "boss"; }),
      bounds: { w: W, h: H }
    });

    for (let i = 0; i < allyOut.shots.length; i += 1) {
      const s = allyOut.shots[i];
      bullets.push({
        x: s.x, y: s.y, vx: s.vx, vy: s.vy,
        damage: s.damage, team: "ally", r: s.r,
        life: 1.15, bounces: 0, maxBounces: 1, bouncedDmgMul: 1.15
      });
    }

    // Player-Agent Combo Synergy: EMP Shield-Break & Tactical Mark!
    if (allyOut.empMark) {
      const target = enemies.find(function (e) { return e.id === allyOut.empMark.targetId && !e.dead; });
      if (target) {
        addBeam(ally.x, ally.y, target.x, target.y, "#c58aff", 0.5);
        addRing(target.x, target.y, target.r + 42, "#c58aff", 0.38, 2.5);
        target.markedT = 4.8;
        target.empStunT = Math.max(target.empStunT, 1.3);
        tone(740, 0.1, "sine", 0.035, 1180);
        if (target.kind === "boss" && target.shield > 0) {
          shatterBossShield(target);
        } else {
          floatText(target.x, target.y - target.r - 10, "EMP标记 · 2.5x", "#c58aff");
        }
      }
    }

    if (allyOut.nova) {
      hitstopT = Math.max(hitstopT, 0.042);
      shake = Math.max(shake, 8);
      burst(ally.x, ally.y, "#d9b3ff", 28, 280);
      addRing(ally.x, ally.y, 210, "#c58aff", 0.45, 4);
      noise(0.16, 0.06);
      for (let i = 0; i < enemies.length; i += 1) {
        if (phase !== "combat" && phase !== "replay") break;
        const e = enemies[i];
        if (e.dead) continue;
        if (Math.hypot(e.x - ally.x, e.y - ally.y) < 195) {
          e.markedT = Math.max(e.markedT, 4.0);
          e.empStunT = Math.max(e.empStunT, 2.0);
          if (e.kind === "boss" && e.shield > 0) shatterBossShield(e);
          damageEnemy(e, 48, ally.x, ally.y, "#c58aff", false);
        }
      }
    }
    if (allyOut.hacked) {
      player.hp = Math.min(player.maxHp, player.hp + 24);
      player.shield = Math.min(player.maxShield, player.shield + 20);
      hackCharge = Math.min(100, hackCharge + 45);
      score += 200;
      addRing(allyOut.hacked.x, allyOut.hacked.y, 130, "#7cffc4", 0.42, 3);
      floatText(allyOut.hacked.x, allyOut.hacked.y, "信标骇入 · 护盾+反制充能!", "#7cffc4", true);
      tone(700, 0.12, "sine", 0.04, 1180);
      for (let i = 0; i < enemies.length; i += 1) {
        if (phase !== "combat" && phase !== "replay") break;
        const e = enemies[i];
        if (!e.dead && Math.hypot(e.x - allyOut.hacked.x, e.y - allyOut.hacked.y) < 120) {
          e.empStunT = Math.max(e.empStunT, 1.5);
          damageEnemy(e, 22, allyOut.hacked.x, allyOut.hacked.y, "#5ce1ff", false);
        }
      }
    }
    if (phase !== "combat" && phase !== "replay") return;

    for (let i = 0; i < enemies.length; i += 1) {
      if (phase !== "combat" && phase !== "replay") break;
      if (!enemies[i].dead) updateEnemy(enemies[i], stepDt);
    }
    if (phase !== "combat" && phase !== "replay") return;

    for (let i = bullets.length - 1; i >= 0; i -= 1) {
      const b = bullets[i];
      b.life -= stepDt;
      b.x += b.vx * stepDt;
      b.y += b.vy * stepDt;
      let kill = b.life <= 0;
      if (b.x < b.r || b.x > W - b.r || b.y < b.r || b.y > H - b.r) {
        if (activeRule === "ricochet" && b.bounces < (b.maxBounces || 1)) {
          if (b.x < b.r || b.x > W - b.r) b.vx *= -1;
          if (b.y < b.r || b.y > H - b.r) b.vy *= -1;
          b.x = clamp(b.x, b.r, W - b.r);
          b.y = clamp(b.y, b.r, H - b.r);
          b.bounces += 1;
          b.damage = Math.round(b.damage * (b.bouncedDmgMul || 1.2));
          burst(b.x, b.y, "#ffd36a", 4, 100);
        } else {
          kill = true;
        }
      }
      if (!kill && (b.team === "player" || b.team === "ally")) {
        for (let j = 0; j < enemies.length; j += 1) {
          const e = enemies[j];
          if (e.dead) continue;
          if (Math.hypot(e.x - b.x, e.y - b.y) < e.r + b.r) {
            if (b.team === "player") hitNote += 1;
            damageEnemy(e, b.damage, b.x, b.y, b.team === "ally" ? "#c58aff" : "#5ce1ff", b.team === "player");
            kill = true;
            break;
          }
        }
      } else if (!kill && b.team === "enemy") {
        // Ally Guard Interception Field
        if (ally.alive && allyOut.interceptField && ally.guardBlockCd <= 0 && Math.hypot(ally.x - b.x, ally.y - b.y) < 30 + b.r) {
          ally.guardBlockCd = 1.25;
          ally.sync = Math.min(100, ally.sync + 8);
          addRing(ally.x, ally.y, 44, "#7cffc4", 0.25, 2.5);
          burst(b.x, b.y, "#7cffc4", 6, 120);
          floatText(ally.x, ally.y - 18, "拦截!", "#7cffc4");
          tone(1040, 0.05, "sine", 0.025, 1400);
          kill = true;
        } else if (Math.hypot(player.x - b.x, player.y - b.y) < 14 + b.r) {
          const dealt = hurtPlayer(b.damage);
          if (dealt) directorNoteDamage += dealt;
          kill = true;
        } else if (ally.alive && Math.hypot(ally.x - b.x, ally.y - b.y) < 12 + b.r) {
          ally.hurt(b.damage);
          kill = true;
        }
      }
      if (kill) bullets.splice(i, 1);
      if (phase !== "combat" && phase !== "replay") return;
    }

    for (let i = pickups.length - 1; i >= 0; i -= 1) {
      const p = pickups[i];
      p.life -= stepDt;
      if (Math.hypot(p.x - player.x, p.y - player.y) < 32) {
        player.hp = Math.min(player.maxHp, player.hp + 26);
        player.shield = Math.min(player.maxShield, player.shield + 10);
        floatText(p.x, p.y, "+26 维修", "#7cffc4");
        addRing(p.x, p.y, 40, "#7cffc4", 0.25, 2);
        tone(480, 0.08, "sine", 0.03, 760);
        pickups.splice(i, 1);
      } else if (p.life <= 0) {
        pickups.splice(i, 1);
      }
    }

    if (player.dashT > 0) {
      for (let i = 0; i < enemies.length; i += 1) {
        if (phase !== "combat" && phase !== "replay") break;
        const e = enemies[i];
        if (!e.dead && Math.hypot(e.x - player.x, e.y - player.y) < e.r + 20) {
          damageEnemy(e, 10 * stepDt * 12, player.x, player.y, "#5ce1ff", true);
        }
      }
    }
    if (phase !== "combat" && phase !== "replay") return;

    // Atomic end-of-frame AI Director telemetry tick (accurate shots, hits, damage!)
    let nearest = 420;
    if (enemies.length) {
      nearest = 1e9;
      for (let i = 0; i < enemies.length; i += 1) {
        if (enemies[i].dead) continue;
        nearest = Math.min(nearest, Math.hypot(enemies[i].x - player.x, enemies[i].y - player.y));
      }
      if (nearest === 1e9) nearest = 420;
    }
    const camp = cornerCamp(player.x, player.y);
    const events = director.tick({
      speed: psp,
      camp: camp,
      shot: shotNote,
      hit: hitNote,
      kite: nearest,
      damage: directorNoteDamage,
      dash: dashNote
    });
    for (let i = 0; i < events.length; i += 1) applyRule(events[i]);

    enemies = enemies.filter(function (e) { return !e.dead; });
    updateSpawns(director.frame);

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= DT;
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      p.vx *= 0.94;
      p.vy *= 0.94;
      if (p.life <= 0) particles.splice(i, 1);
    }
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const rg = rings[i];
      rg.life -= DT;
      const t = 1 - Math.max(0, rg.life / rg.maxLife);
      rg.r = 8 + (rg.maxR - 8) * (1 - Math.pow(1 - t, 3));
      if (rg.life <= 0) rings.splice(i, 1);
    }
    for (let i = trails.length - 1; i >= 0; i -= 1) {
      trails[i].life -= DT;
      if (trails[i].life <= 0) trails.splice(i, 1);
    }
    for (let i = beams.length - 1; i >= 0; i -= 1) {
      beams[i].life -= DT;
      if (beams[i].life <= 0) beams.splice(i, 1);
    }
    for (let i = floats.length - 1; i >= 0; i -= 1) {
      floats[i].life -= DT;
      floats[i].y -= 28 * DT;
      if (floats[i].life <= 0) floats.splice(i, 1);
    }
    if (shake > 0) shake = Math.max(0, shake - 22 * DT);
    if (flash > 0) flash = Math.max(0, flash - 1.3 * DT);
    if (announceT > 0) announceT = Math.max(0, announceT - DT);
    if (bannerT > 0) bannerT = Math.max(0, bannerT - DT);
  }

  function cornerCamp(x, y) {
    const corners = [[0, 0], [W, 0], [0, H], [W, H]];
    let best = 1e9;
    for (let i = 0; i < 4; i += 1) {
      best = Math.min(best, Math.hypot(x - corners[i][0], y - corners[i][1]));
    }
    return best < 155 ? 1 : 0;
  }

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, canvas.clientWidth || window.innerWidth || W);
    const ch = Math.max(1, canvas.clientHeight || window.innerHeight || H);
    const scale = Math.max(0.001, Math.min(cw / W, ch / H));
    fit = {
      ox: (cw - W * scale) / 2,
      oy: (ch - H * scale) / 2,
      scale: scale,
      dpr: dpr
    };
    const nextW = Math.max(1, Math.floor(cw * dpr));
    const nextH = Math.max(1, Math.floor(ch * dpr));
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
  }

  function worldFromEvent(ev) {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.max(0.001, fit.scale);
    return {
      x: clamp((ev.clientX - rect.left - fit.ox) / scale, 0, W),
      y: clamp((ev.clientY - rect.top - fit.oy) / scale, 0, H)
    };
  }

  function render() {
    if (canvas.width === 0 || canvas.height === 0) resize();
    const cw = Math.max(1, canvas.clientWidth || window.innerWidth || W);
    const ch = Math.max(1, canvas.clientHeight || window.innerHeight || H);
    ctx.setTransform(fit.dpr, 0, 0, fit.dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // Rich deep cyber backdrop
    const bgGrad = ctx.createRadialGradient(cw * 0.5, ch * 0.44, 40, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.65);
    bgGrad.addColorStop(0, "#0e2036");
    bgGrad.addColorStop(0.55, "#07101d");
    bgGrad.addColorStop(1, "#04060b");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, cw, ch);

    ctx.save();
    ctx.translate(fit.ox, fit.oy);
    ctx.scale(fit.scale, fit.scale);
    const f = director ? director.frame : attractFrame;
    const sx = shake ? Math.sin(f * 1.9) * shake : 0;
    const sy = shake ? Math.cos(f * 1.4) * shake * 0.72 : 0;
    ctx.translate(sx, sy);

    drawGrid(f);

    if (phase === "title") {
      drawTitleAttract(attractFrame);
    } else {
      drawCornerZones();
      if (activeRule === "ricochet") drawWalls();
      if (activeRule === "gravity") drawGravity(f);
      if (activeRule === "overclock") drawZone(f);
      drawBeacons(f);
      drawPickups(f);
      drawTrails();
      drawRings();
      drawBeams();
      for (let i = 0; i < bullets.length; i += 1) drawBullet(bullets[i]);
      for (let i = 0; i < enemies.length; i += 1) drawEnemy(enemies[i], f);
      if (ally) drawAlly(f);
      if (player) drawPlayer(f);
    }

    // Particles
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      const alpha = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = alpha * 0.35;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (activeRule === "emp" && player && phase !== "title") drawFog();

    // Floating combat text
    ctx.textAlign = "center";
    for (let i = 0; i < floats.length; i += 1) {
      const fl = floats[i];
      ctx.globalAlpha = clamp((fl.life / (fl.maxLife || 0.8)) * 1.35, 0, 1);
      ctx.font = fl.big
        ? "700 18px PingFang SC, Microsoft YaHei, sans-serif"
        : "600 14px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillStyle = "rgba(0,0,0,0.65)";
      ctx.fillText(fl.text, fl.x + 1, fl.y + 1);
      ctx.fillStyle = fl.color;
      ctx.fillText(fl.text, fl.x, fl.y);
    }
    ctx.globalAlpha = 1;

    if (announceT > 0 && phase !== "title") {
      ctx.globalAlpha = clamp(announceT, 0, 1);
      ctx.font = "700 44px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillStyle = "rgba(92,225,255,0.28)";
      ctx.fillText(announce, W / 2, H / 2 + 2);
      ctx.fillStyle = "#eaf6ff";
      ctx.fillText(announce, W / 2, H / 2);
      ctx.globalAlpha = 1;
    }
    if (flash > 0) {
      ctx.fillStyle = flashColor + (flash * 0.24).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();

    if (phase === "combat" || phase === "replay" || phase === "victory" || phase === "defeat" || phase === "replay_done") {
      syncDom();
    }
  }

  function drawTitleAttract(f) {
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    const rot = f * 0.006;
    // Outer tactical rift ring
    ctx.strokeStyle = "rgba(92,225,255,0.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 290, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(197,138,255,0.3)";
    ctx.setLineDash([18, 12]);
    ctx.beginPath();
    ctx.arc(0, 0, 235, rot, rot + Math.PI * 1.65);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255,77,141,0.32)";
    ctx.setLineDash([8, 16]);
    ctx.beginPath();
    ctx.arc(0, 0, 345, -rot * 1.3, -rot * 1.3 + Math.PI * 1.4);
    ctx.stroke();
    ctx.setLineDash([]);

    // Orbiting holographic nodes representing Director / Ally / Boss
    const nodes = [
      { a: rot * 2.1, r: 290, color: "#5ce1ff", sz: 7 },
      { a: rot * 2.1 + 2.1, r: 290, color: "#c58aff", sz: 8 },
      { a: rot * 2.1 + 4.2, r: 290, color: "#ff4d8d", sz: 7 },
      { a: -rot * 1.6, r: 235, color: "#ffd36a", sz: 6 },
      { a: -rot * 1.6 + Math.PI, r: 235, color: "#7cffc4", sz: 6 }
    ];
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      const nx = Math.cos(n.a) * n.r;
      const ny = Math.sin(n.a) * n.r;
      ctx.fillStyle = n.color;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(nx, ny, n.sz * 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(nx, ny, n.sz, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawGrid(f) {
    ctx.strokeStyle = "rgba(92,225,255,0.085)";
    ctx.lineWidth = 1;
    const drift = (f * 0.45) % 48;
    for (let x = -48 + drift; x < W; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    // Tactical center crosshair circle
    ctx.strokeStyle = "rgba(92,225,255,0.09)";
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.5, 165, 0, Math.PI * 2);
    ctx.stroke();

    // Arena frame
    const borderCol = activeHackFor(activeRule)
      ? "rgba(124,255,196,0.55)"
      : "rgba(255,77,141,0.3)";
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, W - 16, H - 16);
  }

  function drawCornerZones() {
    if (!player) return;
    const camping = cornerCamp(player.x, player.y);
    if (!camping) return;
    const corners = [[0, 0], [W, 0], [0, H], [W, H]];
    for (let i = 0; i < 4; i += 1) {
      if (Math.hypot(player.x - corners[i][0], player.y - corners[i][1]) < 155) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,211,106,0.4)";
        ctx.fillStyle = "rgba(255,77,141,0.09)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(corners[i][0], corners[i][1], 155, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  function drawWalls() {
    const hacked = activeHackFor("ricochet");
    ctx.save();
    ctx.strokeStyle = hacked ? "rgba(92,225,255,0.95)" : "rgba(255,211,106,0.9)";
    ctx.lineWidth = hacked ? 8 : 6;
    ctx.strokeRect(10, 10, W - 20, H - 20);
    ctx.restore();
  }

  function drawGravity(f) {
    const sign = director.gravitySign;
    const hacked = activeHackFor("gravity");
    ctx.save();
    ctx.strokeStyle = hacked ? "rgba(255,211,106,0.38)" : "rgba(124,255,196,0.34)";
    ctx.lineWidth = 2;
    const shift = ((f * 1.4) % 110) * sign;
    for (let x = 80; x < W; x += 120) {
      for (let y = 70; y < H; y += 110) {
        const yy = ((y + shift) % H + H) % H;
        ctx.beginPath();
        ctx.moveTo(x, yy);
        ctx.lineTo(x, yy + sign * 24);
        ctx.moveTo(x - 6, yy + sign * 16);
        ctx.lineTo(x, yy + sign * 24);
        ctx.lineTo(x + 6, yy + sign * 16);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawZone(f) {
    const hacked = activeHackFor("overclock");
    const r = hacked ? zone.r * 1.85 : zone.r;
    ctx.save();
    ctx.strokeStyle = hacked ? "rgba(124,255,196,0.9)" : "rgba(92,225,255,0.82)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(zone.x, zone.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = hacked ? "rgba(124,255,196,0.10)" : "rgba(92,225,255,0.08)";
    ctx.fill();
    // Radar sweep line inside overclock zone
    const sweep = f * 0.05;
    ctx.strokeStyle = hacked ? "rgba(124,255,196,0.55)" : "rgba(92,225,255,0.45)";
    ctx.beginPath();
    ctx.moveTo(zone.x, zone.y);
    ctx.lineTo(zone.x + Math.cos(sweep) * r, zone.y + Math.sin(sweep) * r);
    ctx.stroke();
    ctx.restore();
  }

  function drawBeacons(f) {
    for (let i = 0; i < beacons.length; i += 1) {
      const b = beacons[i];
      const pulse = 1 + Math.sin(f * 0.08 + i) * 0.14;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.strokeStyle = b.hacked ? "rgba(124,255,196,0.45)" : "rgba(255,77,141,0.35)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 24 * pulse, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = b.hacked ? "#7cffc4" : "#ff4d8d";
      ctx.fillStyle = b.hacked ? "rgba(124,255,196,0.2)" : "rgba(255,77,141,0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(12, 0);
      ctx.lineTo(0, 16);
      ctx.lineTo(-12, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      if (!b.hacked && ally && ally.state === "channel" && Math.hypot(ally.x - b.x, ally.y - b.y) < 42) {
        ctx.strokeStyle = "#5ce1ff";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(ally.channel, 0, 1));
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawPickups(f) {
    for (let i = 0; i < pickups.length; i += 1) {
      const p = pickups[i];
      const glow = 8 + Math.sin(f * 0.14 + i) * 2;
      ctx.fillStyle = "rgba(124,255,196,0.24)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, glow * 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#7cffc4";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawTrails() {
    for (let i = 0; i < trails.length; i += 1) {
      const tr = trails[i];
      ctx.save();
      ctx.globalAlpha = clamp((tr.life / tr.maxLife) * 0.65, 0, 1);
      ctx.translate(tr.x, tr.y);
      ctx.rotate(tr.angle);
      ctx.fillStyle = tr.color;
      ctx.beginPath();
      ctx.moveTo(tr.r, 0);
      ctx.lineTo(-tr.r * 0.75, tr.r * 0.55);
      ctx.lineTo(-tr.r * 0.4, 0);
      ctx.lineTo(-tr.r * 0.75, -tr.r * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function drawRings() {
    for (let i = 0; i < rings.length; i += 1) {
      const rg = rings[i];
      ctx.save();
      ctx.globalAlpha = clamp(rg.life / rg.maxLife, 0, 1);
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = rg.lineWidth;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function drawBeams() {
    for (let i = 0; i < beams.length; i += 1) {
      const bm = beams[i];
      const a = clamp(bm.life / bm.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = a * 0.35;
      ctx.strokeStyle = bm.color;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(bm.x1, bm.y1);
      ctx.lineTo(bm.x2, bm.y2);
      ctx.stroke();
      ctx.globalAlpha = a;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bm.x1, bm.y1);
      ctx.lineTo(bm.x2, bm.y2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function drawBullet(b) {
    const color = b.team === "enemy" ? "#ff4d8d" : b.team === "ally" ? "#d9b3ff" : (b.bounces > 0 ? "#ffd36a" : "#5ce1ff");
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.48;
    ctx.lineWidth = b.r * 1.1;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - b.vx * 0.025, b.y - b.vy * 0.025);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * 1.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawEnemy(e, f) {
    // Telegraph laser / nova warning before attack
    if (e.telegraphT > 0) {
      ctx.save();
      if (e.telegraphType === "lunge") {
        ctx.strokeStyle = "rgba(255,77,141,0.75)";
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(e.x, e.y);
        ctx.lineTo(e.x + Math.cos(e.telegraphAngle) * 340, e.y + Math.sin(e.telegraphAngle) * 340);
        ctx.stroke();
      } else if (e.telegraphType === "nova") {
        ctx.strokeStyle = "rgba(255,211,106,0.75)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r + 36 * (1 - e.telegraphT / 0.55), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(e.x, e.y);

    // Outer ambient glow
    const baseColor = e.hitFlash > 0
      ? "#ffffff"
      : e.clone
        ? "rgba(155,231,255,0.42)"
        : e.kind === "boss"
          ? "#ff3d81"
          : e.kind === "shooter"
            ? "#b06cff"
            : e.kind === "brute"
              ? "#ff8a3d"
              : "#ff4d6a";

    if (!e.clone) {
      ctx.fillStyle = e.kind === "boss" ? "rgba(255,77,141,0.22)" : "rgba(255,77,141,0.12)";
      ctx.beginPath();
      ctx.arc(0, 0, e.r * 1.42, 0, Math.PI * 2);
      ctx.fill();
    }

    // Boss rotating armor plates
    if (e.kind === "boss") {
      ctx.save();
      ctx.rotate(f * 0.025);
      ctx.strokeStyle = e.bossPhase === 3 ? "#ffd36a" : "rgba(255,77,141,0.85)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const a = (Math.PI * 2 * i) / 8;
        ctx.moveTo(Math.cos(a) * (e.r + 6), Math.sin(a) * (e.r + 6));
        ctx.lineTo(Math.cos(a + 0.35) * (e.r + 12), Math.sin(a + 0.35) * (e.r + 12));
      }
      ctx.stroke();
      ctx.restore();
    }

    const faceAngle = Math.atan2(player.y - e.y, player.x - e.x) + Math.PI / 2;
    if (e.kind === "chaser" || e.clone) ctx.rotate(faceAngle);

    ctx.fillStyle = baseColor;
    ctx.strokeStyle = e.bounty ? "#ffd36a" : (e.markedT > 0 ? "#c58aff" : "rgba(255,255,255,0.5)");
    ctx.lineWidth = e.bounty || e.markedT > 0 ? 2.6 : 1.3;
    ctx.beginPath();
    if (e.kind === "shooter") {
      ctx.moveTo(0, -e.r);
      ctx.lineTo(e.r, 0);
      ctx.lineTo(0, e.r);
      ctx.lineTo(-e.r, 0);
    } else if (e.kind === "brute" || e.kind === "boss") {
      const n = e.kind === "boss" ? 8 : 6;
      for (let i = 0; i < n; i += 1) {
        const a = (Math.PI * 2 * i) / n - Math.PI / 2;
        const px = Math.cos(a) * e.r;
        const py = Math.sin(a) * e.r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    } else {
      ctx.moveTo(0, -e.r);
      ctx.lineTo(e.r * 0.85, e.r * 0.78);
      ctx.lineTo(0, e.r * 0.45);
      ctx.lineTo(-e.r * 0.85, e.r * 0.78);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner bright core
    if (!e.clone) {
      ctx.fillStyle = e.empStunT > 0 ? "#c58aff" : "#ffffff";
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(3, e.r * 0.25), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // Boss Energy Shield Hex Dome
    if (e.kind === "boss" && e.shield > 0) {
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.rotate(-f * 0.02);
      ctx.strokeStyle = "#5ce1ff";
      ctx.fillStyle = "rgba(92,225,255,0.14)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i < 6; i += 1) {
        const a = (Math.PI * 2 * i) / 6;
        const px = Math.cos(a) * (e.r + 18);
        const py = Math.sin(a) * (e.r + 18);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Bounty Gold Target Ring
    if (e.bounty) {
      ctx.save();
      ctx.strokeStyle = "#ffd36a";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r + 8, f * 0.04, f * 0.04 + Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Ally EMP 2.5x Shatter Reticle + Micro Tag
    if (e.markedT > 0 || e.empStunT > 0) {
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.rotate(f * 0.07);
      ctx.strokeStyle = "#ffd36a";
      ctx.lineWidth = 2;
      const rr = e.r + 11;
      ctx.beginPath();
      ctx.moveTo(0, -rr);
      ctx.lineTo(rr, 0);
      ctx.lineTo(0, rr);
      ctx.lineTo(-rr, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.font = "700 11px ui-monospace, PingFang SC, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffd36a";
      ctx.fillText("EMP 2.5x", e.x, e.y - e.r - 14);
      ctx.restore();
    } else if (activeHackFor("emp") && !e.clone) {
      ctx.save();
      ctx.strokeStyle = "rgba(255,211,106,0.75)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Micro HP bar for damaged non-boss enemies
    if (e.kind !== "boss" && e.hp < e.maxHp) {
      const ratio = clamp(e.hp / e.maxHp, 0, 1);
      const bw = Math.max(24, e.r * 1.6);
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(e.x - bw / 2, e.y + e.r + 5, bw, 3.5);
      ctx.fillStyle = e.bounty ? "#ffd36a" : "#ff4d8d";
      ctx.fillRect(e.x - bw / 2, e.y + e.r + 5, bw * ratio, 3.5);
    }
  }

  function drawPlayer(f) {
    ctx.save();
    ctx.translate(player.x, player.y);

    // Subtle laser aim sightline
    ctx.strokeStyle = "rgba(92,225,255,0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(player.angle) * 140, Math.sin(player.angle) * 140);
    ctx.stroke();

    // Soft aura
    ctx.fillStyle = activeHackFor(activeRule) ? "rgba(124,255,196,0.22)" : "rgba(92,225,255,0.18)";
    ctx.beginPath();
    ctx.arc(0, 0, 23, 0, Math.PI * 2);
    ctx.fill();

    // Shield ring when shield > 0
    if (player.shield > 0) {
      ctx.strokeStyle = "rgba(197,138,255,0.75)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 25, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (player.shield / player.maxShield));
      ctx.stroke();
    }

    ctx.rotate(player.angle);
    // Muzzle flash
    if (player.muzzleT > 0) {
      ctx.fillStyle = "#ffd36a";
      ctx.beginPath();
      ctx.arc(20, 0, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // Engine thruster glow
    ctx.fillStyle = "rgba(92,225,255,0.75)";
    ctx.beginPath();
    ctx.moveTo(-10, 4);
    ctx.lineTo(-18 - Math.sin(f * 0.6) * 3, 0);
    ctx.lineTo(-10, -4);
    ctx.closePath();
    ctx.fill();

    // Ship chassis
    ctx.fillStyle = player.iframe > 0 ? "rgba(255,255,255,0.9)" : "#eaf6ff";
    ctx.strokeStyle = "#5ce1ff";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(-12, 10);
    ctx.lineTo(-7, 0);
    ctx.lineTo(-12, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#5ce1ff";
    ctx.beginPath();
    ctx.arc(1, 0, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawAlly(f) {
    ctx.save();
    if (!ally.alive) ctx.globalAlpha = 0.35;

    // Subtle tactical link tether to player when guarding
    if (ally.alive && ally.mode === "guard" && player) {
      ctx.strokeStyle = "rgba(124,255,196,0.22)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(player.x, player.y);
      ctx.lineTo(ally.x, ally.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Subtle link to EMP-marked target
    if (ally.alive && ally.markedTargetId) {
      const m = enemies.find(function (e) { return e.id === ally.markedTargetId && !e.dead && e.markedT > 0; });
      if (m) {
        ctx.strokeStyle = "rgba(197,138,255,0.34)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(ally.x, ally.y);
        ctx.lineTo(m.x, m.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    ctx.translate(ally.x, ally.y);

    // Guard interception field aura
    if (ally.alive && ally.mode === "guard" && ally.guardBlockCd <= 0) {
      ctx.strokeStyle = "rgba(124,255,196,0.45)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Rotating outer sensor ring
    ctx.save();
    ctx.rotate(f * 0.05);
    ctx.strokeStyle = "rgba(197,138,255,0.65)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = "#e4c4ff";
    ctx.fillStyle = "rgba(176,108,255,0.88)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI * 2 * i) / 6;
      const px = Math.cos(a) * 12;
      const py = Math.sin(a) * 12;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner core
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Diegetic mode pill above Ally drone
    ctx.font = "600 10px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#d9b3ff";
    ctx.fillText(AllyAgent.MODE_NAME[ally.mode] || "护卫", 0, -22);

    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawFog() {
    if (activeHackFor("emp")) return; // Sonar Hack clears EMP fog!
    ctx.save();
    ctx.fillStyle = "rgba(3,6,14,0.8)";
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.arc(player.x, player.y, 240, 0, Math.PI * 2, true);
    if (ally && ally.alive) {
      ctx.arc(ally.x, ally.y, 130, 0, Math.PI * 2, true);
    }
    ctx.fill("evenodd");
    ctx.restore();
  }

  const STATE_NAME = {
    approach: "接近",
    engage: "交火",
    retreat: "回撤",
    channel: "骇入",
    ult: "超载",
    rebuild: "重组"
  };

  function syncDom() {
    const pub = director.publicState();
    const ap = ally.publicState();
    el.wave.textContent = phase === "replay" ? "回放" : wave >= 4 ? "执行官·零" : "波次 " + wave;
    el.score.textContent = String(score);
    if (el.combo) {
      el.combo.hidden = comboShown <= 1;
      el.combo.textContent = "×" + comboShown;
    }

    const hacked = pub.hack && pub.hack.active;
    el.rule.textContent = hacked
      ? "⚡ 反制：" + pub.hack.effectName + " (" + pub.hack.remainingSec.toFixed(1) + "s)"
      : "规则：" + (pub.pendingName ? pub.pendingName + " 预载" : pub.ruleName);
    el.rule.classList.toggle("hacked", hacked);
    if (el.ruleProg) {
      el.ruleProg.style.width = Math.round(pub.cycleProgress * 100) + "%";
    }

    // Rule Hack button state
    if (el.btnHack && el.hackLabel) {
      const canHijack = Boolean(pub.pending && hackCharge >= 100);
      const canInvert = Boolean(pub.rule && hackCharge >= 100);
      el.btnHack.classList.toggle("hijack", canHijack);
      el.btnHack.classList.toggle("ready", !canHijack && canInvert);
      if (canHijack) el.hackLabel.textContent = "⚡ 完美劫持 [E]";
      else if (hacked) el.hackLabel.textContent = "⚡ 反制生效 " + pub.hack.remainingSec.toFixed(1) + "s";
      else if (canInvert) el.hackLabel.textContent = "⚡ 反制协议 [E]";
      else el.hackLabel.textContent = "⚡ 反制 [E] " + Math.floor(hackCharge) + "%";
    }

    // Player HP & Shield
    const ratio = clamp(player.hp / player.maxHp, 0, 1);
    el.hp.style.width = (ratio * 100).toFixed(1) + "%";
    el.hpLabel.textContent = "机体 " + Math.ceil(player.hp) + "/" + player.maxHp;
    if (el.shield && el.shieldLabel) {
      const sRatio = clamp(player.shield / player.maxShield, 0, 1);
      el.shield.style.width = (sRatio * 100).toFixed(1) + "%";
      el.shieldLabel.textContent = "护盾 " + Math.ceil(player.shield);
    }

    // Boss HUD bar
    const boss = enemies.find(function (e) { return e.kind === "boss" && !e.dead; });
    if (el.bossbar) {
      el.bossbar.hidden = !boss;
      if (boss) {
        const roman = boss.bossPhase === 3 ? "阶段 III · 裂隙过载" : boss.bossPhase === 2 ? "阶段 II · 力场护盾" : "阶段 I · 协议巡检";
        el.bossName.textContent = "执行官·零 · " + roman;
        el.bossHpFill.style.width = (clamp(boss.hp / boss.maxHp, 0, 1) * 100).toFixed(1) + "%";
        const hasShield = boss.shield > 0;
        el.bossShieldWrap.hidden = !hasShield;
        if (hasShield) {
          el.bossShieldFill.style.width = (clamp(boss.shield / boss.maxShield, 0, 1) * 100).toFixed(1) + "%";
          el.bossShieldHint.textContent = "力场护盾中 · 协同体EMP破盾 → 2.5x碎盾!";
        } else if (boss.markedT > 0 || boss.empStunT > 0) {
          el.bossShieldHint.textContent = "⚡ 护盾已击碎 · 2.5x 碎盾窗口!";
        } else {
          el.bossShieldHint.textContent = "HP " + Math.ceil(boss.hp) + " / " + boss.maxHp;
        }
      }
    }

    el.banner.hidden = bannerT <= 0;
    el.banner.textContent = bannerText;

    // AI Director Archetype Radar + Counter Modifier + Telemetry
    if (el.dirTimer) el.dirTimer.textContent = pub.secondsLeft.toFixed(1) + "s";
    if (el.dirThreat) el.dirThreat.textContent = "警觉 Lv." + pub.threatLevel;
    if (pub.archetype && el.archDominant) {
      el.archDominant.textContent = "画像：" + pub.archetype.name + " " + Math.round(pub.archetype.dominantScore * 100) + "%";
      const order = AIDirector.ARCHETYPE_ORDER;
      for (let i = 0; i < order.length; i += 1) {
        const k = order[i];
        const node = archBarNodes[k];
        if (!node) continue;
        const pct = Math.round((pub.archetype.scores[k] || 0) * 100);
        node.row.classList.toggle("top", pub.archetype.id === k);
        node.fill.style.width = pct + "%";
        node.val.textContent = pct + "%";
      }
    }
    if (el.counterChip) {
      if (hacked) {
        el.counterChip.hidden = false;
        el.counterChip.classList.add("hacked");
        el.counterChip.textContent = "⚡ 玩家反制：" + pub.hack.effectName + " · " + pub.hack.desc;
      } else if (pub.counterMod) {
        el.counterChip.hidden = false;
        el.counterChip.classList.remove("hacked");
        el.counterChip.textContent = "自适应变体：" + pub.counterMod.label + " · " + pub.counterMod.detail;
      } else {
        el.counterChip.hidden = true;
      }
    }

    const tel = pub.telemetry;
    el.telSpeed.textContent = "均速 " + Math.round(tel.speed);
    el.telCamp.textContent = "贴角 " + Math.round(tel.camp * 100) + "%";
    el.telAcc.textContent = "命中 " + Math.round(tel.accuracy * 100) + "%";
    el.telKite.textContent = "拉扯 " + Math.round(tel.kite);
    el.telDmg.textContent = "承伤 " + Math.round(tel.damage);
    el.telFrame.textContent = "帧 " + pub.frame;

    // Only rebuild #log DOM when a new log entry is actually added (zero GC churn at 60fps!)
    if (pub.logVersion !== lastLogVersion) {
      lastLogVersion = pub.logVersion;
      el.log.replaceChildren();
      for (let i = 0; i < pub.log.length; i += 1) {
        const li = document.createElement("li");
        li.textContent = pub.log[i].text;
        el.log.appendChild(li);
      }
    }

    // Ally Agent Reasoning Card (Goal -> Belief -> Utility -> Action)
    el.allyState.textContent = (ap.lock ? "指令 · " : "自主 · ") + ap.modeName + " · " + (STATE_NAME[ap.state] || ap.state);
    el.allyReason.textContent = ap.reason;
    const confPct = Math.round(ap.confidence * 100);
    const syncPct = Math.round(ap.sync);
    el.conf.style.width = confPct + "%";
    if (el.confVal) el.confVal.textContent = confPct + "%";
    el.sync.style.width = syncPct + "%";
    if (el.syncVal) el.syncVal.textContent = syncPct + "%";
    if (el.btnAllyAuto) el.btnAllyAuto.classList.toggle("on", !ap.lock);

    if (ap.reasoning) {
      if (el.allyGoal) el.allyGoal.textContent = ap.reasoning.goal;
      if (el.allyBelief) el.allyBelief.textContent = ap.reasoning.beliefText;
      if (el.allyAction) el.allyAction.textContent = ap.reasoning.action;
      if (el.allyCombo) {
        el.allyCombo.textContent = ap.reasoning.comboStatus;
        el.allyCombo.classList.toggle("hot", ap.reasoning.comboStatus.indexOf("2.5x") !== -1 || ap.reasoning.comboStatus.indexOf("护盾") !== -1);
      }
      const utils = ap.reasoning.utilities || [];
      for (let i = 0; i < utils.length; i += 1) {
        const u = utils[i];
        const node = utilBarNodes[u.mode];
        if (!node) continue;
        node.row.classList.toggle("top", Boolean(u.active));
        node.fill.style.width = clamp(u.pct, 4, 100) + "%";
        node.val.textContent = u.pct + "%";
      }
    }

    for (let i = 0; i < modeButtons.length; i += 1) {
      const btn = modeButtons[i];
      const n = Number(btn.getAttribute("data-ally"));
      const mode = AllyAgent.MODES[n];
      btn.classList.toggle("on", ap.mode === mode);
    }
  }

  function begin(seed) {
    armAudio();
    reset(seed == null ? (Date.now() % 1000000000) : seed);
    phase = "combat";
    override = false;
    loopLive = true;
    el.title.hidden = true;
    el.end.hidden = true;
    el.hud.hidden = false;
    tone(440, 0.08, "sine", 0.03, 880);
  }

  function startReplay() {
    if (!recorded.length) return;
    const log = recorded.slice();
    const seed = runSeed;
    const winFlag = lastWin;
    reset(seed);
    recorded = log;
    lastWin = winFlag;
    phase = "replay";
    loopLive = true;
    override = true;
    el.end.hidden = true;
    el.hud.hidden = false;
    el.title.hidden = true;
  }

  function loop(ts) {
    if (!lastTs) lastTs = ts;
    const delta = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    if (phase === "title") {
      attractFrame += 1;
    } else if (loopLive && (phase === "combat" || phase === "replay")) {
      acc += delta;
      let guard = 0;
      while (acc >= DT && guard < 5) {
        simTick();
        acc -= DT;
        guard += 1;
      }
    }
    render();
    requestAnimationFrame(loop);
  }

  function onKey(e, down) {
    const map = {
      KeyW: "up", ArrowUp: "up",
      KeyS: "down", ArrowDown: "down",
      KeyA: "left", ArrowLeft: "left",
      KeyD: "right", ArrowRight: "right"
    };
    if (map[e.code]) {
      keys[map[e.code]] = down;
      e.preventDefault();
    }
    if (e.code === "Space") {
      e.preventDefault();
      if (down && phase === "title") begin();
      else if (down) dashEdge = true;
    }
    if (down && (e.code === "Enter") && phase === "title") begin();
    if (down && (e.code === "KeyE" || e.code === "KeyQ") && (phase === "combat" || phase === "replay")) {
      hackEdge = true;
    }
    if (down && (e.code === "Digit0" || e.code === "Numpad0") && (phase === "combat" || phase === "replay")) {
      allyAutoEdge = true;
    }
    const allyKeys = { Digit1: 1, Digit2: 2, Digit3: 3, Digit4: 4, Numpad1: 1, Numpad2: 2, Numpad3: 3, Numpad4: 4 };
    if (down && allyKeys[e.code] && (phase === "combat" || phase === "replay")) {
      allyEdge = allyKeys[e.code];
    }
  }

  window.addEventListener("keydown", function (e) { onKey(e, true); });
  window.addEventListener("keyup", function (e) { onKey(e, false); });
  window.addEventListener("blur", function () {
    keys.up = keys.down = keys.left = keys.right = false;
    pointer.down = false;
  });
  canvas.addEventListener("mousemove", function (e) {
    const p = worldFromEvent(e);
    pointer.x = p.x;
    pointer.y = p.y;
  });
  canvas.addEventListener("mousedown", function (e) {
    const p = worldFromEvent(e);
    pointer.x = p.x;
    pointer.y = p.y;
    if (e.button === 2) {
      if (phase === "combat") hackEdge = true;
      return;
    }
    pointer.down = true;
    if (phase === "title") begin();
  });
  canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  window.addEventListener("mouseup", function () { pointer.down = false; });

  document.getElementById("btn-start").addEventListener("click", function () { begin(); });
  document.getElementById("btn-again").addEventListener("click", function () { begin(); });
  document.getElementById("btn-replay").addEventListener("click", function () { startReplay(); });
  if (el.btnHack) {
    el.btnHack.addEventListener("click", function () {
      if (phase === "combat") {
        if (override) held.hack = true;
        else hackEdge = true;
      }
    });
  }
  if (el.btnAllyAuto) {
    el.btnAllyAuto.addEventListener("click", function () {
      if (ally) ally.unlock();
      render();
    });
  }
  modeButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      const n = Number(btn.getAttribute("data-ally"));
      if (override) held.ally = n;
      else allyEdge = n;
    });
  });

  window.addEventListener("resize", resize);
  resize();
  probeBackend();

  function getState() {
    const boss = enemies.find(function (e) { return e.kind === "boss" && !e.dead; }) || null;
    const live = enemies.filter(function (e) { return !e.dead; });
    return {
      version: "1.2.0",
      phase: phase,
      frame: director ? director.frame : 0,
      seed: runSeed,
      wave: wave,
      score: score,
      combo: comboShown,
      kills: kills,
      shatterHits: shatterHits,
      hackCharge: hackCharge,
      rule: director ? director.current : null,
      player: player ? {
        x: player.x, y: player.y, hp: player.hp, maxHp: player.maxHp,
        shield: player.shield, maxShield: player.maxShield,
        angle: player.angle, dashCd: player.dashCd, iframe: player.iframe
      } : null,
      ally: ally ? ally.publicState() : null,
      director: director ? director.publicState() : null,
      enemyCount: live.length,
      enemies: live.map(function (e) {
        return { id: e.id, kind: e.kind, x: e.x, y: e.y, hp: e.hp, shield: e.shield, markedT: e.markedT, bounty: e.bounty };
      }),
      boss: boss ? {
        hp: boss.hp, maxHp: boss.maxHp, shield: boss.shield, maxShield: boss.maxShield,
        phase: boss.bossPhase, x: boss.x, y: boss.y, markedT: boss.markedT
      } : null,
      bulletCount: bullets.length,
      beaconsHacked: beacons.filter(function (b) { return b.hacked; }).length,
      recorded: recorded.length
    };
  }

  window.__RULERIFT_TEST__ = {
    version: "1.2.0",
    dt: DT,
    world: { w: W, h: H },
    rules: Object.keys(AIDirector.RULES),
    start: function (opts) {
      opts = opts || {};
      reset(opts.seed == null ? 1 : opts.seed);
      phase = opts.skipTitle ? "combat" : "title";
      if (opts.manual) {
        loopLive = false;
        override = true;
      } else {
        loopLive = true;
        override = false;
      }
      el.title.hidden = phase !== "title";
      el.end.hidden = true;
      el.hud.hidden = phase === "title";
      render();
      return getState();
    },
    step: function (n) {
      const count = n == null ? 1 : n;
      for (let i = 0; i < count; i += 1) simTick();
      render();
      return getState();
    },
    setInput: function (p) {
      override = true;
      if (!p) return getState();
      if (p.ax != null) held.ax = p.ax;
      if (p.ay != null) held.ay = p.ay;
      if (p.mouseX != null) held.mx = p.mouseX;
      if (p.mouseY != null) held.my = p.mouseY;
      if (p.shoot != null) held.shoot = !!p.shoot;
      if (p.dash) held.dash = true;
      if (p.ally) held.ally = p.ally;
      if (p.hack) held.hack = true;
      return getState();
    },
    commandAlly: function (n) {
      if (ally) ally.command(n);
      render();
      return getState();
    },
    forceRule: function (id) {
      if (!director) return getState();
      const ev = director.force(id);
      if (ev) applyRule(ev);
      render();
      return getState();
    },
    hackRule: function () {
      const res = triggerRuleHack();
      render();
      return { result: res, state: getState() };
    },
    pause: function () { loopLive = false; },
    resume: function () { loopLive = true; },
    replay: function () {
      startReplay();
      render();
      return getState();
    },
    getState: getState
  };

  reset(1);
  phase = "title";
  requestAnimationFrame(loop);
})();
