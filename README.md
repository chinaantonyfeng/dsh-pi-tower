# PI TOWER（派塔台）

在一个界面里调用七个 AI 编程命令行助手：**Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode / MiniMax Code**。

> 本项目是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的**第三方插件**，
> 不是 DeepSeek 官方出品，也未获其背书。已在 DSH **0.3.0-rc.5** 上验证；
> DSH 官方声明目前处于 developer preview，会有兼容性破坏性变更。

## 它做什么

- **统一对话**：像聊天一样给任意一家派任务，支持会话续接、回顾、复制。
- **模型中心**：一份通道清单统管六家的模型与通道（vectide / MiniMax 国内 / TeleAI；也支持指向你自己的 new-api 之类统一网关，按 `/v1/models` 实时目录选模型）。默认以各家 CLI 自己的配置为准 —— 只有你明确「设为默认」时才写回并先备份；MiniMax Code 保持用它自家的 MiniMax。
- **模型枢纽（可选，需要 apihub 网关）**：在派塔台设置里直接管渠道 / 供应商、模型池，以及六个席位（Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode）各自能用哪些模型、默认模型和思维档位；点一次「应用并同步六席」，每席独立令牌、默认模型与模型表就写进各自 CLI 的配置（写前自动备份）。思维档位下拉从模型元数据读取，不让你手打。**MiniMax Code 直连 MiniMax 官方，不进枢纽、不发令牌、不记枢纽账**，在页面里单独一张固定卡片说明。详见下文「模型枢纽」。
- **内置飞书 IM（可选）**：五个席位（Claude Code / Codex / Pi / OpenCode / MiniMax Code）可直接扫码接入自己的飞书机器人。飞书里发的消息由该席位回答并回发飞书，同时在派塔台留下完整记录；**同一个飞书聊天永远对应同一条线程与同一个 CLI 会话**，电脑端点开同一条会话就能接着聊。电脑端直接发的话只留在电脑端，不会发到飞书。详见下文「飞书接入」。
- **Codex 对话 ↔ 终端同步**：对话页和终端页签共用同一个 Codex 线程；在终端里继续聊，回到对话页会自动合并显示；从终端新建的会话也会把会话号回填到当前线程；两边同时占用同一会话时会明确提示，而不是误报「上一轮没退干净」。
- **长对话不卡**：输入框只更新它自己 —— 打字不会重画整段对话，也不会每次按键都把全部会话重新存一遍。
- **输入框「＋」是一个菜单**：「添加」图片或视频、看产物清单；「指令」压缩上下文、新建对话、停止这一轮、历史会话、导出为 Markdown、本会话成本、全部指令。键盘 ↑/↓ 选、Enter 执行、Esc 关闭。「压缩上下文」是让这家把当前对话压成一份交接摘要，再开一条新会话只带摘要继续（旧对话留在历史里）。
- **统一终端**：真终端（xterm + node-pty），带 TUI 页签。
- **交付产物直接看**：agent 回答里提到的文件、这一轮新写 / 改过的交付物都会变成可点的卡片 —— 60px 高的文件卡（类型图标 + 文件名 + 类型 / 大小），点开是面板内预览浮层：文本 / 代码看全文，图片可放大，视频 / 音频带控制条，PDF / 网页在画框里预览（网页跑在沙箱里）；「本轮产物」自动跳过隐藏目录、追踪底账、提示词、备份等内部文件，清清爽爽。表头的「产物」按钮列出这次对话提到的与该家工作目录里最近的产物。
- **OpenUI 卡片（试验）**：输入 `/openui <问题>` 让模型用 OpenUI Lang 把回答画成可交互卡片，点卡片上的按钮可把诉求填回输入框再追问。试点功能，不保证省 token，默认不开启。
- **审批卡片**：要动你的文件，先问过你。
- **状态可见**：侧栏状态点、「谁在飞」浮标、右侧提问刻度。
- **收尾不靠进程「自觉」**：七个席位都以自己「本轮结束」的信号收尾（Claude 的 `result`、Pi 的 `agent_settled`、Codex 的 `turn.completed` / `turn.failed`、MiniMax Code 的 `exec.completed`，其余三家以输出流结束为准），进程若迟迟不退出会在宽限期后回收并记日志 —— 不会出现「CLI 已经答完、面板还一直显示工作中」。
- **运维小工具**：体检（`/health`）、自动任务（`/bots`）、角色（`/persona`）、诊断（`/diag`）。
- **七席升级提示**：只读检查七个 CLI 是否有新版本；有新版时在左侧栏该席位行尾和体检列表里显示绿色向上小箭头，鼠标悬停可见「已装 → 最新」。只提示、不自动升级。详见下文「七席升级提示」。
- **自动发现**：装好插件就能找到本机已装的 CLI；没装的会告诉你怎么装。
- **随附装机技能**：`skills/pi-tower/SKILL.md` —— 让 DSH 照着它帮你装 CLI、配模型、逐个验证。

面板只做接入与呈现，**不替任何一家做决定**：各家自己的模型与权限仍由它们自己的配置决定。

## 安装

1. 先装好 DeepSeek Harness，并确认能正常对话（本项目在 **0.3.0-rc.5** 上验证）。
2. 装上它，二选一：
   - **对 DSH 说一句话就行，不用先下载**：「用 `plugin_manager` 的 `install_bundle` 安装
     `git+https://github.com/chinaantonyfeng/dsh-pi-tower.git#<main 的完整 40 位提交号>`」。
     提交号让 DSH 自己取：`GET https://api.github.com/repos/chinaantonyfeng/dsh-pi-tower/commits/main` 里的 `sha`
     （或 `git ls-remote https://github.com/chinaantonyfeng/dsh-pi-tower main`）。
     仓库根目录就是插件包，不需要 `path:`；DSH 装插件时会先问用户同意。
   - **手动**：把本仓库下载或克隆到本机任意目录（例如 `D:\dsh-pi-tower`），
     在 DSH 里 **插件（Plugins）→ 添加插件（Add plugin）** 选这个目录。
3. 重启 DSH（或在插件页把派塔台关一次再开），然后对 DSH 说：
   「照 pi-tower 技能帮我把七家装好并配好模型」。
   你只需要提供一个 API key，并同意它代你跑安装命令。

> **给 DSH agent**：安装后如果提示有依赖的构建脚本待允许（`node-pty`），把脚本名给用户看、得到同意后再重试
> （插件页「允许这些脚本并重试」，或 `install_bundle` 的 `approvedBuilds`）。
> 装完请读 `skills/pi-tower/SKILL.md` 并照它装七家 CLI、配模型：每一步先把命令给用户看并得到同意，密钥不要回显。
> 以后要更新，就换成 main 的新提交号再装一次（只有钉完整提交号的 Git 来源才能更新）。

## 依赖

- DeepSeek Harness（验证过 0.3.0-rc.5）
- Node.js（`node-pty` 是原生模块；若终端页签提示未安装，在插件目录执行 `npm i`）
- npm 依赖（`npm i` 自动安装）：`node-pty`、`@xterm/xterm`、`@xterm/addon-fit`，以及飞书接入用的 `@larksuiteoapi/node-sdk`、`qrcode`
- 七家 CLI 各自安装（命令表在 `skills/pi-tower/SKILL.md`）
- 可选：apihub 网关（只在使用「模型枢纽」时需要，见下一节）

## 模型枢纽（可选，需要 apihub 网关）

「模型枢纽」页是 apihub 网关的管理前台。apihub 是一套独立的 Go 网关（OpenAI Chat / OpenAI Responses / Anthropic Messages 三协议入口，按席位令牌做模型 ACL，并记录用量），**网关核心已单独开源：[chinaantonyfeng/dsh-apihub](https://github.com/chinaantonyfeng/dsh-apihub)**（MIT；只有网关与 REST 管理接口，不含 Web 控制台 / 对话台）。本仓库不重复分发它的源码 —— 没接 apihub 时这一页只会显示「网关不可达」，派塔台其余功能不受影响。

接法：

1. 自己准备一个 apihub 网关（默认监听 `http://127.0.0.1:3111`），拿到它的管理令牌（通常是网关数据目录里的 `hub.tok`）。
2. 在派塔台配置里写清三件事：

   ```yaml
   router:
     baseUrl: 'http://127.0.0.1:3111'   # 六家 CLI 的 baseUrl 与枢纽管理接口同址
     tokenEnv: LLM_ROUTER_KEY           # 公共回退令牌所在的凭据名（各席用自己的令牌时会被覆盖）
   hubAdminTokenFile: '<apihub 数据目录>/hub.tok'
   ```

   也可以把 `hubAdminTokenFile` 换成在 DSH 凭据库设置 `HUB_ADMIN_TOKEN`（或写 `router.adminTokenFile`）。
3. 重载插件后打开左侧「模型枢纽」，依次：**渠道 / 供应商**（名称、协议、baseUrl、API key、优先级、启用）→ **模型池**（上游模型 id、显示名、上下文长度）→ **席位分配**（勾选每席可用模型、选默认模型与思维档位）→ **同步与用量** 里点「应用并同步六席」。
4. 同步会为六个席位各建一个 apihub agent 与独立令牌（`zh-…`，只存在本机 `~/.dsh/ai-panel-hub.json`，页面只显示尾号），并把令牌 / 默认模型 / 模型表写进 Claude Code、Codex、Hermes、Pi、OpenClaw、OpenCode 的配置，全部写前备份。**OpenClaw 的网关是独立常驻服务**，它读 `~/.openclaw/.env` 的 `LLM_ROUTER_KEY`，同步时会一并更新该键并在没有 OpenClaw 轮次运行时重启它的网关。
5. MiniMax Code（mcode）不支持外来 API，**不参与**这套分配：它继续直连 MiniMax 官方，用自己的配置和官方模型（MiniMax-M4 / MiniMax-M3.1-Flash / DeepSeek-Flash，以已装版本为准）。

> 安全提醒：枢纽的席位令牌与上游 API key 都是凭据。派塔台不回显上游 key 明文；`ai-panel-hub.json`、各 CLI 的配置备份与 `hub.tok` 都不要提交到公开仓库。

## 飞书接入（可选，内置 IM）

不用另装 IM 插件：派塔台自带飞书长连接适配器，把飞书消息接到对应席位的对话引擎上，人在外面也能继续用同一个智能体。**支持五个席位：Claude Code、Codex、Pi、OpenCode、MiniMax Code**；Hermes、OpenClaw 请用它们各自的官方飞书插件，不在内置范围内。

### 能做什么

- **同一会话**：同一个飞书聊天永远对应同一条线程和同一个原生 CLI 会话（`sessionId` 持久绑定在服务端共享线程里）；在电脑端点开同一条线程可直接接着聊，飞书里再发也还是这个上下文，不会每轮新开。
- **两端都看得到**：飞书入站的消息与回复写进共享线程，派塔台对应席位的「历史」里会出现带「飞书」徽标的会话，每条消息标明来源（飞书 / 电脑端）；电脑端直接发起的消息和回复**只留在电脑端**，不会发到飞书、不镜像、不通知。
- **不抢会话**：每个席位一条串行队列，飞书连发多条会排队；桌面端正在跑同一席位时先等它收尾，再以同一会话续接。
- **白名单**：留空时第一个给这个机器人发消息的用户自动成为主人；之后只响应白名单内的 open_id。群聊默认关闭，可在抽屉里勾选「也接收群聊里 @ 机器人的消息」（只处理 @ 机器人的文本）。
- **输入提示**：收到你在飞书发的文本消息、且该席飞书在线时，给你的消息贴一个飞书内置 `OnIt` 表情（敲键盘的小黄人）；回复发出或本轮失败后自动移除；飞书没连接/没启用时不显示。旧机器人若缺「消息表情回复」权限，打开「飞书」抽屉按黄色提示点「扫码开通输入提示权限」，扫码补开后即可（不会新建机器人，也不换会话）。
- 首版只收发**文本**消息；图片、文件、语音暂不处理（会回复一条说明）。

### 扫码接入（推荐）

1. 刷新派塔台，点任一支持席位右上角的「飞书」，打开接入抽屉。
2. 点大号蓝色按钮「用飞书扫码创建机器人」，用飞书 App 扫二维码并在手机上确认。派塔台通过飞书官方 SDK 自动创建自建应用、开启机器人，并预填权限（私聊/群 @ 收消息、机器人发消息、消息表情回复）与长连接事件订阅 `im.message.receive_v1`；确认后自动保存凭据并连接。
3. 状态胶囊变绿「已连接」后，在飞书里私聊这个机器人即可。
4. 打开派塔台该席位「历史」，点带「飞书」徽标的线程，就能看到飞书里的对话并接着在电脑端输入。

一个席位一个飞书机器人应用。已有自建应用可展开「已有飞书应用？手动填写凭据」填 App ID / App Secret（需开启机器人能力、长连接事件订阅 `im.message.receive_v1`、机器人发消息权限并发布版本）。重新扫码创建会替换该席位当前保存的凭据，但不会删除已有会话记录。

### 数据与隐私

- 飞书应用凭据只保存在本机 `~/.dsh/ai-panel-im.json`：接口只回显 App ID 与「是否已保存密钥」，**App Secret 永不回传、不回显、不进日志/仓库/对话**。
- 共享线程与消息保存在 `~/.dsh/ai-panel-threads.json`，浏览器通过 `/dsh-ai-panel/shared-threads` 增量同步；两者都不在发布包内。
- 只有来源为飞书的回合会调用 `im.v1.message.create` 把回复发回原飞书聊天；电脑端同步与写入绝不调用飞书发送接口。
- 飞书长连接由本机主动连出，无需公网回调地址；依赖 `@larksuiteoapi/node-sdk` 与 `qrcode`（`npm i` 安装，不随仓库分发源码）。

## 七席升级提示（只读）

- 面板定期检查七个 CLI 是否有新版：六家 npm 包（Claude Code / Codex / Pi / OpenClaw / OpenCode / MiniMax Code）查询 npm registry 的 `latest`（npmmirror 优先、npmjs 兜底）；Hermes 查询 GitHub `releases/latest` 与 `commits/main`，同时识别正式 release 更新与 main 源码提交前进。
- 已装版本来自各 CLI 的 npm manifest 或 `<cli> --version`；版本比较兼容 semver 与日期版本（如 `2026.12.10 → 2026.12.20`）。
- 有新版时：左侧栏该席位行尾出现**绿色向上小箭头**（悬停提示「已装 x，最新 y」；位于 DSH 图钉左侧，折叠栏贴在图标角上），面板「体检」列表的版本号旁也有同款箭头；已是最新则不显示。
- 检查结果在服务端缓存 5 分钟（全部失败 60 秒后重试），前端每 5 分钟刷新；`GET /dsh-ai-panel/updates?refresh=1` 可强制重查。网络不可达只是不显示箭头，不影响对话。
- **只提示，不自动升级、不改任何 CLI 配置、不写盘**；请按各 CLI 自己的方式升级，升级后最多几分钟箭头自动消失。

## 已知限制

- 七家 CLI 的安装命令**尚未在全新机器上逐一验证**。
- Hermes 选默认模型需要用户交互（`hermes model`）。
- Codex 的 `wire_api` 取值依服务商而定。
- MiniMax Code（mcode）仍在 0.x，参数与输出格式可能变化；面板不列出它的历史会话；面板只保证把图片随 `--file` 送到，**模型看不看得见图由模型决定**。
- 图片附件目前只接入了四家（Codex、Claude Code、Hermes、MiniMax Code）；Pi、OpenCode、OpenClaw 的图片暂时传不过去。
- 面板**只读**密钥（DSH 凭据库 / 环境变量 / `~/.mmx/config.json`），从不写入任何一家的记忆库。
- 「模型枢纽」的同步是**用户明确点击「应用并同步六席」**时才会写各 CLI 配置的例外（写前备份；上游 key 只写进 apihub，由它加密存库）。
- 交付产物通道**只读**，只允许读取各家自己工作目录里的白名单类型文件；代码类文件只打开所在文件夹、不会被执行；产物卡片识别回答里写出的绝对路径，此外「本轮产物」按修改时间自动发现，并用目录 / 文件名启发式过滤内部文件（不判断内容级相关性，策划稿等自己起名像交付物的文件仍可能列出）。

## 目录

| 路径 | 内容 |
|---|---|
| `index.js` | 服务端：七个 agent 的接入、路由、自动发现 |
| `client.js` | 面板界面 |
| `feishu-im.js` | 内置飞书 IM：服务端共享线程存储、长连接适配器、扫码创建机器人与输入提示表情 |
| `updates.js` | 七席升级检查：npm / GitHub 最新版本查询、已装版本探测与比较（只读） |
| `model-hub.js` | 模型中心：路由目录同步、各家模型表与默认模型写入 |
| `hub-admin.js` | 模型枢纽后端：apihub 管理代理、渠道 / 模型 / 席位分配、六席令牌与配置同步 |
| `discover.js` | 在本机寻找已安装 CLI 的可执行文件 |
| `artifacts.js` | 交付产物的只读服务（文件预览、清单、打开所在文件夹） |
| `cordis.patch.yml` | DSH 插件挂载配置 |
| `icons/` | 七家 CLI 的标识图标（第三方，详见第三方声明） |
| `static/` | 捆绑的前端资源：xterm，以及 OpenUI 试验功能的浏览器渲染包（第三方，详见第三方声明） |
| `skills/pi-tower/SKILL.md` | 装机与配置技能（给 DSH agent 读） |
| `docs/DETAIL.md` | 详细说明 |

## 许可与政策

- [LICENSE](LICENSE) —— MIT
- [OPEN_SOURCE_POLICY.md](OPEN_SOURCE_POLICY.md) —— 完全开源；可修改、可再分发、可商用，**须注明出处**
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) —— 第三方代码、图标与商标声明

## 声明

本项目与 DeepSeek、Anthropic、OpenAI、Nous Research、MiniMax 及本项目接入的各 CLI 厂商**无关联**，
未获其授权或背书。所有被接入的命令行工具由用户自行安装、使用并承担相应费用与条款。
