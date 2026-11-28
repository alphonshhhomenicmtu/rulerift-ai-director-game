# 规则裂隙：AI导演协议 / RuleRift

ModelScope 创空间启动器。浏览器里的 ~60fps (59.8 FPS measured) 肉鸽由 `web/index.html` 提供，本目录只负责把页面送到 **7860** 端口，并给出 AI 导演 / 队友 Agent 的 HTTP 口。

Contest: ModelScope × 盛趣 AI+∞ 第三期 AI造游戏，race 394。报名周一 2026-12-01 12:00 CST 截止，提交 18:00 CST 截止。概念帖见 `CONCEPT_POST_CN.md`，要在报名截止前发出。

浏览器静态页已经挂在 GitHub Pages，能直接玩。魔搭创空间地址还没有，周一上传后再补进这篇。

- 仓库：https://github.com/alphonshhhomenicmtu/rulerift-ai-director-game
- 可玩页：https://alphonshhhomenicmtu.github.io/rulerift-ai-director-game/
- 六页 PDF：https://alphonshhhomenicmtu.github.io/rulerift-ai-director-game/rulerift-showcase-deck.pdf
- 60 秒预告：https://alphonshhhomenicmtu.github.io/rulerift-ai-director-game/rulerift-trailer-60s-1080p.mp4

## Run

```bash
cd domestic/modelscope-ai-game-s3
pip install -r requirements.txt
python app.py
```

Open `http://127.0.0.1:7860/`.

- 有 `web/index.html` 时直接送这个文件，同目录下的脚本和样式走静态挂载。
- 文件还没落盘时，`/` 返回一页占位，不往 `web/` 里写任何东西。
- `GET /api/health` 看游戏口是否就绪、模型是离线还是已配置。
- Gradio 探针在 `/console`。机器上没装 Gradio 时游戏口和 `/api/*` 照常工作，创空间镜像会按 `requirements.txt` 装上。

## Offline director

不配置密钥时，`POST /api/director` 与 `POST /api/ally` 走纯函数，响应里 `source` 为 `deterministic`。算法和三组对照包写在 `GAME_DESIGN_SPEC.md`。帧循环不要等待这两个接口。

## Optional Qwen / ModelScope proxy

```bash
export MODELSCOPE_API_KEY=...          # 也认 MODELSCOPE_TOKEN / MODELSCOPE_ACCESS_TOKEN
export MODELSCOPE_MODEL=Qwen/Qwen2.5-7B-Instruct
export MODELSCOPE_BASE_URL=https://api-inference.modelscope.cn/v1
python app.py
```

上游失败、超时（8 秒）或返回的 `ruleId` / `action` 不在闭集里时，自动退回同一套纯函数。模型不能改 mutator 数值。密钥不会写进响应。

## What lives where

| 文件 | 谁动 |
| --- | --- |
| `web/**` | 引擎，不要从启动器这边改 |
| `tests/**` | 无头校验 |
| `app.py` `requirements.txt` `GAME_DESIGN_SPEC.md` `README.md` `CONCEPT_POST_CN.md` `DEV_NOTE_CN.md` | 创空间与设计 |
| `ms_deploy.json` `Dockerfile` `MODELSCOPE_DEPLOY_CHECKLIST_CN.md` | 创空间部署核对。仓库根是 Docker。静态 Plan B 由 `scripts/export_static_studio.sh` 写到 `dist-static/` |

设计正文：`GAME_DESIGN_SPEC.md`。导演遥测环和队友状态机：`DEV_NOTE_CN.md`。
