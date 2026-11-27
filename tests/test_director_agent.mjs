/**
 * Node unit tests for RuleRift AI Director (telemetry, 4-archetype classifier,
 * adaptive counter-rule synthesis, Rule Hack Hijack/Invert) and Ally Agent
 * (Goal -> Belief -> Utility -> Action reasoning card & EMP 2.5x shatter mark).
 * Loads the browser IIFEs in a vm so web/ stays pure browser JS.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../web");

function loadModules() {
  const sandbox = {
    console,
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    Date
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const name of ["ai_director.js", "ally_agent.js"]) {
    const file = path.join(webDir, name);
    vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  }
  assert.equal(typeof sandbox.AIDirector, "function");
  assert.equal(typeof sandbox.AllyAgent, "function");
  return sandbox;
}

function sequenceRng(values) {
  let i = 0;
  return function () {
    const v = values[Math.min(i, values.length - 1)];
    i += 1;
    return v;
  };
}

function sample(partial) {
  return {
    speed: 0,
    camp: false,
    shot: false,
    hit: false,
    kite: 0,
    damage: 0,
    ...partial
  };
}

function enemy(partial) {
  return {
    id: "e1",
    x: 640,
    y: 200,
    kind: "drone",
    vx: 0,
    vy: 0,
    ...partial
  };
}

function field(partial) {
  partial = partial || {};
  const base = {
    player: { x: 400, y: 300, hp: 100, maxHp: 100 },
    enemies: [],
    beacons: [],
    bounds: { w: 1280, h: 720 },
    bossAlive: false
  };
  return { ...base, ...partial, player: { ...base.player, ...(partial.player || {}) } };
}

const { AIDirector, AllyAgent } = loadModules();

test("telemetry buckets record speed, camping, accuracy, kite distance, and damage", () => {
  const director = new AIDirector(sequenceRng([0]));
  for (let i = 0; i < 10; i += 1) {
    director.note(sample({
      speed: i < 6 ? 40 : 80,
      camp: i < 4,
      shot: true,
      hit: i < 7,
      kite: 120 + i,
      damage: 1.5
    }));
  }
  const tel = director.aggregate();
  assert.equal(tel.samples, 10);
  assert.equal(tel.speed, (40 * 6 + 80 * 4) / 10);
  assert.equal(tel.camp, 0.4);
  assert.equal(tel.shots, 10);
  assert.equal(tel.hits, 7);
  assert.equal(tel.accuracy, 0.7);
  assert.equal(tel.kite, (120 * 10 + (0 + 9) * 10 / 2) / 10);
  assert.equal(tel.damage, 15);
  assert.equal(director.buckets.length, 1);
  assert.equal(director.bucket.n, 0);
});

test("accuracy stays at the prior when the player has not fired", () => {
  const director = new AIDirector(sequenceRng([0]));
  director.note(sample({ speed: 10, kite: 300 }));
  const tel = director.aggregate();
  assert.equal(tel.accuracy, 0.4);
  assert.equal(tel.shots, 0);
});

test("rolling window drops buckets older than 120", () => {
  const director = new AIDirector(sequenceRng([0]));
  for (let i = 0; i < 1210; i += 1) director.note(sample({ speed: 1, shot: true, hit: true }));
  assert.equal(director.buckets.length, 120);
  assert.equal(director.aggregate().samples, 1200);
});

test("pick weights camping into gravity and never repeats the live rule", () => {
  const director = new AIDirector(sequenceRng([0, 0]));
  const camping = { speed: 40, camp: 0.9, accuracy: 0.2, kite: 300, damage: 4, samples: 20 };
  assert.equal(director.pick(camping), "gravity");
  director.current = "gravity";
  assert.equal(director.pick(camping), "ricochet");
});

test("high accuracy prefers ricochet when the roll lands in that weight band", () => {
  const director = new AIDirector(sequenceRng([0.2]));
  const tel = { speed: 180, camp: 0, accuracy: 1, kite: 200, damage: 0, samples: 30 };
  const weights = {
    gravity: 1 + 0 + 0,
    ricochet: 1 + 3.2,
    overclock: 1 + 0 + 0,
    clones: 1.1 + 2.4 + 0,
    emp: 1 + 0 + 0,
    bounty: 1 + 0 + 0
  };
  const order = ["gravity", "ricochet", "overclock", "clones", "emp", "bounty"];
  const sum = order.reduce((n, id) => n + weights[id], 0);
  let cursor = 0.2 * sum;
  let expected = order[order.length - 1];
  for (const id of order) {
    cursor -= weights[id];
    if (cursor <= 0) {
      expected = id;
      break;
    }
  }
  assert.equal(expected, "ricochet");
  assert.equal(director.pick(tel), "ricochet");
});

test("cycle telegraphs a mutation from telemetry, then writes it into the arena", () => {
  const director = new AIDirector(sequenceRng([0, 0]));
  const cycle = AIDirector.CYCLE;
  const telegraphAt = cycle - AIDirector.TELEGRAPH;
  let telegraph = null;
  for (let i = 0; i < telegraphAt; i += 1) {
    const events = director.tick(sample({
      speed: 30,
      camp: true,
      shot: true,
      hit: false,
      kite: 90,
      damage: 0.2
    }));
    if (i < telegraphAt - 1) assert.equal(events.length, 0);
    else telegraph = events[0];
  }
  assert.equal(director.frame, telegraphAt);
  assert.equal(telegraph.type, "telegraph");
  assert.equal(telegraph.id, "gravity");
  assert.equal(telegraph.name, "重力倒转");
  assert.match(telegraph.text, /贴角 100%/);
  assert.match(telegraph.text, /命中 0%/);
  assert.match(telegraph.text, /协议改写 → 重力倒转/);
  assert.equal(director.pending, "gravity");
  assert.equal(director.current, null);
  assert.ok(telegraph.telemetry.samples > 0);
  assert.ok(telegraph.telemetry.camp > 0.9);
  assert.equal(telegraph.archetype.id, "fortress");

  let apply = null;
  for (let i = telegraphAt; i < cycle; i += 1) {
    const events = director.tick(sample({ speed: 30, camp: true }));
    if (i === cycle - 1) apply = events[0];
    else assert.equal(events.length, 0);
  }
  assert.equal(apply.type, "apply");
  assert.equal(apply.id, "gravity");
  assert.equal(apply.gravitySign, -1);
  assert.equal(director.publicState().ruleName, "重力倒转");
  assert.equal(director.pending, null);
  assert.match(director.log[0].text, /已写入竞技场/);
});

test("a second cycle mutates away from the rule that is already live", () => {
  const director = new AIDirector(sequenceRng([0, 0]));
  for (let i = 0; i < AIDirector.CYCLE; i += 1) {
    director.tick(sample({ speed: 20, camp: true, kite: 80, damage: 1 }));
  }
  assert.equal(director.current, "gravity");
  let next = null;
  const secondMark = AIDirector.CYCLE * 2 - AIDirector.TELEGRAPH;
  for (let i = AIDirector.CYCLE; i < secondMark; i += 1) {
    const events = director.tick(sample({ speed: 20, camp: true, kite: 80 }));
    if (events.length) next = events[0];
  }
  assert.equal(next.type, "telegraph");
  assert.notEqual(next.id, "gravity");
  assert.equal(next.id, "ricochet");
});

test("force applies a named rule, flips gravity, and logs the telemetry judgment", () => {
  const director = new AIDirector(sequenceRng([0.5]));
  for (let i = 0; i < 8; i += 1) {
    director.note(sample({ speed: 70, camp: false, shot: true, hit: true, kite: 310, damage: 4 }));
  }
  assert.equal(director.force("nope"), null);
  const event = director.force("bounty");
  assert.equal(event.type, "apply");
  assert.equal(event.name, "赏金潮");
  assert.equal(event.gravitySign, 1);
  assert.match(event.text, /手动覆写/);
  assert.match(event.text, /拉扯 310px/);
  assert.match(event.text, /承伤 32/);
  assert.equal(director.publicState().rule, "bounty");
  const flipped = director.force("gravity");
  assert.equal(flipped.gravitySign, -1);
  director.force("gravity");
  assert.equal(director.gravitySign, 1);
  assert.ok(director.log.length <= 6);
});

test("archetype classifier distinguishes all 4 player styles and synthesizes counter-mods", () => {
  const director = new AIDirector(sequenceRng([0.2]));

  const fortress = director.classify({ speed: 20, camp: 0.92, accuracy: 0.3, kite: 220, damage: 5, samples: 60, shots: 10 });
  assert.equal(fortress.id, "fortress");
  assert.equal(fortress.name, "墙角堡垒");
  const gMod = director.synthesizeCounter({ camp: 0.92, accuracy: 0.3, kite: 220, damage: 5 }, "gravity", fortress);
  assert.ok(gMod.gravityMul > 1.2);

  const kiter = director.classify({ speed: 250, camp: 0.0, accuracy: 0.35, kite: 360, damage: 4, samples: 60, shots: 10 });
  assert.equal(kiter.id, "kiter");
  assert.equal(kiter.name, "游击风筝手");

  const rusher = director.classify({ speed: 210, camp: 0.0, accuracy: 0.3, kite: 90, damage: 48, samples: 60, shots: 10 });
  assert.equal(rusher.id, "rusher");
  assert.equal(rusher.name, "激进突击");

  const marksman = director.classify({ speed: 120, camp: 0.0, accuracy: 0.96, kite: 210, damage: 0, samples: 60, shots: 30 });
  assert.equal(marksman.id, "marksman");
  assert.equal(marksman.name, "精准点射");

  // Normalized distribution sums to ~1
  const sum = Object.values(marksman.scores).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6);
});

test("Rule Hack supports risk-reward INVERT on active rule and zero-cost HIJACK during telegraph", () => {
  const director = new AIDirector(sequenceRng([0]));
  assert.equal(director.hackRule().ok, false);

  director.force("ricochet");
  const inv = director.hackRule();
  assert.equal(inv.ok, true);
  assert.equal(inv.mode, "invert");
  assert.equal(inv.hpCost, 12);
  assert.equal(inv.threatLevel, 1);
  assert.equal(director.publicState().hack.active, true);
  assert.match(director.log[0].text, /反制协议/);

  // Telegraph hijack has 0 HP cost and survives into apply!
  director.pending = "gravity";
  const hij = director.hackRule();
  assert.equal(hij.ok, true);
  assert.equal(hij.mode, "hijack");
  assert.equal(hij.hpCost, 0);
  assert.equal(hij.scoreBonus, 350);
  assert.equal(hij.threatLevel, 2);
});

test("NaN inputs to director.note do not poison telemetry or classification", () => {
  const director = new AIDirector(sequenceRng([0]));
  director.note({ speed: NaN, camp: false, shot: true, hit: false, kite: Infinity, damage: NaN });
  const tel = director.aggregate();
  assert.ok(Number.isFinite(tel.speed));
  assert.ok(Number.isFinite(tel.kite));
  assert.ok(Number.isFinite(tel.damage));
  const arch = director.classify(tel);
  assert.ok(Number.isFinite(arch.dominantScore));
});

test("ally commands switch tactical modes and only ult when sync is full", () => {
  const ally = new AllyAgent();
  ally.command(1);
  assert.equal(ally.mode, "guard");
  assert.equal(ally.lock, "guard");
  assert.match(ally.reason, /护卫/);
  ally.command(2);
  assert.equal(ally.mode, "flank");
  assert.match(ally.reason, /侧翼游走/);
  ally.command(3);
  assert.equal(ally.mode, "hack");
  assert.match(ally.reason, /骇入信标/);
  ally.sync = 40;
  ally.command(4);
  assert.equal(ally.mode, "sync");
  assert.notEqual(ally.state, "ult");
  assert.match(ally.reason, /充能 40%/);
  ally.sync = 100;
  ally.command(4);
  assert.equal(ally.state, "ult");
  assert.equal(ally.confidence, 0.96);
  assert.match(ally.reason, /协同超载/);
  ally.command(9);
  assert.equal(ally.mode, "sync");
  ally.command(0);
  assert.equal(ally.lock, null);
});

test("utility scores change autonomous mode: guard, flank, hack, then sync", () => {
  const ally = new AllyAgent();
  const close = [0, 1, 2].map((i) => enemy({ id: "c" + i, x: 430 + i * 10, y: 320 }));
  let info = ally.evaluate(field({ player: { hp: 30 }, enemies: close }));
  assert.equal(info.best, "guard");
  assert.equal(ally.mode, "guard");
  assert.ok(ally.confidence >= 0.34 && ally.confidence <= 0.97);

  ally.lock = null;
  const shooters = [0, 1, 2, 3].map((i) => enemy({
    id: "s" + i,
    x: 900,
    y: 80 + i * 30,
    kind: "shooter"
  }));
  info = ally.evaluate(field({ enemies: shooters }));
  assert.equal(info.best, "flank");
  assert.equal(ally.mode, "flank");

  ally.lock = null;
  info = ally.evaluate(field({
    beacons: [
      { id: "b1", x: 100, y: 100, hacked: false },
      { id: "b2", x: 200, y: 120, hacked: false }
    ]
  }));
  assert.equal(info.best, "hack");
  assert.equal(ally.mode, "hack");
  assert.equal(info.unhacked, 2);

  ally.lock = null;
  ally.sync = 100;
  const wave = [0, 1, 2, 3, 4, 5].map((i) => enemy({ id: "w" + i, x: 1100, y: 40 + i * 20 }));
  info = ally.evaluate(field({ enemies: wave }));
  assert.equal(info.best, "sync");
  assert.equal(ally.mode, "sync");

  ally.command(1);
  info = ally.evaluate(field({ enemies: wave, player: { hp: 20 } }));
  assert.equal(info.best, "sync");
  assert.equal(ally.mode, "guard");
  assert.equal(ally.lock, "guard");
  assert.ok(ally.confidence >= 0.4);
});

test("state machine: engage, retreat, hack channel, sync nova, rebuild", () => {
  const ally = new AllyAgent();
  ally.command(1);
  const engaged = ally.update(0.05, field({
    enemies: [enemy({ x: 520, y: 300 })]
  }));
  assert.equal(ally.state, "engage");
  assert.equal(engaged.shots.length, 1);
  assert.equal(engaged.shots[0].team, "ally");
  assert.match(ally.reason, /指令·护卫/);
  assert.ok(ally.sync > 0);

  ally.hp = 20;
  ally.update(0.05, field({ enemies: [enemy({ x: 520, y: 300 })] }));
  assert.equal(ally.state, "retreat");
  ally.evalCd = 0.01;
  ally.update(0.05, field({ enemies: [enemy({ x: 520, y: 300 })] }));
  assert.equal(ally.state, "retreat");
  assert.match(ally.reason, /先撤到你身边/);

  const hacker = new AllyAgent();
  hacker.command(3);
  hacker.x = 180;
  hacker.y = 360;
  const beacon = { id: "node", x: 180, y: 360, hacked: false };
  const hacking = hacker.update(1.6, field({ beacons: [beacon] }));
  assert.equal(hacking.hacked, beacon);
  assert.equal(beacon.hacked, true);
  assert.match(hacker.reason, /信标已骇入/);
  assert.ok(hacker.sync >= 18);

  const bomber = new AllyAgent();
  bomber.sync = 100;
  bomber.command(4);
  bomber.x = 480;
  bomber.y = 300;
  const nova = bomber.update(0.05, field({
    enemies: [enemy({ id: "boss", x: 560, y: 300, kind: "boss" })]
  }));
  assert.equal(nova.nova, true);
  assert.equal(bomber.sync, 0);
  assert.equal(bomber.state, "engage");
  assert.match(bomber.reason, /超载已释放/);

  const downed = new AllyAgent();
  assert.equal(downed.hurt(200), true);
  assert.equal(downed.alive, false);
  assert.equal(downed.state, "rebuild");
  assert.equal(downed.hurt(10), false);
  downed.update(5, field());
  assert.equal(downed.alive, true);
  assert.equal(downed.hp, downed.maxHp);
  assert.match(downed.reason, /重组完成/);
});

test("ally emits Goal->Belief->Utility->Action reasoning and prioritizes shielded Boss for 2.5x EMP mark", () => {
  const ally = new AllyAgent();
  ally.x = 460;
  ally.y = 300;
  ally.empCd = 0;
  const boss = enemy({ id: "boss-0", x: 640, y: 200, kind: "boss", shield: 300 });
  const grunt = enemy({ id: "g1", x: 490, y: 300, kind: "chaser" });
  const out = ally.update(0.05, field({ enemies: [grunt, boss], bossAlive: true }));
  assert.ok(out.empMark, "expected EMP mark output");
  assert.equal(out.empMark.targetId, "boss-0");
  assert.equal(out.empMark.shatterBossShield, true);
  assert.equal(out.empMark.multiplier, 2.5);

  const view = ally.publicState();
  assert.ok(view.reasoning.goal.length > 0);
  assert.ok(view.reasoning.beliefText.length > 0);
  assert.equal(view.reasoning.utilities.length, 4);
  assert.ok(view.reasoning.action.includes("2.5x"));
});

test("public snapshots expose director telemetry, archetype, hack, and ally tactical fields", () => {
  const director = new AIDirector(sequenceRng([0]));
  director.force("emp");
  const snap = director.publicState();
  assert.equal(snap.rule, "emp");
  assert.equal(snap.ruleName, "电磁迷雾");
  assert.ok(Array.isArray(snap.log));
  assert.equal(typeof snap.telemetry.accuracy, "number");
  assert.ok(snap.archetype && typeof snap.archetype.name === "string");
  assert.ok(snap.hack && typeof snap.hack.active === "boolean");

  const ally = new AllyAgent();
  ally.command(2);
  const view = ally.publicState();
  assert.equal(view.mode, "flank");
  assert.equal(view.modeName, "侧翼游走");
  assert.equal(view.lock, "flank");
  assert.equal(typeof view.confidence, "number");
  assert.equal(typeof view.reason, "string");
  assert.ok(view.scores.flank >= 0);
  assert.ok(view.reasoning && Array.isArray(view.reasoning.utilities));
});
