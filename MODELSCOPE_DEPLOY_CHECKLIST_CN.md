# 创空间部署核对（2026-11-27）

对照的是当天拉下来的两份官方材料，不是 Hugging Face 的 Space 卡。

- 部署字段表：`https://modelscope.cn/api/v1/studios/deploy_schema.json`
- 快速创建：`https://www.modelscope.cn/docs/studios/quick-create`（根目录放 `ms_deploy.json`）
- Docker 创空间：`https://modelscope.cn/docs/studios/docker`（进程听 `0.0.0.0:7860`，文档写端口改不了）

`app.py` 和 `tests/` 这轮没改。下面的判断按现有启动器写。

## 平台到底读哪个文件

| 别人嘴里的名字 | 魔搭创空间现在要不要 |
| --- | --- |
| `ms_deploy.json` | 要。快速创建并部署读这个。已经放在仓库根。 |
| `configuration.json` | 不要。schema 里没有这个文件名。模型仓库的 `config.json` 是另一回事，别混进来。 |
| `README.md` 顶部 YAML（`sdk:` / `app_port:`） | 不要。那是 Hugging Face Space 的卡片。魔搭的 SDK、镜像、硬件在创建页和 settings 接口里，不靠 README frontmatter。 |

根目录 `ms_deploy.json` 现在是：

```json
{
  "sdk_type": "docker",
  "resource_configuration": "platform/2v-cpu-16g-mem",
  "port": 7860
}
```

没有写 `MODELSCOPE_API_KEY`。密钥进了 git 就收不回来。没密钥时接口 `source` 仍是 `deterministic`。

## 四种 sdk，哪一种对得上这棵树

| sdk_type | 平台要求 | 这棵树 |
| --- | --- | --- |
| `static` | 根目录要有已经构建好的 `index.html`。不做编译。schema 还要求 `base_image`。文档示例漏了 `base_image`，以 schema 为准。 | 源码树的页面在 `web/`，不能直接当静态站根。`scripts/export_static_studio.sh` 会铺一份 `dist-static/`，那份才是 Plan B。 |
| `gradio` | 根目录 `app.py`，平台按 Gradio 直接跑。必须带枚举里的 `sdk_version` 和 `base_image`。 | `python app.py` 起的是 uvicorn，Gradio 只挂在 `/console`。`requirements.txt` 锁的是 `gradio==5.23.1`，schema 枚举里没有 5.23.1（相邻是 5.20.1 和 5.29.0）。不改锁、不改成 `demo.launch()`。 |
| `streamlit` | 根目录 `app.py` 得是 Streamlit。 | 不是。 |
| `docker` | 根目录 `Dockerfile`。容器里服务必须在 `0.0.0.0:7860`。`port` 必填。schema 写 docker 不要带 `sdk_version`。保留端口里有 8080、5000、9090，7860 不在禁单上，Docker 文档也要求对外就是 7860。 | 对得上。`app.py` 默认 `PORT` / `GRADIO_SERVER_PORT` 都回落到 7860，host 已是 `0.0.0.0`。 |

源码树的主路径仍是 docker。Gradio 探针不是主站。Docker 要阿里云绑定和实名；过不了就走下面的静态 Plan B，不要改 `app.py`。

## 上传前自己勾

1. `ms_deploy.json` 的 `port` 保持 7860。不要在创空间环境变量里把 `PORT` 设成 8080。
2. `Dockerfile` 用官方登记镜像 `modelscope-registry.cn-beijing.cr.aliyuncs.com/modelscope-repo/python:3.10`，入口 `python -u app.py`。这轮没有在本机把镜像 build 出来。
3. Docker 创空间要先完成阿里云账号绑定和实名。文档写了，没过审镜像构建不会开始。
4. 免费档用 `platform/2v-cpu-16g-mem`。xGPU 两档要另外申请，这局模拟用不到。
5. 环境变量若要加，只加在创空间面板：`MODELSCOPE_API_KEY`（或 `MODELSCOPE_TOKEN` / `MODELSCOPE_ACCESS_TOKEN`）、可选 `MODELSCOPE_MODEL`。不要写进 `ms_deploy.json`。社区笔记说 docker 模式下 JSON 里的 `environment_variables` 不生效，schema 却还留着这个字段。面板为准。
6. 打开后先看 `GET /api/health`，再玩 `/`。`/console` 只有镜像里装上了 Gradio 才有。
7. 对外玩法仍是浏览器那六条。`POST /api/director` 还能返回旧规则 `glass-cannons`。创空间跑起来也不等于两本书已经合成一本。
8. 地址还没有。清单写完不等于已经上线。

## Plan B：零 Docker 的静态创空间

Docker 创空间卡在实名时，不要把整棵仓库传上去。静态站只认**上传根上的** `index.html`，源码在 `web/` 里，平台找不到。

```bash
bash scripts/export_static_studio.sh
```

脚本会清空并重写 `dist-static/`，放进这六份：

| 文件 | 作用 |
| --- | --- |
| `index.html` | 从 `web/index.html` 拷出，引用仍是同目录的 css / js |
| `style.css` `game.js` `ai_director.js` `ally_agent.js` | 浏览器这一局的全部逻辑 |
| `ms_deploy.json` | `sdk_type: static`，免费 CPU，`base_image` 用 schema 枚举里的 `ubuntu22.04-py311-torch2.9.1-modelscope1.35.0`。不写 `port`，不写 `sdk_version`，不写密钥 |

上传时把 `dist-static/` **里面**的文件放到创空间根，不要连同仓库根那份 docker 的 `ms_deploy.json` 一起盖过去。两份配置各管各的包。

静态包没有 `/api`，没有 `/console`，也没有 Qwen。导出的 `game.js` 把 `probeBackend()` 开头直接 return，避免一打开就去打 `/api/health` 然后在控制台留一条 404。`web/game.js` 没改，Docker 那条仍会探测。玩法还是浏览器里那六条、四张画像、E 键反制、2.5 倍破盾。旧的八条 HTTP 规则不会出现，因为根本没有 `app.py`。

导出的 `index.html` 多了一行 `rel="icon" href="data:,"`。不加的话，无头 Chrome 用 HTTP 打开时会自己去要 `/favicon.ico`，静态服务器回 404，控制台就多一条 error。`web/index.html` 没有这行。

2026-11-27 跑过 `bash scripts/export_static_studio.sh`。无头 Chrome 分别打开本地 HTTP 根和 `file://dist-static/index.html`：控制台 0 error、0 warning，标题是「规则裂隙：AI导演协议 · RuleRift」，`#view` 和开始按钮都在。同一次 `node --test tests/test_director_agent.mjs` 16 过 0 挂（69.1 ms），`pytest tests/test_studio_server.py` 6 过（0.31 s）。`web/game.js` 没有那句 Static Studio 注释。

## 这轮明确没做

- 没改 `app.py`、`requirements.txt`、`web/`、`tests/`。
- 没把 README 改成 Hugging Face frontmatter。
- 没在本机 `docker build`。周一推上去之前，那一步还欠着。
