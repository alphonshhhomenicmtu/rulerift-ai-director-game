# 开发笔记：20 秒导演，16 条单测

这篇给周一的开发向帖子用，也给自己对齐。玩法长文还在 `GAME_DESIGN_SPEC.md`，那份仍是 160 秒、八条规则的设计锁。浏览器和 `tests/test_director_agent.mjs` 已经不是那本。`web/` 和 `tests/` 不由这篇改。

60 秒预告 `docs/rulerift-trailer-60s-1080p.mp4` 用的是 2026-11-27 23:28 那四张实机图，配音 `zh-CN-YunxiNeural`。口播大约 244 字，讲四张画像、E 键反制、EMP 2.5 倍破盾、执行官三段。

同一份静态页已经在 GitHub Pages，能直接玩。魔搭创空间地址还没有，周一上传后再补。

- 仓库：https://github.com/alphonshhhomenicmtu/rulerift-ai-director-game
- 可玩页：https://alphonshhhomenicmtu.github.io/rulerift-ai-director-game/
- 六页 PDF：https://alphonshhhomenicmtu.github.io/rulerift-ai-director-game/rulerift-showcase-deck.pdf
- 60 秒预告：https://alphonshhhomenicmtu.github.io/rulerift-ai-director-game/rulerift-trailer-60s-1080p.mp4

## 量到的数

- 模拟步进 `1/60` 秒。无头验证记录仍是模拟 **59.8 FPS**。这次没有重跑 `scripts/verify_game.mjs`。新截图角标写「本地 60FPS」，那是界面字。文案里不要写成 59.9，也不要写成「稳定 60 帧」。
- `node --test tests/test_director_agent.mjs`：**16 过，0 挂**。2026-11-27 再跑一遍，16/16，`duration_ms` 76.4。
- `python3 -m pytest tests/test_studio_server.py -q`：**6 passed in 0.40s**。这 6 条锁页面、静态资源、预检和畸形输入。`/api/director` 仍断言 `glass-cannons`、签名 102、`durationSec == 20`。响应里的 `archetype.id` 只要求落在四张画像里。不要把这 6 条说成浏览器规则书的锁。
- 导演周期 `CYCLE = 1200` 帧，等于 **20 秒**。预告 `TELEGRAPH = 90` 帧，等于 **1.5 秒**。第 1110 帧写日志，第 1200 帧才把规则写进场地。

单测不锁模型句子。它锁这些事：遥测桶、没开枪时命中沿用 0.4、窗口最多 120 桶、贴角选出重力倒转且不重复当前规则、高命中选出弹射壁、一轮先预告再落地、下一轮必须换规则、手动覆写会翻转重力、四张画像和反制倾向、反制协议的劫持与翻转、NaN 不污染遥测、队友四个模式、效用分、状态机、护盾 Boss 上的 2.5 倍 EMP 标记、公开快照字段。

## 四张画像

`web/ai_director.js` 里 `ARCHETYPES` 只有这四张，雷达只亮得分最高的一张：

| id | 中文 | 反制倾向 |
| --- | --- | --- |
| `kiter` | 游击风筝手 | 赏金潮，逼你进场 |
| `fortress` | 墙角堡垒 | 重力倒转，把人清出墙角 |
| `rusher` | 激进突击 | 镜像分身，打乱贴脸集火 |
| `marksman` | 精准点射 | 弹射壁，改弹道 |

单测「archetype classifier distinguishes all 4 player styles」把四种样本都喂过。截图 02 雷达是游击风筝手，场地是弹射壁。两件事可以同时成立：画像看拉扯，规则看命中。

## 浏览器导演实际看什么

过去 20 秒收进 120 个桶，每桶 10 帧。桶里累的是速度、贴角、射击、命中、拉扯距离、承伤、冲刺。窗口满了就丢最老的桶。

六条闭集，中文名就显示在日志里：

| id | 中文 | 单测里见过的倾向 |
| --- | --- | --- |
| `gravity` | 重力倒转 | 贴角高时命中。落地后 `gravitySign` 乘 -1 |
| `ricochet` | 弹射壁 | 命中高、权重落到这条带时命中。贴角样本的下一轮也落到它 |
| `overclock` | 超频区 | 在闭集里，这条笔记不另编一条未测的阈值 |
| `clones` | 镜像分身 | 贴脸突击的反制倾向 |
| `emp` | 电磁迷雾 | 公开快照测过 `ruleName` |
| `bounty` | 赏金潮 | `force("bounty")` 会写「手动覆写」，并带上拉扯和承伤 |

不能连着同一条。日志给人看，不给模型看。贴角样本的预告里有「贴角 100%」「命中 0%」「协议改写 → 重力倒转」，落地那行是「已写入竞技场」。

## 反制协议

E、右键、HUD 按钮是同一条。单测名字写的是 INVERT 和 HIJACK。

预告窗口里发动，零消耗劫持，还没落地的那条按劫持文案生效。规则已经写进场地再按，是风险互换，把当前规则翻成反制版。日志要能匹配「反制协议」。

六条反制的中文名在 `HACK_EFFECTS`：零重悬浮反制、超导折射反制、全域超频反制、代码覆写反制、声呐透视反制、赏金劫持反制。截图 03 是弹射壁翻过去的「超导折射反制」。

## 队友

键位 1 到 4 写入模式：`guard` 护卫、`flank` 侧翼游走、`hack` 骇入信标、`sync` 协同超载。导演不改模式。

玩家锁了模式，效用分先让位。没锁时自己打分，**0.35 秒**才重算一次。每帧重算的话，按钮高亮会闪。

协同超载不是按下去就炸。单测把充能放在 40%，状态停在非 ult，理由里能看到「充能 40%」。满了才放，放完充能归零。

EMP 破盾不是这个充能键。`AllyAgent.SHATTER_MULTIPLIER = 2.5`。目标是还带着护盾的执行官时，`empMark.shatterBossShield === true`，`empMark.multiplier === 2.5`。理由里写「2.5x」。普通怪也会被标成 2.5 倍，但单测盯的是护盾 Boss。截图 04 是阶段 II，横幅写协同体 EMP 破盾、2.5x 碎盾。

状态机测过：接战开枪、血低先撤、信标骇入、超载清充能、被打倒后重组。公开快照另外覆盖目标、信念、效用、行动。

## 执行官·零

出生宣告是「执行官·零 · 降临」。血量比例降到 0.72 进入阶段 II，力场护盾，横幅写 EMP 破盾触发 2.5x。降到 0.36 进入阶段 III，裂隙过载，全向弹幕。HUD 把阶段 I 写成「协议巡检」。这三段没有单独的 node 断言，是 `web/game.js` 里的血量阈值。对外不要说单测锁死了三段血线。

## 和创空间 HTTP 不要写成一局

`python app.py` 还是 `0.0.0.0:7860`。`GET /` 读 `web/index.html`，另外有 `/api/health`、`POST /api/director`、`POST /api/ally`。没装 Gradio 就没有 `/console`。

服务端 `pick_rule` 用的是另一本八条：玻璃炮台、低重力裂隙、脉冲黑视、悬赏烙印、镜像步、禁弹斋、庇护环、连锁税。血量低于 0.35 偏庇护环，命中高且承伤低偏玻璃炮台。签名和「前三格才采纳偏向」那套公式还在 `app.py`。工作室那 6 条把 `glass-cannons` 和签名 102 断言住了，所以旧书还在测试里，不是已经删掉。

**浏览器这 16 条不导入 `app.py`。** 周一对人讲浏览器。别把「残血进庇护环」写进同一篇玩法介绍。

没密钥时浏览器导演不发请求。密钥不进日志、不进页面、不进 `web/`。

## 还没抹平的坑

1.5 秒预告太短，第一局会觉得导演在针对人。针对是读出来的，教程没有。

设计稿、HTTP 八条、浏览器六条，三处还没合成一本。周一投稿以浏览器和 `test_director_agent.mjs` 为准。八条那本要嘛删，要嘛单独标成未接入，别留在对外帖里。GitHub Pages 上的是浏览器那本。创空间地址周一上传后再补。
