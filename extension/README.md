# 宝可梦捕捉助手扩展

这是一个 Chrome Manifest V3 扩展原型。侧边栏提供控制、状态和本地备份功能，游戏仍在原页面中运行。内容脚本仅在 `https://pokecatch-online.app/*` 页面上运行。

## 使用独立测试存档

1. 在 Chrome 中创建一个单独的测试个人资料，不要在游戏中登录真实账号，并在其中开始新的游客存档。
2. 在该个人资料中打开 `chrome://extensions`，开启“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择仓库中的 `extension` 文件夹。
4. 打开 `https://pokecatch-online.app/` 并进入游客存档，然后点击工具栏中的“宝可梦捕捉助手”图标打开侧边栏。

扩展设置和最近的异色活动保存在当前 Chrome 个人资料的扩展存储中。扩展不会启动本地网页服务器。

## 本地存档备份

侧边栏的“导出存档备份”会将当前存档写入仓库的 `backups/` 文件夹，文件名包含 UTC 时间戳。首次导出时，Chrome 会要求一次性授权现有 `backups` 文件夹；后续导出复用授权并保留旧备份。“恢复最新备份到本地存档”会在用户确认且退出游戏账号后，将最新文件写回当前浏览器的本地存档并刷新页面。备份文件不会上传，也会被 Git 忽略。

最近活动从游戏保存的野生或静态对战敌人读取异色标记和 UID。拥有相同 UID 的异色宝可梦可确认捕获；敌人从存档消失且没有匹配记录时，结果显示为未捕获。游戏可能在两次存档之间完成遭遇，因此部分遭遇无法观察到。

名称使用 [PokéAPI 的物种名称数据](https://github.com/PokeAPI/pokeapi/blob/master/data/v2/csv/pokemon_species_names.csv)，按全国图鉴编号离线查找简体中文名称。无法匹配的编号保留显示。

## 代码结构

- `content.js` 负责共享状态、存档读取、消息和页面变化监听，以及通用页面操作。
- `features/capture-planner.js` 根据本地遭遇索引和游戏存档计算目标关卡。
- `features/auto-catch.js` 通过游戏按钮应用计划，并从存档确认捕获。
- `encounter-index.js` 和 `species-rates.js` 保存游戏客户端版本对应的遭遇与捕获率数据。
- `features/team-rotation.js` 负责练级轮换、等级上限和队伍拖放。
- `features/berries.js` 负责树果续用、到期调度和消耗品页面操作。
- 功能脚本先于 `content.js` 加载，通过共享上下文访问状态和通用操作。新增脚本时也需要更新 `manifest.json` 和侧边栏的重新连接脚本列表。

## 当前功能

- 侧边栏从游戏存档读取循环关卡，并按地区纵向列出；还显示待生效队伍替换、最近的异色活动。
- “自动捕捉”默认目标为“大针蜂”；输入中文名称或全国图鉴编号可搜索本地图鉴建议。规划器结合本地遭遇数据、存档的解锁进度、图鉴和树果加成，估算当前条件下的关卡遭遇占比。它选择一个已解锁关卡并通过游戏按钮设置循环。循环选择会保留。
- “传说漫游捕捉”追踪存档中的漫游目标，并在侧栏显示该目标的累计漫游遭遇次数（读取 `legTries` 中按物种编号记录的值）。
- 概率旁的信息图标显示计算过程。目标遭遇率按各路线野生场次除以全轮总步骤数，再乘以该路线目标在野生遭遇中的占比，各路线结果相加。捕获成功率指遭遇后单次投球成功的估算，提示显示基础率、当前树果倍率和结果。
- 当前轮遭遇率使用存档中已生成的步骤列表。训练家、道具、治疗等步骤计入总步骤数。此值包含已走过的步骤，按当前条件估算。
- 游戏客户端根据关卡定义生成野生和训练家步骤，并随机插入部分道具步骤。规划时使用索引中的野生次数，尚未生成的步骤总数可能变化。当前轮的步骤类型直接来自存档的 `adv.nodes`。
- 规划器根据本地时间和客户端天气规则估算可用地点。时间、天气或存档变化后会重新规划。没有可用地点时显示原因。预计捕获成功率根据物种基础捕获率和当前捕获加成计算，特殊遭遇和重复捕获可能不同。
- 自动捕捉期间优先使用金色蔓莓果，缺货时使用普通蔓莓果。若目标尚未捕获且谜芝果能提高估算遭遇占比，规划器也可使用谜芝果。已有同类加成时不会主动覆盖。
- 规划器使用客户端 build `b5e3438c97` 的本地索引。关卡估算按野生战斗次数加权。特殊事件、进化修正、稀有度树果和部分动态规则尚未完整模拟，显示的概率可能与游戏实际值不同。数据更新后需要重新生成索引。
- “自动练级轮换”是独立开关。助手读取游戏存档中的队伍和等级，按已解锁的章节计算上限。游戏写入存档后，助手比较章节、轮数和步骤，只在步骤变化时检查等级。开启开关时也会立即检查一次。侧边栏显示替换双方的名称和等级；队伍改动会在下一个宝可梦中心生效。
- “自动化”区域包含队伍轮换和自动吃树果。自动吃树果默认关闭，开启后会在经验和金钱加成到期时使用背包中的凰梨果和兰萨果。其他加成可单独启用，稀有度调整选项互斥。
- 树果数量和加成到期时间从游戏存档的 `items` 和 `buffs` 读取。助手根据加成到期时间安排下一次检查，并在游戏存档或页面变化时重新检查，通过冒险页面的“消耗品”按钮使用树果。需要切换页面时，操作结束后返回之前的页面。消耗品折叠时会临时展开并在操作后恢复。助手不会主动叠加时间，也不会替换尚未到期的同类加成。捕获加成优先使用金色蔓莓果，缺货时使用普通蔓莓果。
- 使用后会等待存档确认。若未确认，请检查游戏页面并关闭后重新开启自动吃树果。游戏界面变化可能影响按钮识别。
- `save-bridge.js` 在页面的 MAIN 环境中监听游戏对 `gachamon-save-v1` 的写入，并通知扩展重新读取存档。备份恢复会直接修改该存储项。更新扩展后，请重新加载游戏页面以安装监听脚本。
- Extension feature traces automatically append to `debug/extension-diagnostics/capture-trace.ndjson` while capture, berry automation, team rotation, save backup/restore, or other extension actions are being used; idle extension time is not traced. Logging continues when the side panel is closed and has no entry cap. On first use or after permission expires, select `debug/extension-diagnostics` in Extension Diagnostics; entries are buffered in extension storage until permission is granted. Traces include feature actions and relevant run state, not the full game save.

修改文件后，在 `chrome://extensions` 重新加载扩展，并刷新游戏标签页。

## 更新遭遇索引

下载游戏公开的应用脚本和简体中文语言脚本后，运行下列命令。参数分别为应用脚本路径、客户端构建编号和语言脚本路径。

```sh
node scripts/build-encounter-index.cjs /path/to/app.js BUILD_HASH /path/to/lang-zh-Hans.js
```

生成器从公开定义提取本地索引，不读取玩家存档。更新版本时也应核对捕获率数据和规划器的天气、条件规则。
