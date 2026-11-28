# 规则裂隙：AI导演协议 / RuleRift: AI Director Protocol

Status: the live playable build in `web/` is the 6-rule boss loop in `web/ai_director.js` and `web/game.js` (重力倒转, 弹射壁, 超频区, 镜像分身, 电磁迷雾, 赏金潮; the run is won by destroying 执行官·零). This file is the earlier 8-rule HTTP book for `app.py`. It does not lock that live loop, and it does not ship gameplay code.

Contest: ModelScope × 盛趣游戏 AI+∞ 第三期「AI造游戏」race 394. Cash pool ¥40,000, 7 seats. Register closes Monday 2026-12-01 12:00 CST. Submit closes the same day 18:00 CST.

Target seats, all from one build:

| Seat | Cash | What this game must show |
| --- | ---: | --- |
| 一等奖 | ¥15,000 | A finished 60fps browser run a judge can play without an API key, with a readable fantasy and a score |
| AI原生玩法奖 | ¥4,000 | The arena rules themselves are the AI output. Removing the director removes the game |
| Agent工程奖 | ¥4,000 | One ally with a visible state machine, a closed action list, and a reasoning trace |

## 1. Pitch / 一句话

中文：你在一条会改规则的裂隙里打 160 秒。每 20 秒，导演读你上一窗的命中、掉血、队友口令和站位，换一条竞技场规则。旁边那个队友不是脚本跟班，它把观察、判断、行动三行字写在屏幕上，并听你切换侦察、掩护、拦截、回收。

English: A 160-second rift where the rules change every 20 seconds from your last window of aim, damage, ally orders, and stance. The ally is not a pet script. It prints observe / assess / act, and it obeys four tactical modes.

## 2. Player fantasy

You are a rift runner. The Director is not a narrator bolted on top. It is the dungeon master of the physics. The Ally is a contracted drone-knight that must explain itself before it spends your cooldown.

Tone: dry, tactical, a little mean. The director punishes comfort. It does not congratulate the player.

## 3. Session shape

One run is 8 epochs × 20.000 seconds = 160 seconds, then a 20-second settlement card.

- Fixed timestep: 60 Hz. `dt = 1000/60` ms. Accumulator. Catch-up capped at 5 steps so a hitch cannot spiral.
- Render may interpolate. Simulation never reads wall-clock delta for damage or movement.
- Epoch index `epoch = floor(elapsedMs / 20000)`, starting at 0.
- At each boundary the client applies the next rule immediately from the local pure function (below). A network reply may replace only the *next* epoch, never rewind the one already on screen.
- The frame loop must not `await` the network. Director and ally HTTP are 1 call per epoch and at most 5 ally calls per second.

Canvas: 1280×720 internal resolution, integer scaled to the window. Background is a dark disc arena, radius 280 px, camera locked.

## 4. Controls

| Input | Action |
| --- | --- |
| WASD / arrows | Move |
| Mouse | Aim |
| Left click / J | Fire (hitscan tick, not a projectile swarm) |
| K or Space | Melee arc |
| Shift | Dash, 8 px echo under Mirror Step |
| 1 2 3 4 | Ally mode: scout, cover, intercept, salvage |
| Esc | Pause. The epoch clock pauses too |
| R | Restart with the same visible `runSeed` |

Touch is out of scope for the contest build.

## 5. Actors

Player. HP 100. Move 140 px/s baseline. Shot cooldown 160 ms baseline. Melee cooldown 420 ms, 64 px arc, 70 degrees.

Ally. HP 80. Orbits at 72 px unless a mode says otherwise. It never fires on the same frame the player fires; it acts on its own 400 ms cooldown (`cooldownMs` from the API). It cannot loot, open menus, or change the arena rule.

Enemies, three bodies, spawned by `mulberry32(runSeed + epoch)`:

| Id | Role | Behavior under default rules |
| --- | --- | --- |
| `dart` | Ranged shard | Stops at 180 px and ticks 6 damage |
| `hull` | Melee plate | Walks in, 14 damage on contact |
| `bell` | Buffer | No damage. Pulses a 0.85 taken-damage buff on the nearest ally-of-the-enemy every 3 s |

Spawn counts per epoch: `3 + epoch` bodies, cap 8. At least one `bell` from epoch 2 onward. No elite affixes. The director is the variety.

## 6. Rule book

Eight rules. Duration is always 20 seconds. Mutators are closed. The model is not allowed to invent a ninth stat.

| ruleId | 中文 | English | Mutators |
| --- | --- | --- | --- |
| `glass-cannons` | 玻璃炮台 | Glass Cannons | damageDealt ×1.5, damageTaken ×1.5 |
| `low-gravity` | 低重力裂隙 | Low Gravity | knockback ×1.8, moveSpeed ×1.1 |
| `blackout-pulse` | 脉冲黑视 | Blackout Pulse | visionRadius ×0.45, allyPingRadius ×1.6 |
| `bounty-marks` | 悬赏烙印 | Bounty Marks | marked target score ×2, other score ×0.5 |
| `mirror-step` | 镜像步 | Mirror Step | dash leaves an echo hit, dashCooldown ×0.8 |
| `ammo-fasting` | 禁弹斋 | Ammo Fast | fireRate ×0.65, meleeArc ×1.45 |
| `sanctuary-ring` | 庇护环 | Sanctuary Ring | still 1200 ms grants shield; moving sets shield to 0 |
| `chain-tax` | 连锁税 | Chain Tax | every 3rd hit arcs; self-chip ×0.15 of that hit |

Default opening rule is `low-gravity` so the first screen is already a rule, not a tutorial lobby.

Bounty mark: at epoch start, mark the enemy id with the lowest `mulberry32` roll. The HUD draws a ring on it.

Sanctuary: the shield absorbs the next hit only, then drops. It does not stack.

Chain tax: the arc jumps to the nearest other enemy within 120 px. The self-chip is applied after the hit, and it can kill the player.

## 7. Director pure function

Implemented in `app.py` as `telemetry_signature`, `preferred_rule`, and `pick_rule`. The client must copy this math. Do not call the server per frame.

Signature, all fields clamped:

```
sig = round(accuracy * 100) + damageTaken + allyCommands * 3 + int(hp * 10) + kills
```

`accuracy`, `hp` are floats in `[0, 1]`. The other three are non-negative ints. `int(hp * 10)` truncates.

Preferred bias, first match wins:

1. `hp < 0.35` → `sanctuary-ring`
2. `accuracy >= 0.75` and `damageTaken <= 25` → `glass-cannons`
3. `allyCommands >= 4` → `mirror-step`
4. `stance == "aggressive"` and `hp >= 0.6` → `chain-tax`
5. else no preference

Rotation:

```
start = (sig + epoch) mod 8
order = rule table rotated to start
```

If the preferred id is not the current rule and its index in `order` is 0, 1, or 2, pick it. Otherwise pick the first id in `order` that is not `current`. A rule never repeats when another exists.

This bias is a nudge, not a babysitter. A dying player does not always receive Sanctuary. If that id sits outside the top three of the wheel, the wheel still turns. That is intentional.

### Worked packets

Packet A. `epoch = 1`, `currentRule = low-gravity`, accuracy 0.80, damageTaken 10, allyCommands 1, hp 0.70, kills 2.

- sig = 80 + 10 + 3 + 7 + 2 = 102
- preferred = `glass-cannons` (accuracy and low damage)
- start = (102 + 1) mod 8 = 7, which is `chain-tax`
- `glass-cannons` sits at index 1, so the pick is `glass-cannons`

Packet B. Same telemetry, `currentRule = glass-cannons`. Preference is skipped because it matches current. The pick is `chain-tax`.

Packet C. `epoch = 3`, `currentRule = glass-cannons`, accuracy 0.40, damageTaken 80, allyCommands 1, hp 0.20, kills 2.

- sig = 40 + 80 + 3 + 2 + 2 = 127
- preferred = `sanctuary-ring`
- start = (127 + 3) mod 8 = 2, which is `blackout-pulse`
- Sanctuary is index 4, outside the window, so the pick is `blackout-pulse`

Stance used by the bias is computed by the client over the epoch: if more than half of movement samples point toward the nearest enemy, `aggressive`; if more than half point away, `defensive`; else `neutral`.

## 8. Ally agent

Four modes, player-selected. The director does not change the mode. That split is the two prizes: one system writes the room, the other writes the partner.

| mode | 键 | Intent |
| --- | --- | --- |
| `scout` | 1 | Mark. Does not body-block |
| `cover` | 2 | Orbit between the player and the nearest threat |
| `intercept` | 3 | Step into threats inside 90 px |
| `salvage` | 4 | Drop a pylon that pulses 8 HP once, then the ally is stunned 1 s |

States, in order, printed on the trace: `observe` → `assess` → `commit` → `recover`. A tick occupies one state. It does not animate through all four in one decision.

Closed actions: `hold-lane`, `scan-flank`, `body-block`, `mark-target`, `drop-pylon`, `orbit-cover`, `suggest-salvage`.

Deterministic policy in `ally_decision`:

1. No threat: `observe`, and `hold-lane` if mode is cover, else `scan-flank`.
2. Player hp < 0.30 and mode is not salvage: `assess` / `suggest-salvage`. The ally asks. It does not switch mode by itself.
3. Ally hp < 0.25: `recover`, `drop-pylon` only in salvage, otherwise `orbit-cover`.
4. Mode intercept and nearest dist < 90: `commit` / `body-block`.
5. Mode scout: `observe` / `mark-target`.
6. Mode salvage: `recover` / `drop-pylon`.
7. Else: `assess` / `orbit-cover`.

Trace is exactly three strings when offline:

```
observe: nearest=<id> dist=<n> mode=<mode>
assess: playerHp=0.80 allyHp=0.90 -> commit
act: body-block
```

Example: mode `intercept`, playerHp 0.80, allyHp 0.90, threats `e3` at 40 px and `e9` at 200 px. Nearest is `e3`. State `commit`, action `body-block`.

The trace is diegetic UI, right column, monospace, three lines, replaced in place. Do not use a chat bubble and do not stream tokens into the canvas.

A live Qwen reply may replace `state`, `action`, and `trace` only when `action` is in the closed list and `state` is one of the four names. Mutators and cooldowns stay server-side. If the call fails, times out (8 s), or breaks the schema, the client keeps the deterministic tick it already predicted.

## 9. HTTP contract

Base URL when served by `app.py`: `http://127.0.0.1:7860`.

`GET /api/health` → `model` is `offline-deterministic` or `configured`.

`POST /api/director`

```json
{
  "epoch": 1,
  "elapsedMs": 20000,
  "currentRule": "low-gravity",
  "allowModel": true,
  "telemetry": {
    "accuracy": 0.8,
    "damageTaken": 10,
    "allyCommands": 1,
    "stance": "neutral",
    "hp": 0.7,
    "allyHp": 0.9,
    "kills": 2
  }
}
```

Response fields the client may trust: `source`, `ruleId`, `titleZh`, `titleEn`, `summaryZh`, `summaryEn`, `durationSec` (always 20), `epoch`, `signature`, `mutators`, `directorNote`.

`POST /api/ally`

```json
{
  "mode": "intercept",
  "telemetry": {"hp": 0.8, "allyHp": 0.9},
  "threats": [{"id": "e3", "dist": 40, "hp": 20}]
}
```

Response: `source`, `mode`, `state`, `action`, `targetId`, `trace`, `cooldownMs`.

Invalid JSON is HTTP 400. A body over 32 KB is HTTP 413. A weird telemetry object still returns a legal rule, because a judge's broken build should not 500 the space.

`source: "modelscope"` only appears when `MODELSCOPE_API_KEY` (or `MODELSCOPE_TOKEN` / `MODELSCOPE_ACCESS_TOKEN`) is set and the upstream JSON validates. No key, no exception: `source` is `deterministic`.

## 10. HUD

Top bar: rule title in Chinese, English id in small type, a 20-second wedge that empties linearly.

Left: HP, ally HP, accuracy this epoch, damage taken this epoch.

Right: the three trace lines. Mode name highlighted to match keys 1–4.

Center: arena. Blackout multiplies a vignette. Sanctuary draws a ring only while the still-timer is filling. Bounty draws one gold ring. Mirror Step draws the previous dash polyline for 200 ms.

Bottom settlement card: epochs survived, kills, marked kills, times the ally action was `suggest-salvage` (a panic count, not a bonus), final score.

Score:

```
score = kills * 100 + markedKills * 50 + floor(accuracyAvg * 40) - damageTakenTotal
```

Floor at 0 for display. The raw number can go negative in the debug overlay so testers can see the tax.

## 11. Fairness and failure

- Pause freezes `elapsedMs`.
- Dying ends the run and still shows the settlement. No mid-run revive.
- Ally death leaves the trace as `recover / orbit-cover` until the run ends. The ally does not respawn inside a run.
- Offline and online must both be playable. The contest machine may have no key.
- Do not put the API key in the client, the trace, or a log line.
- Do not let the model edit `mutators`.

## 12. Ownership

| Path | Owner |
| --- | --- |
| `web/**` | Engine lane. This spec is the contract |
| `tests/**` | Headless lane. Lock packets A, B, and C and the intercept ally example |
| `app.py`, `requirements.txt`, this spec, `README.md`, `CONCEPT_POST_CN.md`, `DEV_NOTE_CN.md` | Studio / design lane |

The engine may reimplement the pure functions in JavaScript. The numbers above are the oracle.
