"""End-to-end check that app.py serves the engine files, both agent routes,
arena Qwen fallback hooks, and survives malformed / NaN edge cases.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import app as studio  # noqa: E402

ASSETS = {
    "/style.css": "text/css",
    "/game.js": "text/javascript",
    "/ai_director.js": "text/javascript",
    "/ally_agent.js": "text/javascript",
}

DIRECTOR_BODY = {
    "epoch": 1,
    "elapsedMs": 20000,
    "currentRule": "low-gravity",
    "allowModel": False,
    "telemetry": {
        "accuracy": 0.8,
        "damageTaken": 10,
        "allyCommands": 1,
        "stance": "neutral",
        "hp": 0.7,
        "kills": 2,
    },
}

ALLY_BODY = {
    "mode": "intercept",
    "allowModel": False,
    "telemetry": {"hp": 0.8, "allyHp": 0.9},
    "threats": [{"id": "e3", "dist": 40, "hp": 20}],
}


class StudioServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(studio.app)

    def test_index_is_the_engine_page(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("text/html"))
        text = response.text
        self.assertIn('href="style.css"', text)
        self.assertIn('src="ai_director.js"', text)
        self.assertIn('src="ally_agent.js"', text)
        self.assertIn('src="game.js"', text)
        self.assertIn("规则裂隙", text)
        self.assertNotIn("not in this folder yet", text)

    def test_static_assets_are_200_with_script_and_style_mime(self):
        for path, mime in ASSETS.items():
            response = self.client.get(path, headers={"Origin": "http://127.0.0.1:7860"})
            self.assertEqual(response.status_code, 200, path)
            self.assertTrue(response.headers["content-type"].startswith(mime), response.headers["content-type"])
            self.assertGreater(len(response.content), 100, path)
            self.assertEqual(response.headers.get("access-control-allow-origin"), "*")

    def test_director_and_ally_post_200(self):
        origin = {"Origin": "http://127.0.0.1:7860"}
        director = self.client.post("/api/director", json=DIRECTOR_BODY, headers=origin)
        self.assertEqual(director.status_code, 200)
        self.assertTrue(director.headers["content-type"].startswith("application/json"))
        body = director.json()
        self.assertEqual(body["source"], "deterministic")
        self.assertEqual(body["ruleId"], "glass-cannons")
        self.assertEqual(body["signature"], 102)
        self.assertEqual(body["durationSec"], 20)
        self.assertIn("archetype", body)
        self.assertIn(body["archetype"]["id"], {"kiter", "fortress", "rusher", "marksman"})
        self.assertEqual(director.headers.get("access-control-allow-origin"), "*")

        ally = self.client.post("/api/ally", json=ALLY_BODY, headers=origin)
        self.assertEqual(ally.status_code, 200)
        self.assertTrue(ally.headers["content-type"].startswith("application/json"))
        decision = ally.json()
        self.assertEqual(decision["action"], "body-block")
        self.assertEqual(decision["targetId"], "e3")
        self.assertEqual(len(decision["trace"]), 3)
        self.assertIn("reasoning", decision)
        self.assertEqual(ally.headers.get("access-control-allow-origin"), "*")

    def test_arena_hooks_and_health_probes(self):
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertTrue(health.json()["ok"])
        self.assertEqual(self.client.get("/healthz").status_code, 200)
        self.assertEqual(self.client.head("/").status_code, 200)

        ad = self.client.post("/api/arena/director", json={"ruleId": "gravity", "allowModel": False, "telemetry": {"camp": 0.8}})
        self.assertEqual(ad.status_code, 200)
        self.assertEqual(ad.json()["source"], "deterministic")
        self.assertEqual(ad.json()["ruleId"], "gravity")

        aa = self.client.post("/api/arena/ally", json={"mode": "flank", "goal": "侧翼压制", "allowModel": False})
        self.assertEqual(aa.status_code, 200)
        self.assertEqual(aa.json()["source"], "deterministic")

    def test_nan_and_malformed_inputs_never_500(self):
        self.assertEqual(studio.clamp01(float("nan"), 0.5), 0.5)
        self.assertEqual(studio.clamp01(float("inf"), 0.5), 0.5)
        self.assertEqual(studio.as_int(float("inf"), 7), 7)
        self.assertEqual(studio.as_int(True, 3), 3)

        bad_json = self.client.post("/api/director", content=b"{not-json", headers={"Content-Type": "application/json"})
        self.assertEqual(bad_json.status_code, 400)

        weird_tel = self.client.post("/api/director", json={"epoch": "NaN", "telemetry": {"accuracy": "nan", "hp": True, "kills": "inf"}})
        self.assertEqual(weird_tel.status_code, 200)
        self.assertIn(weird_tel.json()["ruleId"], studio.RULES)

    def test_preflight_allows_post(self):
        response = self.client.options(
            "/api/director",
            headers={
                "Origin": "http://127.0.0.1:7860",
                "Access-Control-Request-Method": "POST",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("POST", response.headers.get("access-control-allow-methods", ""))


if __name__ == "__main__":
    unittest.main()
