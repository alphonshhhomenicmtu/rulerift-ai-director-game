"""ModelScope Studio launcher for RuleRift / 规则裂隙：AI导演协议.

Serves web/index.html on port 7860 and exposes the AI Director and Ally
Agent endpoints (both spec-locked deterministic routes and live arena Qwen
enhancement hooks). With no API key, pure deterministic functions run with
zero latency and zero external dependencies.
"""

from __future__ import annotations

import json
import math
import os
import re
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent
WEB_DIR = Path(os.environ.get("RULERIFT_WEB", ROOT / "web")).resolve()
PORT = int(os.environ.get("PORT") or os.environ.get("GRADIO_SERVER_PORT") or "7860")
MAX_BODY = 32_768

RULES: dict[str, dict[str, Any]] = {
    "glass-cannons": {
        "titleZh": "玻璃炮台",
        "titleEn": "Glass Cannons",
        "summaryZh": "造成与受到的伤害都提高。站桩输出会被自己的贪刀惩罚。",
        "summaryEn": "Damage dealt and taken both rise. Greedy trades get punished.",
        "mutators": [
            {"stat": "damageDealt", "mul": 1.5},
            {"stat": "damageTaken", "mul": 1.5},
        ],
    },
    "low-gravity": {
        "titleZh": "低重力裂隙",
        "titleEn": "Low Gravity",
        "summaryZh": "击退与跳跃抬高，落点变长。走位比火力更值钱。",
        "summaryEn": "Knockback and jumps stretch. Footwork beats raw fire.",
        "mutators": [
            {"stat": "knockback", "mul": 1.8},
            {"stat": "moveSpeed", "mul": 1.1},
        ],
    },
    "blackout-pulse": {
        "titleZh": "脉冲黑视",
        "titleEn": "Blackout Pulse",
        "summaryZh": "视野收成近圈。队友标记是唯一稳定光源。",
        "summaryEn": "Vision collapses to a short radius. Ally marks are the lamp.",
        "mutators": [
            {"stat": "visionRadius", "mul": 0.45},
            {"stat": "allyPingRadius", "mul": 1.6},
        ],
    },
    "bounty-marks": {
        "titleZh": "悬赏烙印",
        "titleEn": "Bounty Marks",
        "summaryZh": "被标记的目标双倍计分，其余目标减半。追错人会亏。",
        "summaryEn": "The marked target scores double. Everything else scores half.",
        "mutators": [
            {"stat": "markedScore", "mul": 2.0},
            {"stat": "unmarkedScore", "mul": 0.5},
        ],
    },
    "mirror-step": {
        "titleZh": "镜像步",
        "titleEn": "Mirror Step",
        "summaryZh": "冲刺留下残影，残影会替你打中近身目标。",
        "summaryEn": "Dashes leave an echo that strikes anything it overlaps.",
        "mutators": [
            {"stat": "dashEcho", "mul": 1.0},
            {"stat": "dashCooldown", "mul": 0.8},
        ],
    },
    "ammo-fasting": {
        "titleZh": "禁弹斋",
        "titleEn": "Ammo Fast",
        "summaryZh": "射速下降，近战扇形变宽。贴脸才是正确答案。",
        "summaryEn": "Fire rate drops and the melee arc widens. Close in.",
        "mutators": [
            {"stat": "fireRate", "mul": 0.65},
            {"stat": "meleeArc", "mul": 1.45},
        ],
    },
    "sanctuary-ring": {
        "titleZh": "庇护环",
        "titleEn": "Sanctuary Ring",
        "summaryZh": "原地站稳 1.2 秒获得护盾，移动即破。",
        "summaryEn": "Standing still for 1.2s grants a shield. Moving breaks it.",
        "mutators": [
            {"stat": "stillShieldDelayMs", "set": 1200},
            {"stat": "shieldOnMove", "set": 0},
        ],
    },
    "chain-tax": {
        "titleZh": "连锁税",
        "titleEn": "Chain Tax",
        "summaryZh": "每第三次命中会跳跃电弧。贪刀会反噬自己一小截。",
        "summaryEn": "Every third hit arcs. Greedy chains chip the attacker.",
        "mutators": [
            {"stat": "chainEvery", "set": 3},
            {"stat": "chainSelfChip", "mul": 0.15},
        ],
    },
}

ARENA_RULES: dict[str, dict[str, str]] = {
    "gravity": {"titleZh": "重力倒转", "summaryZh": "牵引力周期翻转，强迫离开掩体。"},
    "ricochet": {"titleZh": "弹射壁", "summaryZh": "边缘壁垒激活弹道折射，考验点射预判。"},
    "overclock": {"titleZh": "超频区", "summaryZh": "动态力场赋予高射速与加速窗口。"},
    "clones": {"titleZh": "镜像分身", "summaryZh": "敌群生成幻影分身干扰集火。"},
    "emp": {"titleZh": "电磁迷雾", "summaryZh": "压缩视野范围，凸显协同体声呐标记价值。"},
    "bounty": {"titleZh": "赏金潮", "summaryZh": "金框高危目标带来三倍赏金与回复。"},
}

RULE_ORDER = list(RULES)
ALLY_MODES = ("scout", "cover", "intercept", "salvage")
ALLY_ACTIONS = (
    "hold-lane",
    "scan-flank",
    "body-block",
    "mark-target",
    "drop-pylon",
    "orbit-cover",
    "suggest-salvage",
)

app = FastAPI(title="RuleRift Studio", version="1.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS", "HEAD"],
    allow_headers=["*"],
)


def clamp01(value: Any, default: float = 0.0) -> float:
    if isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(number):
        return default
    if number < 0.0:
        return 0.0
    if number > 1.0:
        return 1.0
    return number


def as_int(value: Any, default: int = 0, lo: int = 0, hi: int = 1_000_000) -> int:
    if isinstance(value, bool):
        return default
    try:
        fval = float(value)
        if not math.isfinite(fval):
            return default
        number = int(fval)
    except (TypeError, ValueError, OverflowError):
        return default
    if number < lo:
        return lo
    if number > hi:
        return hi
    return number


def telemetry_signature(telemetry: dict[str, Any]) -> int:
    """Stable integer. Same packet always yields the same signature."""
    accuracy = clamp01(telemetry.get("accuracy"), 0.0)
    hp = clamp01(telemetry.get("hp"), 1.0)
    damage = as_int(telemetry.get("damageTaken"), 0)
    commands = as_int(telemetry.get("allyCommands"), 0)
    kills = as_int(telemetry.get("kills"), 0)
    return int(round(accuracy * 100)) + damage + commands * 3 + int(hp * 10) + kills


def classify_archetype(telemetry: dict[str, Any]) -> dict[str, Any]:
    """Interpretable 4-archetype behavioral profile matching the client classifier."""
    accuracy = clamp01(telemetry.get("accuracy"), 0.4)
    camp = clamp01(telemetry.get("camp"), 0.0)
    speed = clamp01(float(telemetry.get("speed") or 120.0) / 230.0, 0.5) if not isinstance(telemetry.get("speed"), bool) else 0.5
    kite_raw = as_int(telemetry.get("kite"), 240, 0, 2000)
    kite_norm = clamp01((kite_raw - 110.0) / 240.0, 0.5)
    close_norm = clamp01((230.0 - kite_raw) / 160.0, 0.2)
    dmg_norm = clamp01(as_int(telemetry.get("damageTaken"), 0) / 45.0, 0.0)
    stance = str(telemetry.get("stance") or "neutral")
    if stance == "aggressive":
        close_norm = max(close_norm, 0.72)
    elif stance == "defensive":
        kite_norm = max(kite_norm, 0.72)

    raw = {
        "kiter": 0.12 + speed * 0.48 + kite_norm * 0.56 + (1.0 - camp) * 0.20,
        "fortress": 0.10 + camp * 1.25 + (1.0 - speed) * 0.42,
        "rusher": 0.10 + close_norm * 0.68 + speed * 0.24 + dmg_norm * 0.34,
        "marksman": 0.10 + (accuracy**1.35) * 0.90 + (1.0 - dmg_norm) * 0.22,
    }
    total = sum(raw.values()) or 1.0
    scores = {k: round(v / total, 4) for k, v in raw.items()}
    best = max(scores, key=scores.get)
    meta = {
        "kiter": ("游击风筝手", "bounty"),
        "fortress": ("墙角堡垒", "gravity"),
        "rusher": ("激进突击", "clones"),
        "marksman": ("精准点射", "ricochet"),
    }[best]
    return {
        "id": best,
        "name": meta[0],
        "counterRule": meta[1],
        "scores": scores,
        "dominantScore": scores[best],
    }


def preferred_rule(telemetry: dict[str, Any]) -> str | None:
    hp = clamp01(telemetry.get("hp"), 1.0)
    accuracy = clamp01(telemetry.get("accuracy"), 0.0)
    damage = as_int(telemetry.get("damageTaken"), 0)
    commands = as_int(telemetry.get("allyCommands"), 0)
    stance = str(telemetry.get("stance") or "neutral")
    if hp < 0.35:
        return "sanctuary-ring"
    if accuracy >= 0.75 and damage <= 25:
        return "glass-cannons"
    if commands >= 4:
        return "mirror-step"
    if stance == "aggressive" and hp >= 0.6:
        return "chain-tax"
    return None


def pick_rule(telemetry: dict[str, Any], epoch: int, current: str | None) -> str:
    """Pick the next arena rule. Never returns `current` when another rule exists."""
    signature = telemetry_signature(telemetry)
    start = (signature + max(0, epoch)) % len(RULE_ORDER)
    order = [RULE_ORDER[(start + offset) % len(RULE_ORDER)] for offset in range(len(RULE_ORDER))]
    preferred = preferred_rule(telemetry)
    if preferred and preferred != current and preferred in order and order.index(preferred) <= 2:
        return preferred
    for rule_id in order:
        if rule_id != current:
            return rule_id
    return order[0]


def director_payload(
    telemetry: dict[str, Any],
    epoch: int,
    current: str | None,
    note: str | None,
    source: str,
) -> dict[str, Any]:
    rule_id = pick_rule(telemetry, epoch, current if current in RULES else None)
    book = RULES[rule_id]
    return {
        "source": source,
        "ruleId": rule_id,
        "titleZh": book["titleZh"],
        "titleEn": book["titleEn"],
        "summaryZh": book["summaryZh"],
        "summaryEn": book["summaryEn"],
        "durationSec": 20,
        "epoch": max(0, epoch),
        "signature": telemetry_signature(telemetry),
        "mutators": book["mutators"],
        "directorNote": (note or book["summaryZh"])[:160],
        "archetype": classify_archetype(telemetry),
    }


def nearest_threat(threats: list[dict[str, Any]]) -> dict[str, Any] | None:
    best: dict[str, Any] | None = None
    best_dist = 10**9
    for threat in threats[:32]:
        if not isinstance(threat, dict):
            continue
        dist = as_int(threat.get("dist"), 10**9, 0, 10**9)
        if dist < best_dist:
            best = threat
            best_dist = dist
    return best


def ally_decision(body: dict[str, Any]) -> dict[str, Any]:
    telemetry = body.get("telemetry") if isinstance(body.get("telemetry"), dict) else {}
    mode = str(body.get("mode") or "cover")
    if mode not in ALLY_MODES:
        mode = "cover"
    threats = body.get("threats") if isinstance(body.get("threats"), list) else []
    threat = nearest_threat(threats)
    hp = clamp01(telemetry.get("hp"), 1.0)
    ally_hp = clamp01(telemetry.get("allyHp"), 1.0)
    dist = as_int(threat.get("dist"), 10**9, 0, 10**9) if threat else None
    threat_id = str(threat.get("id") or "unknown") if threat else "none"

    if threat is None:
        state = "observe"
        action = "hold-lane" if mode == "cover" else "scan-flank"
    elif hp < 0.30 and mode != "salvage":
        state = "assess"
        action = "suggest-salvage"
    elif ally_hp < 0.25:
        state = "recover"
        action = "drop-pylon" if mode == "salvage" else "orbit-cover"
    elif mode == "intercept" and dist is not None and dist < 90:
        state = "commit"
        action = "body-block"
    elif mode == "scout":
        state = "observe"
        action = "mark-target"
    elif mode == "salvage":
        state = "recover"
        action = "drop-pylon"
    else:
        state = "assess"
        action = "orbit-cover"

    if action not in ALLY_ACTIONS:
        action = "orbit-cover"

    trace = [
        f"observe: nearest={threat_id} dist={dist if dist is not None else 'none'} mode={mode}",
        f"assess: playerHp={hp:.2f} allyHp={ally_hp:.2f} -> {state}",
        f"act: {action}",
    ]
    utilities = {
        "scout": round(0.25 + (0.35 if dist is not None and dist > 160 else 0.1), 2),
        "cover": round(0.30 + (0.45 if hp < 0.5 else 0.15), 2),
        "intercept": round(0.20 + (0.55 if dist is not None and dist < 90 else 0.1), 2),
        "salvage": round(0.15 + (0.60 if hp < 0.35 or ally_hp < 0.3 else 0.05), 2),
    }
    return {
        "source": "deterministic",
        "mode": mode,
        "state": state,
        "action": action,
        "targetId": None if threat is None else threat_id,
        "trace": trace,
        "cooldownMs": 400,
        "reasoning": {
            "goal": f"{mode}:{state}",
            "belief": {"playerHp": round(hp, 2), "allyHp": round(ally_hp, 2), "nearestDist": dist},
            "utilities": utilities,
            "action": action,
        },
    }


def extract_json_object(text: str) -> dict[str, Any] | None:
    if not text:
        return None
    stripped = text.strip()
    # Direct JSON parse first
    try:
        parsed = json.loads(stripped)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    # Fenced ```json ... ``` block
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", stripped, flags=re.DOTALL | re.IGNORECASE)
    if fenced:
        try:
            parsed = json.loads(fenced.group(1))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    # Fallback outer braces scan
    match = re.search(r"\{.*\}", stripped, flags=re.DOTALL)
    if not match:
        return None
    try:
        parsed = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def api_key() -> str:
    return (
        os.environ.get("MODELSCOPE_API_KEY")
        or os.environ.get("MODELSCOPE_TOKEN")
        or os.environ.get("MODELSCOPE_ACCESS_TOKEN")
        or ""
    ).strip()


async def complete_chat(system: str, user: str, timeout: float = 6.0) -> str | None:
    key = api_key()
    if not key:
        return None
    base = os.environ.get("MODELSCOPE_BASE_URL", "https://api-inference.modelscope.cn/v1").rstrip("/")
    model = os.environ.get("MODELSCOPE_MODEL", "Qwen/Qwen2.5-7B-Instruct")
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": 0.2,
        "max_tokens": 280,
    }
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                f"{base}/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json=payload,
            )
            response.raise_for_status()
            data = response.json()
            return str(data["choices"][0]["message"]["content"])
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError):
        return None


async def read_json(request: Request) -> dict[str, Any] | JSONResponse:
    raw = await request.body()
    if len(raw) > MAX_BODY:
        return JSONResponse({"error": "body too large"}, status_code=413)
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return JSONResponse({"error": "invalid json"}, status_code=400)
    if not isinstance(parsed, dict):
        return JSONResponse({"error": "json object required"}, status_code=400)
    return parsed


def health_body() -> dict[str, Any]:
    index_path = WEB_DIR / "index.html"
    return {
        "ok": True,
        "game": "rulerift",
        "version": "1.2.0",
        "titleZh": "规则裂隙：AI导演协议",
        "titleEn": "RuleRift: AI Director Protocol",
        "webIndex": str(index_path),
        "webIndexPresent": index_path.is_file(),
        "model": "configured" if api_key() else "offline-deterministic",
        "modelName": os.environ.get("MODELSCOPE_MODEL", "Qwen/Qwen2.5-7B-Instruct") if api_key() else "deterministic-local",
        "rules": RULE_ORDER,
        "arenaRules": list(ARENA_RULES),
        "allyModes": list(ALLY_MODES),
    }


PLACEHOLDER = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>规则裂隙 RuleRift</title>
  <style>
    body { margin: 0; background: #07080d; color: #e8e6df; font: 16px/1.5 "Iowan Old Style", Palatino, serif; }
    main { max-width: 42rem; margin: 8vh auto; padding: 0 1.25rem; }
    code { color: #f0c36a; }
  </style>
</head>
<body>
  <main>
    <h1>规则裂隙：AI导演协议</h1>
    <p>Studio launcher is up. The engine file <code>web/index.html</code> is not in this folder yet. Drop it in and refresh. The director API is already live at <code>/api/director</code> and <code>/api/ally</code>.</p>
  </main>
</body>
</html>
"""


@app.get("/api/health")
@app.get("/healthz")
def health() -> dict[str, Any]:
    return health_body()


@app.post("/api/director")
async def director(request: Request) -> JSONResponse:
    incoming = await read_json(request)
    if isinstance(incoming, JSONResponse):
        return incoming
    telemetry = incoming.get("telemetry") if isinstance(incoming.get("telemetry"), dict) else {}
    elapsed_ms = as_int(incoming.get("elapsedMs"), 0, 0, 3_600_000)
    epoch = as_int(incoming.get("epoch"), elapsed_ms // 20_000, 0, 10_000)
    current = incoming.get("currentRule")
    current_id = str(current) if isinstance(current, str) else None
    payload = director_payload(telemetry, epoch, current_id, None, "deterministic")

    if api_key() and incoming.get("allowModel", True) is not False:
        system = (
            "You are the RuleRift arena director. Reply with one JSON object only. "
            "ruleId must be one of: " + ", ".join(RULE_ORDER) + ". "
            "Do not repeat currentRule. noteZh is one short Chinese sentence."
        )
        user = json.dumps(
            {
                "epoch": epoch,
                "currentRule": current_id,
                "deterministicPick": payload["ruleId"],
                "archetype": payload["archetype"],
                "telemetry": telemetry,
            },
            ensure_ascii=False,
        )
        text = await complete_chat(system, user)
        parsed = extract_json_object(text or "")
        if parsed:
            suggested = str(parsed.get("ruleId") or "")
            if suggested in RULES and suggested != current_id:
                book = RULES[suggested]
                note = parsed.get("noteZh")
                note_text = note.strip() if isinstance(note, str) else book["summaryZh"]
                payload = {
                    **payload,
                    "source": "modelscope",
                    "ruleId": suggested,
                    "titleZh": book["titleZh"],
                    "titleEn": book["titleEn"],
                    "summaryZh": book["summaryZh"],
                    "summaryEn": book["summaryEn"],
                    "mutators": book["mutators"],
                    "directorNote": note_text[:160],
                }
    return JSONResponse(payload)


@app.post("/api/ally")
async def ally(request: Request) -> JSONResponse:
    incoming = await read_json(request)
    if isinstance(incoming, JSONResponse):
        return incoming
    decision = ally_decision(incoming)
    if api_key() and incoming.get("allowModel", True) is not False:
        system = (
            "You are the RuleRift ally agent. Reply with one JSON object only. "
            "action must be one of: " + ", ".join(ALLY_ACTIONS) + ". "
            "state must be observe, assess, commit, or recover. "
            "trace is an array of 3 short strings."
        )
        user = json.dumps(
            {"deterministic": decision, "mode": decision["mode"], "telemetry": incoming.get("telemetry"), "threats": incoming.get("threats")},
            ensure_ascii=False,
        )
        text = await complete_chat(system, user)
        parsed = extract_json_object(text or "")
        if parsed and parsed.get("action") in ALLY_ACTIONS and parsed.get("state") in {"observe", "assess", "commit", "recover"}:
            trace = parsed.get("trace") if isinstance(parsed.get("trace"), list) else decision["trace"]
            clean_trace = [str(line)[:120] for line in trace[:5]] or decision["trace"]
            decision = {
                **decision,
                "source": "modelscope",
                "state": parsed["state"],
                "action": parsed["action"],
                "trace": clean_trace,
            }
    return JSONResponse(decision)


@app.post("/api/arena/director")
async def arena_director(request: Request) -> JSONResponse:
    """Live 6-rule arena hook for optional Qwen commentary & adaptive counter-note."""
    incoming = await read_json(request)
    if isinstance(incoming, JSONResponse):
        return incoming
    rule_id = str(incoming.get("ruleId") or "gravity")
    if rule_id not in ARENA_RULES:
        rule_id = "gravity"
    telemetry = incoming.get("telemetry") if isinstance(incoming.get("telemetry"), dict) else {}
    archetype = incoming.get("archetype") if isinstance(incoming.get("archetype"), dict) else classify_archetype(telemetry)
    fallback_note = f"检测到「{archetype.get('name', '游击风筝手')}」倾向，切入{ARENA_RULES[rule_id]['titleZh']}施压。"
    result: dict[str, Any] = {
        "source": "deterministic",
        "ruleId": rule_id,
        "titleZh": ARENA_RULES[rule_id]["titleZh"],
        "noteZh": fallback_note,
        "archetype": archetype,
    }
    if api_key() and incoming.get("allowModel", True) is not False:
        system = (
            "你是赛博肉鸽游戏《规则裂隙》的冷静战术AI导演。"
            "仅返回一个JSON对象：{\"noteZh\":\"一句不超过36字的冷峻中文战术评注\"}。"
        )
        user = json.dumps({"ruleId": rule_id, "ruleZh": ARENA_RULES[rule_id]["titleZh"], "archetype": archetype, "telemetry": telemetry}, ensure_ascii=False)
        text = await complete_chat(system, user, timeout=4.5)
        parsed = extract_json_object(text or "")
        if parsed and isinstance(parsed.get("noteZh"), str) and parsed["noteZh"].strip():
            result["source"] = "modelscope"
            result["noteZh"] = parsed["noteZh"].strip()[:100]
    return JSONResponse(result)


@app.post("/api/arena/ally")
async def arena_ally(request: Request) -> JSONResponse:
    """Live arena Ally Agent hook for optional Qwen tactical callout."""
    incoming = await read_json(request)
    if isinstance(incoming, JSONResponse):
        return incoming
    mode = str(incoming.get("mode") or "guard")
    goal = str(incoming.get("goal") or "护卫主控")
    fallback_callout = f"协同体维持{mode}策略，EMP标记就绪后请集火触发2.5x碎盾爆发。"
    result: dict[str, Any] = {
        "source": "deterministic",
        "mode": mode,
        "calloutZh": fallback_callout,
    }
    if api_key() and incoming.get("allowModel", True) is not False:
        system = (
            "你是《规则裂隙》中的自主战术无人机协同体。"
            "仅返回一个JSON对象：{\"calloutZh\":\"一句不超过28字的战术协同短播报\"}。"
        )
        user = json.dumps({"mode": mode, "goal": goal, "belief": incoming.get("belief")}, ensure_ascii=False)
        text = await complete_chat(system, user, timeout=4.5)
        parsed = extract_json_object(text or "")
        if parsed and isinstance(parsed.get("calloutZh"), str) and parsed["calloutZh"].strip():
            result["source"] = "modelscope"
            result["calloutZh"] = parsed["calloutZh"].strip()[:80]
    return JSONResponse(result)


@app.get("/", response_class=HTMLResponse)
def index() -> HTMLResponse:
    index_path = WEB_DIR / "index.html"
    headers = {"Cache-Control": "no-cache"}
    if index_path.is_file():
        return HTMLResponse(index_path.read_text(encoding="utf-8"), headers=headers)
    return HTMLResponse(PLACEHOLDER, headers=headers)


@app.head("/")
def index_head() -> Response:
    return Response(status_code=200, headers={"Content-Type": "text/html; charset=utf-8"})


def mount_static() -> None:
    if WEB_DIR.is_dir():
        app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")


demo = None


def mount_gradio() -> None:
    global demo
    try:
        import gradio as gr
    except ImportError:
        return
    with gr.Blocks(title="RuleRift Director") as demo:
        gr.Markdown("## 规则裂隙 / RuleRift\nDirector and ally probes. The playable client is `/`.")
        out = gr.Code(label="health")
        probe = gr.Button("GET /api/health")

        def _probe() -> str:
            return json.dumps(health_body(), ensure_ascii=False, indent=2)

        probe.click(_probe, outputs=out)
    gr.mount_gradio_app(app, demo, path="/console")


mount_gradio()
mount_static()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=PORT)
