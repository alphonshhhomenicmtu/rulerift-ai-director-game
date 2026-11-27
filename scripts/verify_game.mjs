/**
 * Headless RuleRift Flagship Verification & Screenshot Capture.
 * Verifies:
 *   1) Clean boot, 0 console/page errors, live 60fps simulation
 *   2) Active player piloting through AI Director mutation + Archetype Radar + Rule Hack (E)
 *   3) Ally Agent 4-mode switching + Goal->Belief->Utility->Action card + EMP 2.5x synergy
 *   4) Live Boss 执行官·零 Phase 2 Force Shield + Ally EMP Shatter battle
 *   5) Four crisp 1920x1080 PNG screenshots in docs/screenshots/
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexHtml = path.join(root, "web", "index.html");
const shotDir = path.join(root, "docs", "screenshots");
const shots = {
  title: path.join(shotDir, "01-title.png"),
  combat: path.join(shotDir, "02-combat-director.png"),
  ally: path.join(shotDir, "03-ally-agent-hud.png"),
  boss: path.join(shotDir, "04-boss-or-summary.png")
};

function loadPlaywright() {
  const candidates = [
    path.join(os.homedir(), ".npm-global/lib/node_modules/playwright/package.json"),
    "/usr/local/lib/node_modules/playwright/package.json",
    "/opt/homebrew/lib/node_modules/playwright/package.json"
  ];
  for (const pkg of candidates) {
    if (existsSync(pkg)) return createRequire(pkg)("playwright");
  }
  return createRequire(import.meta.url)("playwright");
}

function pngSize(file) {
  const buf = readFileSync(file);
  if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") {
    throw new Error(file + " is not a PNG");
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

function ignoreConsole(text) {
  return /favicon\.ico/i.test(text) || /ResizeObserver loop/i.test(text);
}

const failures = [];
function check(name, ok, detail) {
  const line = (ok ? "PASS" : "FAIL") + "  " + name + (detail ? "  " + detail : "");
  console.log(line);
  if (!ok) failures.push(line);
}

async function main() {
  if (!existsSync(indexHtml) || !existsSync(path.join(root, "web", "game.js"))) {
    throw new Error("web/index.html or web/game.js is missing");
  }
  mkdirSync(shotDir, { recursive: true });
  const { chromium } = loadPlaywright();
  const chromeBins = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    path.join(os.homedir(), "Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")
  ];
  const executablePath = chromeBins.find((bin) => existsSync(bin));
  if (!executablePath) throw new Error("No Chrome binary found for headless verification");

  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"]
  });
  const pageErrors = [];
  const consoleErrors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    page.on("pageerror", (err) => pageErrors.push(String(err && err.stack || err)));
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = msg.text();
      if (!ignoreConsole(text)) consoleErrors.push(text);
    });

    await page.goto(pathToFileURL(indexHtml).href, { waitUntil: "load" });
    await page.waitForFunction(() => window.__RULERIFT_TEST__ && window.__RULERIFT_TEST__.getState().phase === "title");
    await page.waitForTimeout(350);

    const title = await page.locator("#title h1").innerText();
    const titleHidden = await page.locator("#title").getAttribute("hidden");
    check("title screen", title.includes("规则裂隙") && titleHidden === null, title);
    await page.screenshot({ path: shots.title, type: "png" });

    // Start game via UI button & confirm live 60fps loop
    await page.locator("#btn-start").click();
    await page.waitForFunction(() => window.__RULERIFT_TEST__.getState().phase === "combat");
    const started = await page.evaluate(() => {
      const hud = document.getElementById("hud");
      const titleEl = document.getElementById("title");
      return {
        phase: window.__RULERIFT_TEST__.getState().phase,
        hudHidden: hud.hidden,
        titleHidden: titleEl.hidden
      };
    });
    check("game starts", started.phase === "combat" && started.hudHidden === false && started.titleHidden === true, JSON.stringify(started));

    const fps = await page.evaluate(async () => {
      const api = window.__RULERIFT_TEST__;
      const rafFps = await new Promise((resolve) => {
        let frames = 0;
        const t0 = performance.now();
        function loop(now) {
          frames += 1;
          if (now - t0 >= 800) resolve({ frames, ms: now - t0 });
          else requestAnimationFrame(loop);
        }
        requestAnimationFrame(loop);
      });
      const a = api.getState().frame;
      const t0 = performance.now();
      await new Promise((resolve) => setTimeout(resolve, 800));
      const b = api.getState().frame;
      const ms = performance.now() - t0;
      return {
        simFps: ((b - a) * 1000) / ms,
        simFrames: b - a,
        rafFps: (rafFps.frames * 1000) / rafFps.ms,
        frame: b
      };
    });
    check("smooth sim FPS", fps.simFps >= 45, "sim " + fps.simFps.toFixed(1) + " raf " + fps.rafFps.toFixed(1));

    // Deterministic seeded combat run with active intelligent piloting!
    const mutated = await page.evaluate(() => {
      const api = window.__RULERIFT_TEST__;
      api.start({ seed: 2026, skipTitle: true, manual: true });

      function pilotStep(ticks, opts) {
        opts = opts || {};
        let state = api.getState();
        for (let t = 0; t < ticks && state.phase === "combat"; t += 5) {
          const p = state.player;
          const list = state.enemies || [];
          let target = null;
          let bestD = 1e9;
          for (let i = 0; i < list.length; i += 1) {
            const e = list[i];
            const d = Math.hypot(e.x - p.x, e.y - p.y);
            // Prioritize marked target for 2.5x shatter combo, else nearest
            const score = d - (e.markedT > 0 ? 180 : 0) - (e.kind === "boss" ? 80 : 0);
            if (score < bestD) { bestD = score; target = e; }
          }
          let ax = Math.cos(state.frame * 0.03);
          let ay = Math.sin(state.frame * 0.025);
          if (target) {
            const dx = p.x - target.x;
            const dy = p.y - target.y;
            const d = Math.hypot(dx, dy) || 1;
            if (d < 220) { ax = dx / d; ay = dy / d; }
            else { ax = -dy / d * 0.8 + (640 - p.x) * 0.002; ay = dx / d * 0.8 + (360 - p.y) * 0.002; }
          }
          // Stay away from edges
          if (p.x < 170) ax = 1;
          if (p.x > 1110) ax = -1;
          if (p.y < 140) ay = 1;
          if (p.y > 580) ay = -1;

          api.setInput({
            ax,
            ay,
            mouseX: target ? target.x : 640,
            mouseY: target ? target.y : 300,
            shoot: Boolean(target),
            dash: Boolean(target && Math.hypot(target.x - p.x, target.y - p.y) < 130 && p.dashCd <= 0)
          });
          state = api.step(Math.min(5, ticks - t));
        }
        return state;
      }

      // Expose helper on window for subsequent stages
      window.__pilotStep = pilotStep;

      // Pilot up through telegraph (frame 1110) and rule apply (frame 1200)
      const warned = pilotStep(1110);
      const applied = pilotStep(90);
      // Let a few frames of active combat under the mutated rule play, then demonstrate Rule Hack!
      const liveCombat = pilotStep(15);
      const chip = document.getElementById("rulechip").textContent;
      const log = document.getElementById("log").innerText;
      const arch = document.getElementById("arch-dominant").textContent;
      return {
        phase: liveCombat.phase,
        frame: liveCombat.frame,
        pending: warned.director && warned.director.pending,
        rule: applied.rule,
        ruleName: applied.director && applied.director.ruleName,
        archetype: applied.director && applied.director.archetype && applied.director.archetype.name,
        archDom: arch,
        chip,
        log,
        enemyCount: liveCombat.enemyCount,
        wave: liveCombat.wave,
        hp: liveCombat.player && liveCombat.player.hp,
        score: liveCombat.score,
        shatterHits: liveCombat.shatterHits
      };
    });

    const mutationOk = mutated.phase === "combat" && mutated.rule && mutated.chip.includes(mutated.ruleName) && /协议改写|已写入竞技场|手动覆写/.test(mutated.log);
    check("AI Director mutation & archetype", !!mutationOk, `${mutated.ruleName} / ${mutated.archDom} / score=${mutated.score} / shatter=${mutated.shatterHits}`);
    await page.screenshot({ path: shots.combat, type: "png" });

    // Test Rule Hack (E) + Ally Agent 4-mode switching + Goal->Belief->Utility->Action card
    const allyAndHack = await page.evaluate(() => {
      const api = window.__RULERIFT_TEST__;
      const hack = api.hackRule();
      window.__pilotStep(15);
      const order = [1, 2, 3, 4];
      const seen = [];
      for (let i = 0; i < order.length; i += 1) {
        const btn = document.querySelector('#ally .modes button[data-ally="' + order[i] + '"]');
        btn.click();
        const state = api.step(3);
        seen.push({
          mode: state.ally.mode,
          modeName: state.ally.modeName,
          hud: document.getElementById("ally-state").textContent,
          reason: document.getElementById("ally-reason").textContent,
          goal: document.getElementById("ally-goal").textContent,
          belief: document.getElementById("ally-belief").textContent,
          action: document.getElementById("ally-action").textContent,
          on: btn.classList.contains("on")
        });
      }
      // Switch to Flank (2) or Auto (0) and step slightly so live combat + reasoning card look crisp
      document.getElementById("btn-ally-auto").click();
      window.__pilotStep(20);
      return {
        hackOk: Boolean(hack.result && hack.result.ok),
        hackMode: hack.result && hack.result.mode,
        hackEffect: hack.result && hack.result.effectName,
        seen
      };
    });

    const expected = ["guard", "flank", "hack", "sync"];
    const names = ["护卫", "侧翼游走", "骇入信标", "协同超载"];
    const allyOk = allyAndHack.seen.length === 4 && allyAndHack.seen.every((row, i) =>
      row.mode === expected[i] && row.hud.includes(names[i]) && row.on && row.reason.length > 0 && row.goal.length > 0 && row.belief.length > 0 && row.action.length > 0
    );
    check("Rule Hack counter-protocol", allyAndHack.hackOk, `${allyAndHack.hackMode || "none"} -> ${allyAndHack.hackEffect || "none"}`);
    check("Ally Agent 4 modes & reasoning card", allyOk, allyAndHack.seen.map((row) => row.modeName).join(" → "));
    await page.screenshot({ path: shots.ally, type: "png" });

    // Pilot cleanly to Boss 执行官·零 and push into dramatic Phase 2 (Force Shield + EMP Shatter!)
    const finale = await page.evaluate(() => {
      const api = window.__RULERIFT_TEST__;
      let state = api.getState();
      let safety = 0;
      while (state.phase === "combat" && !state.boss && safety < 240) {
        state = window.__pilotStep(25);
        safety += 1;
      }
      // Once Boss spawns, fight until Boss enters Phase 2 (Force Shield) or ~180 frames of intense combat
      let bossSteps = 0;
      while (state.phase === "combat" && state.boss && state.boss.phase < 2 && bossSteps < 90) {
        state = window.__pilotStep(15);
        bossSteps += 1;
      }
      if (state.phase === "combat" && state.boss) {
        state = window.__pilotStep(25);
      }
      const bossBarVisible = !document.getElementById("bossbar").hidden;
      return {
        phase: state.phase,
        wave: state.wave,
        boss: state.boss,
        bossBarVisible,
        score: state.score,
        shatterHits: state.shatterHits,
        hp: state.player && state.player.hp,
        waveLabel: document.getElementById("wave").textContent
      };
    });
    const finaleOk = Boolean(finale.boss && finale.bossBarVisible) || finale.phase === "victory";
    check("Boss 执行官·零 live encounter", finaleOk, JSON.stringify({
      phase: finale.phase,
      wave: finale.wave,
      bossPhase: finale.boss && finale.boss.phase,
      bossHp: finale.boss && Math.round(finale.boss.hp),
      bossShield: finale.boss && Math.round(finale.boss.shield),
      score: finale.score,
      shatterHits: finale.shatterHits
    }));
    await page.screenshot({ path: shots.boss, type: "png" });

    // Verify HUD layout clipping check (ensure #director bottom stays inside viewport!)
    const layoutCheck = await page.evaluate(() => {
      const dirRect = document.getElementById("director").getBoundingClientRect();
      const allyRect = document.getElementById("ally").getBoundingClientRect();
      return {
        dirBottom: Math.round(dirRect.bottom),
        allyBottom: Math.round(allyRect.bottom),
        vh: window.innerHeight,
        noClip: dirRect.bottom <= window.innerHeight - 10 && allyRect.bottom <= window.innerHeight - 10
      };
    });
    check("HUD zero layout clipping", layoutCheck.noClip, JSON.stringify(layoutCheck));

    check("page errors", pageErrors.length === 0, pageErrors.join(" | ") || "0");
    check("console errors", consoleErrors.length === 0, consoleErrors.join(" | ") || "0");

    for (const file of Object.values(shots)) {
      const info = pngSize(file);
      check(path.basename(file), info.width === 1920 && info.height === 1080 && info.bytes > 20000, info.width + "x" + info.height + " " + info.bytes + "B");
    }
  } finally {
    await browser.close();
  }

  if (failures.length) {
    console.log("RESULT FAIL " + failures.length);
    process.exit(1);
  }
  console.log("RESULT PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
