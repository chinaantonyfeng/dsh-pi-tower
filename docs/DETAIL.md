# 派塔台（PI TOWER）· 详细说明

> 一个 DSH 插件，把本机的 **8 个 CLI agent** 收进同一个界面：统一对话、统一终端、统一放行、统一续飞。
> 它**不自研 agent 能力** —— 只做接入与呈现。你配的仍然是各家 CLI 自己的模型与权限。

版本：`1.90.2`（UI 迭代号 `v93`）。

## 1.90.2 更新：环境声明（DSH ≥ 0.4.0-rc.2）

- 仅更新对 DSH 的最低要求与验证版本：`package.json` / `package-lock.json` 的 `engines.dsh` 由 `>=0.4.0-rc.1` 改为 `>=0.4.0-rc.2`，README 与测试断言同步。业务功能、界面与 1.90.1 完全一致（UI 迭代号仍 `v93`）。

## 1.90.1 更新：明亮主题适配（UI 迭代号 v93）

- **修复切到明亮主题后的可读性**：派塔台此前大量引用 DSH 宿主不存在的旧主题变量，并以暗色值兜底，明亮主题下各席回复文字变成浅灰、模型枢纽轮廓看不清。本版在面板各容器内把旧变量名桥接到宿主真实主题变量（`--dsw-alias-label-primary/secondary/tertiary`、`--dsw-alias-border-l2`、`--dsw-alias-card-fill`、`--dsw-alias-bg-base`、`--dsw-specific-input-major` 等），明暗两套主题自动跟随。
- **状态色与控件双主题**：错误 / 成功 / 警告 / 提示与文字对比色改为亮、暗两套语义变量（`--ap-*`），飞书接入抽屉内联色一并接入；原生下拉框与选项去掉写死的 `color-scheme: dark` 与深色底，改为随主题变化。模型枢纽 `HUB_CSS` 内 51 处灰蓝半透明描边 / 底色改走主题色阶（亮色用深蓝灰、暗色保持原值），卡片边框改用 `--dsw-alias-border-l3`，亮色下轮廓清晰；席位彩色文字在亮色下适当压暗。
- **不变**：席位、模型枢纽、飞书的功能与逻辑不变；`engines.dsh` 仍为 `>=0.4.0-rc.1`；`npm test` 仍覆盖 13 个测试文件。面板徽标 **v93**。

---

## Kimi Code 第八席（1.90.0 起）

- **新增席位 `kimi`（Kimi Code）**：`discover.js` 的 `AGENTS` 增第八项（`bin: kimi`、`pathKey: kimiPath`、`cwdKey: kimiCwd`，安装命令 `npm i -g @moonshot-ai/kimi-code@latest`），并可识别 `<prefix>/node_modules/@moonshot-ai/kimi-code/dist/main.mjs`；`ai_panel_setup` 体检同步显示第八席。
- **对话走无头 stream-json**：`kimi -p --stdin --output-format stream-json`，提示词走 stdin（UTF-8），`--model` 选它 config.toml 里的模型别名，`-S <session_id>` 续原生会话；命令行不传权限旗标，也不传思考旗标——思维档位改由面板在起进程前写进 Kimi 自己的 `config.toml` `[thinking] effort`（见下文 Kimi 能力与边界）。新增独立 `createKimiParser`，`session.resume_hint` 是本轮正常结束信号；没有它的 exit 0 也按未完成隔离（`shouldQuarantineReply` 名单加 `kimi`）。
- **模型下拉**：`kimiModels` 只读 `~/.kimi-code/config.toml`（`KIMI_CODE_HOME` 可覆盖）的 `default_model` 与 `[models."别名"]` 表名；面板不读取它的 providers / 凭证字段。只在这两处写它自己的 `config.toml`（写前备份）：用户选择思维档位时改 `[thinking] effort`；模型枢纽点「应用并同步七席」时重写 `[models.*]` 别名表与 `[providers.apihub]`、更新 `default_model`（见下节）。「设为默认」对 Kimi 是灰的。
- **第八席 · Kimi Code（本地增量：已纳入模型枢纽第七席）**：`HUB_CLIS` 仍六家（Kimi 的模型下拉照旧读自己 `config.toml` 的 `apihub/<模型>` 别名表，不经过 `hubOptions`）；`HUB_SEATS` 新增 `kimi`（OpenAI Chat，`prefix: apihub/`），拥有自己的 agent `win-kimi` 与独立令牌，进入七席分配矩阵、同步报告与用量统计。面板启动 Kimi（对话与终端页签）时优先把 `hubSeatToken('kimi')` 注入 `routerTokenEnv(config)`（默认 `LLM_ROUTER_KEY`），还没分配席位令牌时才回落到 DSH 凭据库里该名字的公共 router 令牌；令牌只在子进程环境里，不落进 Kimi 配置文件。Kimi 仍不进内置飞书五席与 `/openui` 试点白名单。
- **图标与文案**：新增 `icons/kimi.png`（**用户指定的官方 Kimi 图标**：黑色圆角方底 + 白色 K + 右上蓝点，由用户提供的 160×160 透明 PNG 缩为 128×128 RGBA，透明边保留）；图标地址统一由 `client.js` 的 `iconUrl(cli)` 生成并带 `v=3` 版本号、图标路由改为 `no-cache`，换图后刷新即可见；`client.js` 增 Kimi 面板/图标/标签/示例/会话存储/权限单选项，`DrawnMark` 有 Kimi 专属 K 字线稿防回落 Codex；总览、体检、首页标题改为八席 / 八家。`updates.js` 的 `UPDATE_TARGETS` 增 `kimi`（npm `@moonshot-ai/kimi-code`）。
- **生效边界（1.90.0 起）**：Kimi Code 第八席已随 1.90.0 正式发布（发布仓 dsh-pi-tower、GitHub、Gitee 同一提交，徽标 v92）；本地已部署代码需重载或重启 DSH 后新面板才加载第八席。

### Kimi Code 纳入模型枢纽第七席（1.90.0 起）

用户反馈「模型枢纽没有 Kimi Code」。核对：Kimi 此前已经接 apihub（`config.toml` 的 `[providers.apihub]` + 14 个 `apihub/<模型>` 别名），但用的是公共 `LLM_ROUTER_KEY`（agent `win-router`），不在枢纽席位清单里，因此不出现在拓扑图、用量卡、席位分配与同步报告。现已作为第七个枢纽席位接入（该批改动随 1.90.0 正式发布）：

- **`hub-admin.js`**：`HUB_SEATS` 增加 `{ key: 'kimi', label: 'Kimi Code', protocol: 'OpenAI Chat', prefix: 'apihub/' }`（七席：claude / codex / hermes / pi / openclaw / opencode / kimi）；`SEAT_EFFORT_LEVELS.kimi = [low, medium, high, xhigh, max]`；`summarizeHubUsage` 按 `win-kimi` 归属用量；`ensureHubSeats` 为 Kimi 创建/复用 agent 与独立令牌并写 ACL。
- **`model-hub.js`**：新增 `writeKimiConfig(hub, config, options)` —— 只重写 `[providers.apihub]`（`type = "openai"`、`base_url = router.baseUrl + "/v1"`、`api_key_env = LLM_ROUTER_KEY`）与 `[models."apihub/<id>"]` 别名表，顶层 `default_model` 放在第一个表头之前；保留注释、`[thinking]` 与别家 provider，写前备份 `config.toml.bak-<时间>.pre-modelhub`，内容一致不写。`syncRouterModels` 追加 Kimi 段（目录刷新时同步别名表，不动默认模型）；`SYNCERS.kimi` 接入 `syncModelHub(config, clis, options)`（`options.defaultModel` 用裸 id，写成 `apihub/<id>`）。`HUB_CLIS` 仍六家，Kimi 下拉继续读 `~/.kimi-code/config.toml` 别名表。
- **`index.js`**：`syncHubSeatConfigs` 增加 kimi 分支（`syncModelHub(config, ['kimi'], { defaultModel: want.defaultModel })`）；对话（handleChat）与终端（ptySpecRaw）启动 Kimi 时都改为 `hubSeatToken('kimi') || credentialValue(routerTokenEnv(config))`：优先 Kimi 自己的席位令牌，未分配时回落公共 router 令牌。
- **`client.js`**：`HUB_SEAT_ORDER` 加 `kimi`；`HUB_SEAT_META.kimi = { name: 'Kimi Code', role: '长上下文编程与多步工具调用', rgb: '163,230,53' }`（草绿色语义色，仅用于数据可视化）；枢纽页文案「六席 / 六个」统一为「七席 / 七个」；拓扑图 `.hb-map-grid` 改 flex 居中、节点各占 1/3（7 节点排成 3+3+1，末行居中）；用量卡 `.hb-usage-grid` 改 `repeat(auto-fit, minmax(260px,1fr))`（宽屏 4 列，7 张排成 4+3）。MiniMax Code 仍是直连固定卡。
- **回归**：新增 `tests/kimi-hub.test.mjs` 7 项（七席清单与分配保存、win-kimi 用量归属、`writeKimiConfig` 行为/幂等/备份/错误默认、source 契约、界面契约、包元数据）；`tests/hub-polish.test.mjs` 文案与语义色数同步为七席/八色；`tests/kimi-seat.test.mjs` 更新为「Kimi 是枢纽第七席、HUB_CLIS 仍不含它、环境注入优先席位令牌」。
- **本机实装**：经 apihub 管理 API 创建 `win-kimi` agent、独立令牌与全 14 个模型的 ACL（默认 `deepseek-v4.1-flash-1214`），并把席位分配写入 `~/.dsh/ai-panel-hub.json`（写前备份）——与面板 `ensureHubSeats` 写出的结构一致；令牌不落日志、不写入 config.toml。历史经 `win-router` 的旧用量不追认。

## 1.90.0 更新：Kimi Code 第八席、模型枢纽第七席与界面精修

- **Kimi Code 成为第八席**：新增席位 `kimi`（Kimi Code，`~/.kimi-code/config.toml`），统一对话、终端、体检、升级提示（npm `@moonshot-ai/kimi-code`）、模型下拉与思维档位（写 `[thinking] effort`）全部接入；图标用用户指定的官方 Kimi 图标（`icons/kimi.png`）。详见下方「Kimi Code 第八席（1.90.0 起）」。
- **模型枢纽扩到七席**：新增第七席 Kimi Code（独立 agent `win-kimi` 与独立令牌，`HUB_CLIS` 仍六家，Kimi 的模型下拉读自己 `config.toml` 的 `apihub/<模型>` 别名表）；拓扑图 7 节点排成 3+3+1 末行居中、用量卡 7 张、指标与页签分母按席位数计算。
- **模型枢纽视觉统一（A 方案）**：`HUB_CSS` 与 `HubPanel` 展示层收敛为安静管理台——去渐变/光斑/毛玻璃/蓝紫硬编码，紧凑状态头，暖橙作唯一主行动色，薄荷绿只作正常态，语义色保留；接口、状态与分区不变。详见下方「模型枢纽视觉统一（本地，第二批）」。
- **席位面板 unslop 精修**：品牌暖橙作唯一行动/焦点色、薄荷绿只作状态灯、更多菜单收纳次级动作、内联线条图标、统一字号/圆角/数字格式，详见下方「席位面板视觉规范（本地，unslop 精修）」。
- 面板徽标更新为 **v92**；`engines.dsh` 仍为 `>=0.4.0-rc.1`；`npm test` 覆盖 13 个测试文件。
## 1.89.0 更新：品牌 logo、思维强度滑杆、并发自卡修复与更省的版本检查

- **品牌 logo 定稿**：顶栏「派塔台」前显示定稿品牌图（深蓝圆角终端窗 + 暖橙提示符 + 薄荷绿光标）；包图标（`./icon`）与随包资源改为 `brand/` 下的定稿 PNG（1024/512/180/80/40 与 `brand/README.md`），旧 `icon.svg` 不再被引用。
- **模型下拉 + 思维强度滑杆**：模型下拉后紧跟「思维 · 当前档位」按钮，点开浮出强度滑杆，详见下方「能力一览 · 对话」。
- **移除输入框上方的四个快捷按钮**：原先四个把提示词骨架填进输入框的按钮已删除；空状态的三张示例卡、「＋」菜单、附件与工具条保持不变。
- **版本检查降频**：八席升级检查成功缓存由 5 分钟改为 **2 小时**（插件启动时先只读查一次）；前端每 2 小时且仅在页面可见时检查，切回前台超过 2 小时才补查；`?refresh=1` 手动强制重查仍立即执行。
- **并发自卡修复**：断线后孤儿回收、定时任务超时真正停掉子进程、飞书排队提示与等待上限、浏览器共享队列跨标签/刷新续发与 45 秒无心跳提示，详见下方「并发自卡修复（1.89.0 起）」。
- **席位面板视觉精修（本地增量，unslop 审视后实施）**：品牌暖橙 `>` 作唯一行动/焦点强调色、薄荷绿 `_` 仅作进行中状态灯，去掉青色发光/渐变；顶栏主次分组（新对话为主按钮，飞书/导出/体检/高级设置收进「⋯」更多菜单）；统一字号/字重/圆角与前后空格；工具与控件图标换成内联线条 SVG；成本与 token 数字统一格式；详见下方「席位面板视觉规范（本地，unslop 精修）」。模型枢纽页原本保留自己的蓝紫设计系统，随后已按用户选择的 A 方案单独完成第二批「模型枢纽视觉统一（本地）」，逻辑不变。
- 面板徽标更新为 **v91**；1.88.2 的 DSH ≥ 0.4.0-rc.1 声明、1.88.1 气泡修复、1.88.0 七席输出保护均保留。

## 席位面板视觉规范（本地，unslop 精修）

> 依据：用 [heydamir/unslop](https://github.com/heydamir/unslop)（Damir Sokolovsky，CC BY 4.0）对 Claude Code 席位实拍 + `client.js` 样式源码做的只读审视；用户批准后按报告实施，只动本地 `ai-panel/client.js`，不升版本、不推远端。第一批仅席位面板与侧栏/浮层（`GLOBAL_CSS`、`ARTIFACT_CSS`、`PANEL_CSS`）；模型枢纽页（`HUB_CSS`）在第二批单独收敛（见下方「模型枢纽视觉统一（本地，第二批）」）；飞书配置抽屉的飞书蓝装饰不在两批范围内。

- **取色只认品牌**：`GLOBAL_CSS` 顶部为 `.ap-panel / .ap-effort-pop / .ap-plus / .ap-hud / .ap-art-lb` 定义 `--ap-accent:#d99a6c`（品牌暖橙提示符 `>` 的色值）、`--ap-accent-soft/line/ring`、`--ap-ok:#7ee0c6`（品牌薄荷绿光标 `_` 的色值）与 `--ap-font`。暖橙只用于主行动（「新对话」实底按钮）、焦点/选中（思维滑杆填充与表盘、右侧刻度当前项、飞书来源小字）；薄荷绿只用于进行中/就绪小圆点（侧栏忙碌点、HUD 点、体检 work 点）。席位面板内不再出现 `#38bdf8/#22d3ee/#7dd3fc` 青色、彩色渐变、外发光或 `drop-shadow`。
- **安静的状态**：不做整图呼吸/脉冲动画（`@keyframes ap-pulse` 已删除）；侧栏忙碌点只留一枚静态薄荷绿小点；顶中 HUD 胶囊改中性底 + 细边 + 浅阴影；思考中标题不再做字距/呼吸；「运行中」只保留顶栏（转圈 + 文字）与 HUD，不再在输入框右侧重复「运行中…」。断线检测与 HUD 上报逻辑不变。
- **字体与字号**：面板根节点带 `lang="zh-Hans"`，字体栈 `--ap-font` 以 `Microsoft YaHei UI / Microsoft YaHei / PingFang SC / Noto Sans SC …` 明确服务中文；字号收为 11 / 12 / 13.5 / 15 / 20 五档，字重 400 / 500 / 700（标题 700），中文标签去掉宽字距；等宽字体只用于代码、版本号、时间/数字等；状态栏改界面字体 + `tabular-nums`。
- **顶栏分组**：`ap-brandmark`（logo + 品牌名）→ `ap-ver` 的顺序保持不变（由 `panel-brand-logo` 回归保护）。可见按钮：总览、历史 N、产物、终端/返回对话、⋯（更多）与主按钮「新对话」；飞书（仅支持的席位）、导出为 Markdown（有消息时）、体检、高级设置/收起设置收进 `⋯` 下拉菜单（`.ap-menu`，角色 `menu/menuitem`，`aria-expanded`，点击外部或 Esc 关闭）。
- **图标**：新增内联 `QuietIcon`（24 网格、1.6 描边、随文字色）替代文本符号：工具族 `▤ ✎ ⌕ ☑ ⇗`、折叠箭头 `▾ ▸`、审批 `✓ ✕`、待办 `✓ ▸ ○`、排队 `↑ ×`、附件移除 `×`、发送 `↑`、＋ 按钮、跳转底部 `↓`、历史会话删除 `×`；导出 Markdown 文本里的 `▸` 等属文件内容，保留。
- **金额与数字**：`formatUsd` 千分位 + 两位小数（非零且不足 $0.01 显示 `< $0.01`）；`formatTokens` 万级以上用 k、百万级以上用 M 两位小数。每轮回答末尾的「成本 ≈ $…」已删除，只在底栏状态行显示最近一轮金额，右栏「本轮成本」、`/cost`、导出 Markdown 共用同一格式。
- **其他**：主按钮/控件高度统一 26px、圆角 8px（卡片与浮层 12px）；输入卡外壳 12px；发送钮与输入框共用 `--ap-radius:8px`（删除原先被覆盖的 `border-radius:50%` 死声明）；`.ap-link:hover` 兜底色提亮为 `#e2e8f0`；权限下拉标签去掉「（慎用）」字样（授权告警仍由 seat 配置/飞书说明承载）；运行中占位符改为「正在运行…（Enter 把消息插进这一轮，点右下角停止）」。
- **未改（第一批）**：助手回答留在画布、用户右对齐单一底色气泡、logo/品牌图形、各席业务逻辑与权限取值。回归见 `tests/unslop-polish.test.mjs`；`tests/think-bar.test.mjs` 的青/渐变断言已同步为暖橙与纯色。模型枢纽页样式另见下节第二批。

## 模型枢纽视觉统一（本地，第二批）

> 用户确认「只是界面改动不需要升级版本」并选择 A 方案（完整收敛一轮）后实施；只动本地 `ai-panel/client.js` 的 `HUB_CSS` 与 `HubPanel` 展示层，当时只动本地（自 1.90.0 起并入正式发布）。所有接口、状态、分区与按钮行为原样保留。

- **去模板味**：`HUB_CSS` 里 26 处渐变（含页面底纹、Hero 网格加径向光晕、按钮/页签/图标底色）、`hb-grad` 渐变标题字、背板模糊、伪元素光斑全部删除；页面底色改回透明；`box-shadow` 只剩暖橙焦点环（`0 0 0 2px/3px var(--ap-accent-ring)`）；旧 `.hb-blue/cyan/green/amber/rose/violet` 调色硬编码变量删除。
- **紧凑状态头替代营销 Hero**：`<h1>` 改为「模型枢纽」20px/700，旁边是网关在线/不可达、管理接口已连接/未连接、网关地址状态签；下面一句说明「七个席位共用一套模型入口…」；三个动作（主按钮「应用并同步七席」、次按钮「刷新状态」「管理渠道」）与四条安全说明保留为小字；七席拓扑图保留并降噪（节点 11px、细线连接、薄荷绿状态点）。
- **品牌色与语义色分工**：`.ap-hub` 加入 `GLOBAL_CSS` 的 `--ap-accent/--ap-ok/--ap-font` token 选择器；暖橙只用于主按钮实底（深色字 700）、选中页签/勾选芯片/拓扑核心的柔色描边与焦点环；薄荷绿只用于在线、就绪、成功与正常态文字/圆点；警示黄、错误玫瑰红保留为状态色；**席位与协议语义色不改**——`HUB_SEAT_META` 七席 rgb 仍驱动拓扑节点 logo、用量占比条（`.hb-usage-seg`）、用量卡着色、进度条（`.hb-usage-bar>span`）与 token 数着色，只把发光去掉；四张统计卡图标改为中性色。
- **字体/字号/字重/圆角**：`.ap-hub` 用 `var(--ap-font)`、13.5px；字号只留 **11 / 12 / 13.5 / 15 / 20px**（原 9.5–35px 共 15 档），字重只留 **400 / 500 / 700**（原含 650/680/720/750/760 共 8 种），`letter-spacing` 与 `text-transform` 全部清除；圆角只留 **8px（控件/标签/图标块）、12px（卡片/面板/浮层）、50%（圆点）、2px（图例色块）**（原 20 种）；主按钮、次按钮统一 30/32px 高。
- **数字格式统一**：token 数（累计、占比图例、每席总量、输入/输出、最近请求、上下文长度）改走席位页同一套 `formatTokens`（`1.80M / 180k / 18.0k`）；请求次数、失败次数仍走 `hubCompact`；金额展示不涉及（枢纽页不显示美元成本）。
- **保留不动**：五个分区（总览与用量 / 渠道·供应商 / 模型池 / 席位分配 / 同步与记录）、所有 `hubCall` 接口与参数、表单单据、编辑/删除/保存/应用并同步流程、加载态与每 8 秒静默刷新、最近请求表、直连 MiniMax Code 说明卡、空态与错误提示逻辑。回归见 `tests/hub-polish.test.mjs`。

## DSH 版本声明对齐（1.88.2）

- 派塔台目前在 **DeepSeek Harness 0.4.0-rc.1** 上使用并验证；本版起最低要求、`package.json` / `package-lock.json` 的 `engines.dsh`、README 与技能说明统一为 **≥ 0.4.0-rc.1**，不再沿用旧版声明。
- 只更新版本声明与说明文字，不改业务逻辑；面板徽标更新为 **v90**。此前 1.88.1 的用户气泡修复、1.88.0 的七席异常输出保护与 1.87.2 的路由准入均保留。

## 长任务异常输出保护（1.88.0 起）

**目标**：七个席位在长任务里遇到模型重复退化、输出超限、流式中断或失败收尾时，不再把异常正文当成正常答复铺给用户，也不让用户误以为派塔台排版坏了。这是显示与收尾防护，不改变任何 CLI 的模型、会话或工作目录，也不保证模型语义一定正确。

- **一个共同出口**：实时回合的全部 `text` 都经过 `handleChat` 的同一个 `send` → `reply-guard.js`；七席解析器不再各自决定什么能当正常回答。工具、diff、思考折叠、用量、错误原文、产物卡片仍照常保留，已完成的工作不会因隐藏异常正文而撤销。
- **明显重复退化**：正文去空白后至少 4,000 字符，取末尾最多 16,000 字符的 8-gram，若不同片段比例低于 0.22，判为重复循环。流式每新增约 512 字符或单个大块到达时复检；触发后立即停止传输后文本，发一条 `output-guard`，前端清空已拼的异常气泡并改画橙黄色警告卡。警告卡不包含异常原文；原始 rollout / CLI 日志仍在各自磁盘位置，供排障。
- **超长但仍多样**：实时累计超过 200,000 字符，或整条回放超限，折叠为「回复过长」卡，只保留受控开头 1,400 字符 + 结尾 500 字符（总预览有上限）。正常长文档、代码、日志只有超过展示上限才折叠，不因长而被当作重复。
- **失败轮半成品**：任何一席标记错误、失败结果、非零退出（且未报告成功）或缺少正常终结信号时，已流出的文字都改判为「本轮没有正常完成，未完成的回复已隐藏」，不冒充最终答复；没有正文的纯错误不制造多余警告卡，保留原始错误的人话解释。
- **历史与同步同样清洗**：Claude / Codex 原生回放解析、旧版浏览器 localStorage、共享线程、终端「同步到对话」、复制与导出都复用同一口径；共享上传带 `replyIssue` 而不带上万字符异常原文，重载后旧坏消息也不会重新铺开。实时连接若没收到 `done` 就断开、点停止或 fetch 异常，也会把已显示的部分标成未完成并隐藏。

**七席逐项收尾口径（2026-12-27 核对）**

| 席位 | 正常终结（可显示最终答复） | 异常信号（半成品会隐藏） |
|---|---|---|
| Claude Code | `result` 且 `is_error !== true` | `result.is_error:true`、实时 `error`；原生回放 `isApiErrorMessage:true`；退出码非 0；缺少正常 `result` 却已出文字 |
| Codex | `turn.completed`；原生 `task_complete` 的 `error` 为空且 `last_agent_message !== null` | `turn.failed` / `error`；`task_complete.error` 或 `last_agent_message:null`（`max_output_tokens` 等）；缺正常终结，含退出码为 0 的提前退出 |
| Hermes | stdout EOF，进程正常退出 | 非零退出、空闲超时/停止；共用防重复、超长与断线保护。纯文本协议没有结构化完成标志，短且不重复的正常外观文字若被错误以 0 退出，无法与真答复区分 |
| Pi | `agent_settled` 且 `aborted !== true` | `message.errorMessage`；`message.stopReason` 为 `error` / `aborted` / `length`；`agent_settled.aborted:true`；缺正常 settle |
| OpenClaw | JSON 载荷成功且进程正常收尾；也读取 `followUpPayloads` 的长任务最终答复 | JSON 解析失败；`ok:false` / `error`；失败的状态；`meta.error`；`meta.aborted:true`；失败 stopReason；非零退出；缺正常成功载荷 |
| OpenCode | 事件流 EOF，进程退出正常 | `error` 事件、非零退出、停止/超时；共用防重复、超长与断线保护。`step_finish` 只是步骤用量，不当作整轮成功凭证 |
| MiniMax Code | `exec.completed.result.status === "succeeded"` | 非成功状态、错误文本、`result.ok:false`、非零退出；未收到 `exec.completed` 时最后 `flush` 的增量只算半成品，不当最终答复 |

**已知边界**：重复判定是低多样性启发式，不是语义审查；只影响派塔台及内置飞书的显示，不阻止 CLI 自己落盘会话，也不改上游服务。对 Hermes/OpenCode 这类没有独立正常终结信号的协议，极短、内容正常、无错误标记且退出码 0 的不完整文字仍无法绝对识别。1.88.0 通过合成异常/正常样本、七席统一策略、协议与源契约、客户端实际函数块回归；未做真实七家超长任务实机压力验收。

## 短消息气泡不再无谓折行（1.88.1）

- **现象**：派塔台自己的短消息没有换行符，却被提前折成两行，看着像分了两层；不是消息重复、合并或数据内容问题。
- **原因与修复**：旧样式把过窄的 `max-width:78%` 直接放在按内容收缩的气泡 `.ap-bubble.is-user` 上，百分比与 flex 收缩叠加，连 40 字左右的单行也提前折行；把子气泡简单改成 92% 仍会因同样的内在宽度收缩而提前断行。现把唯一的 **92% 上限放到父列 `.ap-turn.is-user .ap-col`**（它的父级有确定宽度），气泡自身为 `width:auto;max-width:100%`：短句按单行自然宽度，超过父列上限后才自然折行，并保留左侧留白。只改用户气泡宽度，不动消息原文、合并去重、右对齐、颜色、圆角、内边距、助手画布或任何会话数据。
- **验证**：用真实客户端提取的样式和用户气泡 DOM，在本机 Edge 无头浏览器实测（文字 13px）。同一句 43 字消息：仅改气泡 92% 时为 517px、2 行；最终把上限放在父列后为 534px、**1 行**（消息列宽 832px / 711px 两种都成立）。640px 窄窗口里的三倍长消息正确折为 5 行、无横向溢出。新增 `tests/user-bubble-style.test.mjs` 锁定父列 92% 上限、气泡自适应与自然换行、不重复渲染用户气泡，以及版本/徽标一致。

## 名字的由来

塔台不替飞机飞，只做三件事：**统一视野**（侧栏一眼看谁在跑）、**统一放行**（审批卡片一处点）、**统一续飞**（会话接续）。
「派」是助手名 π：圆周率不重复，但都在同一个圆上。

## 接入的八个 agent

| 键 | 显示名 | 入口 |
|---|---|---|
| `claude` | Claude Code | `claude`（`--resume` 续会话） |
| `codex` | Codex | `codex`（`resume <id>` 续会话） |
| `hermes` | Hermes | `hermes`（`--resume` 续会话） |
| `pi` | Pi | `pi`（`--session-id` 续会话） |
| `openclaw` | OpenClaw | `openclaw`（`tui --session`） |
| `opencode` | OpenCode | `opencode`（`run --format json` / TUI `-s`） |
| `mcode` | MiniMax Code | `mcode exec --output-format stream-json`（`--session <id>` 续会话）/ TUI `mcode` |
| `kimi` | Kimi Code | `kimi -p --stdin --output-format stream-json`（`-S <id>` 续会话）/ TUI `kimi --session <id>` |

每个 agent 在左侧栏有独立入口 + 独立上下文（各自的会话、模型、权限、思考档），互不串台。

### MiniMax Code（`mcode`）的能力与边界

- **怎么跑**：`mcode exec --output-format stream-json`，每行一个 JSON 对象（都带 `schemaVersion` / `sequence` / `runId` / `sessionId` / `turnId` / `type`）。面板按 `type` 与 `item.type` 泛化分派：**未知类型一律忽略，绝不因形状不认识而崩**。
  - 正文取 `item.completed` 的 `item.content`（`item.type === "agent_message"`）；`item.started` / `item.updated` 的 `contentDelta` 只作为「这一轮被中断、没等到 completed」时的兜底，正常情况下**不重复输出**。
  - `reasoning` 项进「思考」折叠块；`tool_call` 项（`item.toolCall`）变成工具卡片（等参数到齐再出卡，所以卡片带的是真命令 / 真文件名）。
  - `turn.completed` 给 usage，`exec.completed` 是结束判据：**有 `output` 正文 + `status === "succeeded"` + 退出码 0**（面板不只看 usage）。
  - 续接：把上一轮的 `sessionId`（形如 `mvs_<32 hex>`）存进面板自己的会话记录，下一轮传 `--session <id>`；流里会出现 `session.resumed`。
- **提示词走 stdin**（`--input -`，UTF-8）：Windows 把 argv 交给子进程时走 ANSI 代码页，中文会被转坏；而且**只有显式 `-` 才读 stdin**，不带它时无人值守的运行不会卡住等输入。
- **安全上限**：`--timeout`（默认 `30m`，配置键 `mcodeTimeout`，留空 = 关）与 `--max-steps`（默认 `100`，配置键 `mcodeMaxSteps`，`0` = 关）。两者都做形状校验，写错不会变成另一个 argv 词。★ 超时的单位只放行 `ms` / `s` / `m` / `h`（与 mcode 自己的解析一致）：`1d` 会被它直接拒绝、`500ms` 现在能生效；**不带单位的数字一律不传**（mcode 会把它当毫秒，`30` 就成了 30 毫秒）。
- **图片 / 视频抽帧**：`--file <路径>`（可重复；mcode 0.8.2 上限 20 个 / 100 MB，按扩展名识别，`.png/.jpg/.webp/.gif` 归为图片）。★ 面板只保证**文件送到了**；模型自己看不看得见图由模型决定（纯文本模型需要它自己有识图工具）。
- **换工作目录 / 会话被归档**：mcode 不允许把一条会话接到另一个 `--cwd` 上（`Session workspace does not match --cwd`），会话被它归档同样接不上，两种都会让整轮在启动阶段就失败。面板记着每条 mcode 会话是在哪个目录开的：**目录换了就自动新开一条会话并把这段对话带过去**；它明确拒绝时，面板清掉这条会话的记录、说人话，重发一次即可（面板里的历史都在）。
- **模型**：默认**不传 `--model`**（用 mcode 自己的默认模型，它由它自己的配置文件决定）；面板里选了模型才传 `--model minimax/<id>`，**只对本次运行生效，面板不写它的配置**。思考档映射到 `--effort`（`low/medium/high/xhigh/max`；模型不支持时 CLI 自己会给出明确报错）。
- **权限**：`--permission` 只映射两档 —— 默认不传（用 mcode 自己的 `smart`）、面板「全部放行」→ `full`。`ask` 需要 TUI/ACP 宿主，`off` 的语义面板没有验证过，所以**都不提供**。
- **key**：面板只**读** `MINIMAX_API_KEY`（同名环境变量优先，其次 `~/.mmx/config.json`）并作为环境变量传给子进程；**不在面板里跑 `mcode provider set-minimax-key`，也不写它的任何配置文件**。mcode 的非交互 key 配置只有它自带的两条命令（`mcode provider use api-key` / `mcode provider set-minimax-key --api-key-env <环境变量名>`，**不接受命令行明文 key**）。
- **必须用真 `node.exe`**：它的包带一个按「安装时的 Node」编译的原生模块（`better-sqlite3`），Electron 自带的 node 模式会报 `NODE_MODULE_VERSION` 不匹配而整轮失败（实测：同一句 `mcode exec` 在 Electron-as-node 下失败、在真 node.exe 下成功）。所以对话与终端都走面板已经会找的真 `node.exe`（PATH 优先，不写死任何机器路径）。
- **面板不读也不写它的数据目录**（`%USERPROFILE%\.minimax`）：默认模型、会话列表都在它自己那边，面板只做接入与呈现；「设为默认」对它是灰的。

### Kimi Code（`kimi`）的能力与边界

- **入口与运行**：npm 包 `@moonshot-ai/kimi-code`（要求 Node ≥ 24.15，入口 `dist/main.mjs`，能装出 `kimi.cmd` shim）。面板对话与终端都用真实 `node.exe` 启动它的入口（与 mcode 相同，不走 Electron-as-node）。
- **无头协议**：`kimi -p --stdin --output-format stream-json`。stdout 每行一个完整 JSON 对象（不是增量 delta）：`{"role":"assistant","content":"…"}` 是答复；`{"role":"assistant","tool_calls":[{"type":"function","id":"…","function":{"name":"Read","arguments":"{\"path\":\"a\"}"}}]}` 画成工具卡片；`{"role":"tool","tool_call_id":"…","content":"…"}` 是工具返回，不铺进气泡；`{"role":"meta","type":"session.resume_hint","session_id":"session_<uuid>","command":"kimi -r …"}` 是本轮结束信号。若通道把推理放在 `reasoning_content` / `reasoning` 字段，只进可折叠的「思考」，不当答复正文。未知 role / type 一律忽略。
- **续会话**：把 `session.resume_hint.session_id` 存进面板线程，下一轮传 `-S <id>`（实测 `-S` 与 resume_hint 里写的 `-r` 都能续）。报 `Session "…" not found.` 时说明这条旧会话接不上了：面板清掉线程的 session id 并翻成人话，重发一次即新开会话（面板历史都在）。
- **权限**：`-p`（非交互）固定走它自己的 auto 权限并按配置里的 deny 规则拦截；官方明确 `--yolo` / `--auto` / `--plan` 不能与 `-p` 同用，也没有逐次运行的权限档位开关。因此面板对 Kimi 的 `permissionArgs` 恒为空，界面只显示「默认：自动执行（遵循 Kimi 自己的权限配置）」。终端页签是 Kimi 自己的 TUI，交互模式由 Kimi 自己管理。
- **思考档位**：`kimi --help` 没有逐轮 effort/thinking 参数；`KIMI_MODEL_THINKING_EFFORT` 映射到 `[thinking] forcedEffort`，只对 `thinkingDriven` 的 Kimi 自家供应商生效，对 apihub 这种 `type = "openai"` 通道无效（实测 mock 不生效），也不是逐轮开关。实际生效的是 `~/.kimi-code/config.toml` 的 `[thinking] effort`，官方取值 `low / medium / high / xhigh / max`（实测写入后发往 apihub 的请求带 `reasoning_effort`，真实网关试跑通过）。用户明确要求「模型思维方式 UI 必须可调」，因此开启一个**仅限此键**的例外：滑杆对 Kimi 提供 跟随 CLI / 低 / 中 / 高 / 超高 / 最高，选中后立即由面板改写 `[thinking] effort`——只动这一行（没有就插入，没有 `[thinking]` 表才新建；已有 `enabled` / `keep` / 其他表 / 注释全部保留；值已一致时不落盘），写前备份 `config.toml.bak-ai-panel-<时间>`；这是**全局设置**，派塔台对话与 Kimi 终端一起生效。选「跟随 CLI」还原面板第一次改动之前的值（原来是 `medium` 就还原 `medium`；原来没有 effort 就删掉这一行，原来没有 `[thinking]` 表就连面板建的空表一起删掉），原值记在 `~/.dsh/ai-panel-kimi-thinking.json`（仅该 config 路径的状态可用，不含任何密钥）。命令行 `thinkingArgs` 仍恒为空、不继承枢纽档位；接口 `GET/POST /dsh-ai-panel/kimi-thinking`（POST `{effort}`，空串＝跟随 CLI，非法值 400）；`handleChat` 起进程前若本轮带了档位会再确保一次落盘，失败则明确报错且不启动本轮。终端页签不改档位，读到的是当前已写入的全局设置。
- **模型目录与网关**：模型别名来自 `~/.kimi-code/config.toml`（`KIMI_CODE_HOME` 可覆盖）的 `default_model` 与 `[models."别名"]`；`cliModels('kimi')` 只解析这两类行，不输出 providers / 凭证。本机接线是 `[providers.apihub] type = "openai"`、`base_url = "http://127.0.0.1:3111/v1"`、`api_key_env = "LLM_ROUTER_KEY"`，别名统一为 `apihub/<模型 id>`（14 个，`max_context_size = 500000`，默认 `apihub/deepseek-v4.1-flash-1214`）。面板在 spawn 与终端 `ptySpec` 时补 `env[routerTokenEnv(config)]`；Kimi 自己只从 `api_key_env` 指定的变量读凭证，不自动读同名 shell 变量。
- **报错**：缺模型（`Model "…" is not configured in config.toml.`）与会话不存在都会先翻成人话再给原始 stderr 折叠；退出码非 0 一律按失败轮隔离已流出的半截正文。
- **结束判定**：`session.resume_hint` 到达即 `sawResult=true`、`completedNormally=true` 并 `completeTurn(0)`（进程赖着不走 8 秒后回收）；若没收到 hint 只有 exit 0，`shouldQuarantineReply` 仍判未完成；非 0 退出时撤销正常标记。
- **不在范围**：内置飞书五席与 `/openui` 试点白名单暂不含 Kimi；图片附件暂不走 Kimi。模型枢纽方面 Kimi 自 1.90.0 起是第七席（参与「应用并同步七席」，按 `win-kimi` 计入用量；早先经公共 `win-router` 令牌记的旧用量不会追认到 Kimi 名下）。

## 第一次打开：三步就能用起来

面向没用过 agent 的人，不需要先学任何概念：

1. **总览首页**：打开插件先看到八张卡片 —— 每家「擅长什么」+ 现在能不能用（绿灯 / 红灯 + 缺什么）。点一张卡片就进它的对话。表头「总览」chip 随时能回来。
2. **空状态有可点的示例**：新会话不再是空白输入框，上面有一句「它擅长什么」+ 三个示例，**点一下就填进输入框**，改完再发。
3. **「＋」是一个菜单，不是直接弹文件框**：输入框左边的「＋」点开先给两节 ——「添加」（图片或视频、产物清单）与「指令」（压缩上下文、新建对话、停止这一轮、历史会话、导出为 Markdown、本会话成本、全部指令）。键盘 ↑/↓ 选、Enter 执行、Esc 或点菜单外面关闭；现在用不上的条目自己变灰。

另外：**选项说人话**（权限是「默认：动文件前问我 / 允许它直接改文件 / 只出方案 / 全部放行」，模型名带中文备注）；**报错说人话**（气泡里先给「发生了什么 + 你该做什么」，原始英文报错折叠在下面）；**右栏默认收起**成「高级设置」，首屏不堆一屏参数。

## 能力一览

**对话**
- 流式输出；工具调用以卡片展示（工具名 + 完整参数 + 写文件的 diff）。
- **思考过程折叠块**（默认合着，点开可看）。
- **模型下拉 + 思维强度滑杆**（参考 OpenClaw WebUI 的 effort slider）：模型选择仍是输入框下方的原生下拉；**它后面紧跟「思维 · 当前档位」触发按钮**（小表盘指针随档位转动，已手动设置时高亮）。点击后在上方（上方放不下则下方）浮出强度面板：一条带刻度点、蓝色渐变填充与白色圆形滑块的横向滑杆，档位为 跟随 CLI / 关 / 极简 / 低 / 中 / 高 / 超高 / 最高 / 极限（按各席 CLI 实际支持的档位显示）。拖动时标题实时预览档位、松手才写入本轮 `thinking`；支持键盘 ← → / Home / End、Esc 关闭并回到按钮、点面板外关闭。取值仍是各 CLI 原生英文档位，空值＝跟随 CLI 配置。**Kimi 席位**显示 跟随 CLI / 低 / 中 / 高 / 超高 / 最高；松手即 POST `/dsh-ai-panel/kimi-thinking` 写进它自己的 `config.toml` `[thinking] effort`（全局生效，Kimi 终端同步；失败会提示并回滚界面选择），「跟随 CLI」还原面板改动前的原值；其他席位仍只影响派塔台对话。
- **待办卡片**：`TodoWrite` 类工具调用渲染成清单。
- Markdown 表格 / 代码块 / 图片附件（视频自动抽 3 帧）。
- **插话与排队**：运行中发的消息会排队，等这一轮结束按序发出。
- **失败说人话**：非零退出、无输出、写文件冲突都有具体提示，不甩原始 stderr；**v69 起带报错词典** —— 401/402/429/400/模型不存在/工作目录缺失/没装好/超时/进程被占/异常退出，各自翻成「发生了什么 + 你该做什么」，原始报错折叠可查。

**交付产物**
- 产物卡片是**和宿主同款的交付物文件卡**：60px 高、左边 40×40 的类型着色图标块，右边两行字（13px/500 文件名 + 10px 的「类型 · 大小」），右侧是下载 / 用系统程序打开两个幽灵图标按钮；底色、圆角、字体全部取 DSH 的 `--dsw-alias-*` / `--dsw-radius-*` token（深色 / 浅色主题自动跟随）。整张卡片可点；鼠标悬停时副标题换成「点击查看」，并按类型给出「点击放大查看 / 点击用系统程序打开」。
- **点开即看（面板内预览浮层，Esc 或点背景关闭）**：文本 / 代码看全文（可滚动复制），图片可缩放，视频 / 音频带控制条，PDF / 网页在大画框里预览（网页跑在沙箱里，读不到面板的存储）；Office / 压缩包等没有内嵌预览的交给系统默认程序。多张交付物在宽处两栏并排（像卡片列表），窄抽屉里自动单列；带内嵌画框 / 播放器的卡片占满整行。
- 来源有三条：① agent 回答里写出的绝对路径；② **「本轮产物」** —— 服务端在这一轮结束后按修改时间挑出 agent 工作目录里新写 / 改过的白名单文件，随 `artifacts` 事件发来，客户端同样渲染成可点开的卡片（agent 不必在回答里写路径）；③ 表头「产物」chip 打开**产物清单**：这次对话提到的文件 + 工作目录里最近改过的文件（也是同款卡片，抽屉里可展开文本预览）。
- **噪音过滤**：隐藏目录 / 文件（`.story`、`.codex` …）、状态账本 / 依赖构建 / 日志类目录（`追踪`、`tracking`、`states`、`logs`、`backups`、`node_modules`、`dist` …）、`tracking*` / `writer_prompt*` 提示词 / `*.bak*` / `*.tmp` / `*.log` 一律不列 —— 「本轮产物」与「产物」清单共用 `artifacts.js` 的 `isNoiseArtifactDir` / `isNoiseArtifactFile`；只影响列出，回答里直接写路径的文件仍可按路径读 / 预览。它是启发式，不做内容级相关性判断。
- 文本 / 代码的正文**不再内联在对话流里**（一张卡半屏太吵）；要全文就点卡片看浮层。
- **OpenUI 卡片（试验）**：输入 `/openui <问题>` 时服务端在提示词前附上 OpenUI 官方 openui-lang 系统提示；回答里的 OpenUI Lang 块交给同名沙箱 iframe（`sandbox="allow-scripts"`、不透明源）用官方 browser-bundle 渲染成卡片，点卡片上的按钮把 `humanFriendlyMessage` 填回输入框（加 `/openui ` 前缀），由人按 Enter 再发。普通提问不走这条路；`hermes` / `openclaw` 参数装不下官方提示、不支持。该功能为试点：不保证省 token、默认无开关，只想用 `/openui` 触发。
- **只读，且只放行白名单类型**（图片 / 视频 / 音频 / PDF / 网页 / 文本 / 代码 / Office / 压缩包），文件只能来自各家的工作目录。`.env`、`secret`、`credential`、`password`、`*.pem`、`id_rsa` 之类，以及 `.ssh`、`.git`、`node_modules`、`.dsh`、`.minimax` 等目录一律拒绝；符号链接不许跳出工作目录。「打开」用系统默认程序，**代码文件只打开它所在的文件夹，不会执行**。

**放行**
- **审批卡片**：claude 走自建 MCP 的 `--permission-prompt-tool`，电脑端卡片带「允许一次 / 拒绝 / 全部允许」，点按钮直达 CLI；「全部允许」只放行当前 Claude 原生会话后续审批（进程内内存集合，新会话/重启/重载清空），同一轮里还挂着的其它审批也一并放行。socket 断开即拒、120 秒超时；Claude 进程以 `MCP_TOOL_TIMEOUT=135000` / `MCP_TIMEOUT=135000` 启动，保证等待超过默认 60 秒时仍能等到人工选择。审批 MCP 路由 `/dsh-ai-panel/mcp` 对 Claude CLI 的本机回环请求匿名开放（Claude 无法携带 DSH 的网页凭据），但只接受 `127.0.0.1` / `::1` / `::ffff:127.0.0.1` 来源（其它来源一律 403，缺失 socket 也拒绝），且 `tools/call` 需持有当轮随机 UUID 作为能力；`initialize` / `tools/list` 不暴露任何用户数据。`bypassPermissions`（全部放行）档下不挂这个审批 MCP，避免 Claude 报 approval_prompt not found。

- **路由准入（1.87.2 起；当前要求 DSH ≥ 0.4.0-rc.2）**：插件声明 `engines.dsh >=0.4.0-rc.2`，并把 `webServer` 与 `connection` 一起作为宿主依赖。浏览器端的对话、终端、模型枢纽、飞书配置、产物读取/列表/打开等 28 条路由均显式 `auth: 'required'`，由 DSH 的 `webserver/authorize` 做 Host/Origin 检查与凭据认证（未认证本机请求返回 401 `Cache-Control: no-store`，不可信 Origin/Host 返回 403）。唯一例外是上段的本机 Claude 审批 MCP 回调，仍显式 `auth: 'anonymous'`：在 DSH 0.4.0-rc.1 上，该策略也要先经过 Connection 的来源检查，再由处理器的回环限制与当轮 UUID 能力守住。内置飞书回调走进程内 `runHeadlessChat → handleChat`，不发 HTTP，不读浏览器 Cookie；这是设计如此，不要为「统一鉴权」把它改成无凭证网络请求。
- 其余 CLI 按各自的口令给「完全放行」（pi `trust`、opencode `--auto`、其余 `full`），可在面板里切换。

**终端**
- 每个 agent 一个终端页签（node-pty + xterm + fit addon，按容器实测行列并跟随缩放）。
- **会话续接**：打开终端就是上次那边会话，与面板里那一轮同一条链路；会话 id 打不开会自动回落新会话并说明。
- **回看 / 复制**：TUI 切备用屏后滚轮滚不动（终端常规行为），所以面板并行保留一份纯文本历史（去 ANSI，最近 4 万字），点「回看」可自由滚动与选中。
- **同步到对话**：把终端里这段会话的消息并回聊天流（目前仅 claude，按「角色 + 前 80 字」去重）。

**状态与遥控**
- 侧栏每个 agent 图标上的**状态点**：谁在干活一目了然。
- **八席升级提示**：侧栏行尾与体检列表里的绿色向上小箭头（只读检查 npm / GitHub 最新版本，详见下文）。
- **「谁在飞」浮标**：窗口正中间顶部一条胶囊，列出正在跑的 agent 与已跑时长 —— 挂在页面上，**切到别的面板甚至回到主对话也还在**。
- **提问刻度列**：对话右缘一列小横杠，一根 = 你的一次提问；滚动时高亮当前读到哪一次，点一下平滑跳过去。
- **体检**：表头「体检」chip 一张状态卡（每个 agent 一行）—— 装没装、工作目录对不对、版本、今天跑了几轮、上轮多久、上次失败原因，缺什么直接给安装命令。
- **角色与记忆**：给每个 agent 写角色/偏好（面板只做补充与提醒，**不新建第二套记忆**）。

**bot 化**
- **自动任务**：给某个 agent 建定时任务（30/60/120/240 分钟）或**监听目录变化**触发，到点它自己跑。
- **主动汇报**：它自己跑出来的结果进收件箱，并作为带「主动汇报」胶囊的消息出现在对话流里 —— 和你问的分得清。

**飞书 IM（可选，内置）**
- 五个席位（Claude Code / Codex / Pi / OpenCode / MiniMax Code）各接各的飞书机器人；扫码创建、同一会话、两端记录与来源标记，详见下文「内置飞书 IM」。

## 安装

```bash
cd <插件目录>
npm i            # 装 node-pty / xterm / @xterm/addon-fit，以及飞书用的 @larksuiteoapi/node-sdk / qrcode（原生模块必须本机编译）
```

启用插件 → 左侧栏出现八个 agent 入口 → 点「体检」确认每个 CLI 的路径与工作目录。

## 装完即用：自发现 + 技能 + 配置工具

面向「装完插件就能用」，三件事一起做：

1. **路径自发现（`discover.js`）**：**发布包里不写任何一台机器的路径**（内置默认全为空）。配置里写的路径在这台机器上不存在时，面板自己去 **PATH → npm 全局目录 → 常见安装位置** 找；工作目录不存在时回落到共享目录 / 面板进程目录 / 用户主目录，并在体检里如实标出「来源」。npm 的 `.cmd` shim 不能被现代 Node 直接 spawn，面板会解析出它真正运行的入口（`.exe` 直接跑，`.js` 用 Node 跑；终端页签一律用真 `node.exe`，mcode 因原生模块也必须用真 `node.exe`）。**只读探测，不写任何一家的内部配置。** 设 `autoDiscover: false` 可关掉；`extraSearchDirs` 可补自定义安装位置（按目录找可执行文件，按 npm 前缀找包内入口）。
2. **随插件发三份技能到 `~/.dsh/skills/`**（DSH 的用户级技能目录，安装清单 `BUNDLED_SKILLS`）：
- `pi-tower/SKILL.md`：主手册（v1.90.2）——自检、装/升八席 CLI、直连方式逐家配置与验证、新版模型枢纽总览/八席升级提示入口、旧文件备份与边界；跨技能入口把专项任务路由到后两份。
   - `pi-tower-model-hub/SKILL.md`：模型枢纽专项——apihub 从零装（Go 1.27+、默认 `~/.apihub`、127.0.0.1:3111）、启动与自启、`ai_panel_setup` 写网关地址/管理令牌路径、由用户亲手录入上游 API key、模型池/席位分配/应用同步、用量口径与故障表。
   - `pi-tower-feishu/SKILL.md`：内置飞书专项——五席范围、扫码创建/手动凭据、首次私聊白名单、同会话与两端边界、富文本分段与降级、Claude 三按钮审批卡/审批方式、旧机器人补权限、脱敏排障。
   启用时逐个写入，升级覆盖有变化的文件；停用插件时只删除仍与插件写入内容一致的文件（用户改过就留着），且只移除空目录。三份都随 `package.json.files` 的 `skills` 目录发布。
3. **给 DSH 的工具 `ai_panel_setup`**：`mode: "check"` 逐家报告「能不能用 / 实际跑哪个文件 / 来源 / 工作目录 / 安装命令」。`mode: "apply"` 把 `paths` / `cwds` 写进**派塔台自己的配置**（走官方 `configEditor` / 面板本机配置，不碰用户的 `cordis.patch.yml` 写法，也不写别家内部配置）；1.87.1 起还可传 `hubBaseUrl`（网关地址，校验 http/https、拒绝内嵌用户名密码）与 `hubAdminTokenFile`（只接受存在文件的路径，不读取/回显内容），写入 `router.baseUrl`（保留 router 其它键如 `tokenEnv`）和 `hubAdminTokenFile`。**它不接收上游 API key/令牌明文，不安装 apihub，不同步七席。** profile 存不了插件配置时，apply 改写面板的**本机配置** `~/.dsh/ai-panel-config.json`（不进包、不进 git，下次面板启动生效）。有 agent 正在跑时 apply 会被拒绝（写配置会重启面板）。

各家都是 CLI，**不需要各自的账号**：它们用**用户自己的 API key**，面板只负责把 DSH 凭据 / 环境变量里的 key 传给 CLI。
★ 但 **key 之外有几家还要它们自己的配置**（claude 的 `settings.json`、codex 的 `config.toml`、pi 的 `models.json`、opencode 的 `opencode.jsonc`、openclaw 的 `openclaw.json` + `.env`、hermes 的 `hermes model`、mcode 自己的 `defaultModel`）—— 面板不写这些，缺了就在体检里如实报告；逐家的路径、示例与坑都写在技能 `pi-tower` 里，由用户的 DSH 在征得同意后代写（先给用户看、已存在的文件先备份、key 不回显）。
★ 常规使用里面板会写的别家文件，只有 claude `settings.json` 与 codex `config.toml` 里的**模型行**（仅当用户在输入框上排点「设为默认」，写前自动备份 `.bak-时间戳`）；pi / opencode / openclaw / hermes / mcode / kimi 的「设为默认」是灰的，按技能里各自的做法改。**唯一更大的例外是「模型枢纽 → 应用并同步七席」**：用户明确点按钮后，才会把各席独立令牌、默认模型、模型表写进七个枢纽席位的配置（写前备份，详见下文「模型枢纽」；Kimi 写的是 `config.toml` 的 `[providers.apihub]`、`[models.*]` 别名表与 `default_model`）。

## 配置项（插件 config）

| 键 | 说明 |
|---|---|
| `claudePath` / `codexPath` / `piPath` / `hermesPath` / `openclawEntry` / `opencodePath` / `mcodePath` | 各 CLI 的可执行文件；**内置默认为空 = 自动发现** |
| `claudeCwd` / `codexCwd` / `piCwd` / `hermesCwd` / `openclawCwd` / `opencodeCwd` / `mcodeCwd` | 各 CLI 的工作目录（缺了会回落到默认，并在体检里标出） |
| `cwd` | 各家共享的默认工作目录 |
| `extraSearchDirs` | 额外搜索目录：按目录找可执行文件、按 npm 前缀找包内入口（openclaw / opencode） |
| `openclawSnapshotsRoot` | 面板私有 openclaw 快照的根目录（`<根>\<版本>\node_modules\openclaw\openclaw.mjs`） |
| `claudeGuardrails` | 自带的拒绝清单文件；留空 = 运行时在本机生成（见「隐私与边界」） |
| `mcodeTimeout` | mcode 单轮 `--timeout`（默认 `30m`；单位 `ms`/`s`/`m`/`h`；留空 = 不传） |
| `mcodeMaxSteps` | mcode 单轮 `--max-steps`（默认 `100`；`0` = 不传） |
| `autoDiscover` | 默认开；设 `false` 则只用配置里写的路径 |
| `idleTimeoutMs` | 多久没有任何输出才算卡住（不是整轮上限） |
| `personas` | 角色/偏好文本，按 cli 存 |
| `router.baseUrl` / `router.tokenEnv` | 统一网关（apihub）地址与公共回退令牌的凭据名；各家 CLI 的 baseUrl 也由它派生 |
| `router.adminTokenFile` 或 `hubAdminTokenFile`（或凭据 `HUB_ADMIN_TOKEN`） | apihub 管理令牌；只用于「模型枢纽」页调用 `/admin/api/*`，不在响应里回显 |

**配置来源优先级**：面板配置页（profile）> 本机配置 `~/.dsh/ai-panel-config.json` > 内置默认（空）。本机配置是面板自己的文件，不进包、不进 git。

## 模型枢纽（可选，需要 apihub 网关）

- **它是什么**：apihub 是独立的 Go 网关，提供 OpenAI Chat / OpenAI Responses / Anthropic Messages 三个协议入口，按席位令牌做模型 ACL 并记录用量。网关核心已单独开源在 [chinaantonyfeng/dsh-apihub](https://github.com/chinaantonyfeng/dsh-apihub)（MIT；仅网关与 REST 管理接口），本仓库不重复分发；没配 `router.baseUrl` 或网关不在线时，「模型枢纽」页只显示网关不可达 / 管理接口未连接，其余功能不受影响。
- **五个子页（默认打开「总览与用量」）**：总览与用量（紧凑状态头、网关/管理接口实时状态、渠道/模型/令牌/累计调用四张指标、七席用量卡、MiniMax Code 直连说明）；渠道 / 供应商（名称、协议、baseUrl、上游 API key 掩码与指纹、优先级、启用）；模型池（上游 model id、显示名、上下文长度、启用）；席位分配（七个枢纽席位各自的可用模型、默认模型、思维档位；MiniMax Code 单独一张固定卡：直连官方、不走枢纽）；同步与记录（「应用并同步七席」、上次同步报告、最近 20 条请求）。
- **界面与韧性（1.87.1；视觉在本地第二批统一）**：枢纽页最初采用蓝紫深色设计系统（渐变 Hero、七席拓扑图、彩色席别语义色、内联 SVG 图标库与各 CLI 原始 logo）；本地第二批 unslop 收敛后改为与席位页一致的安静管理台风格（紧凑状态头、暖橙主行动/焦点、薄荷绿正常态、零渐变零发光、统一字号/字重/圆角，保留拓扑图与席位语义色），详见上方「模型枢纽视觉统一（本地，第二批）」。没有数据时显示加载/等待态，不把 0 当成真实值；首次加载失败保留「立即重试」，有数据后每 8 秒静默刷新一次，窗口重新可见时也会刷新。切换分区不丢表单外的已加载数据；所有渠道、模型、席位分配、应用同步的原有操作保留。
- **席位用量口径**：`hub-admin.js` 的 `summarizeHubUsage` 基于 apihub `/admin/api/usage` 的 `stats`（全量累计、按 agent × model 分组）与 `recent`（最近最多 100 条）聚合，`hubSnapshot().usage` 在原始 `stats`/`recent` 之外附带 `totals`、七席 `seats`（requests、promptTokens、completionTokens、totalTokens、errors、successRate、models、avgLatencyMs、lastActive、lastModel、lastStatus）和未映射的 `other`。总览显示每席调用次数、Tokens 总量与占比、输入/输出、成功率、失败次数、最近活跃、平均耗时与最近模型；mcode 直连官方，不计入。上游失败或流式中断可能让 token 记 0，但请求与错误仍计数。
- **七个席位**：Claude Code（Anthropic Messages）、Codex（OpenAI Responses）、Hermes / OpenClaw / OpenCode（OpenAI Chat）、Pi（Anthropic Messages）、Kimi Code（OpenAI Chat，`config.toml` 别名 `apihub/<模型>`）。每个席位在 apihub 里有独立 agent（`win-<席位>`）与 `zh-…` 令牌，状态只存本机 `~/.dsh/ai-panel-hub.json`（文件权限 600，接口只回令牌尾号）。Kimi 的默认模型与别名表随「应用并同步七席」写入 `~/.kimi-code/config.toml`（写前备份 `.pre-modelhub`，保留注释与 `[thinking]`）；目录刷新时 `syncRouterModels` 也会把新模型别名同步过去。它偏好思考档位 low/medium/high/xhigh/max，经 `[thinking] effort` 生效。
- **单一真源**：派塔台设置是期望态，apihub SQLite 是运行态，七家 CLI 配置是派生态。上游 key 只经管理 API 写入 apihub（加密存库），派塔台不落明文。
- **同步写什么**：`syncHubSeatConfigs` 按席位写 Claude（用户级 + 项目级 settings，含席位令牌）、Codex（`config.toml` 的 model / provider / base_url）、Pi（`models.json` 的 router 模型表）、OpenClaw（`openclaw.json` 默认模型 + `~/.openclaw/.env` 的 `LLM_ROUTER_KEY`，变了且没有 OpenClaw 轮次在跑时重启它的网关）、OpenCode（`opencode.jsonc` 的 router 模型表与默认模型）、Hermes（`config.yaml` 的 model / providers.router，含席位令牌与模型表）；全部写前备份。mcode 完全不碰。
- **模型表字段**：同步给 Pi / OpenClaw / OpenCode / Hermes 的 router 模型表来自网关 `/v1/models` 的显示名。OpenCode 1.19.6 要求每个模型都有 `limit.output`，缺失会让整份配置判为 invalid（进程 exit 1 起不来），所以同步时同时写 `limit.context` 与保守的 `limit.output`（MiniMax 系 128000、xing 系 32768、其余 65536）。
- **思维档位下拉**：`hub-admin.js` 从 DSH `cordis.patch.yml` 的 `reasoningEfforts` 与 Codex `models.json` 的 `supported_reasoning_levels` 读「这个模型声明了哪些档位」，再与各 CLI 接受的档位取交集；读不到模型元数据时退回 CLI 档位表。这里选的是派塔台对话的默认档位，外部终端里各家自管。
- **无 apihub 时**：模型中心（旧的「设为默认」通道）仍可用；「模型枢纽」页的渠道 / 模型 / 分配保存会报「缺少 apihub 管理令牌」或「网关不可达」。

## 内置飞书 IM（可选）

- **定位**：派塔台自带的飞书长连接适配器，不是安装/复用 DSH-IM；参考了它「长连接 + 按聊天映射会话 + 写共享记录」的思路，代码在本仓库 `feishu-im.js` 中独立实现。只接入五个席位：`claude`、`codex`、`pi`、`opencode`、`mcode`；Hermes / OpenClaw 不纳入（它们有官方飞书插件）；Kimi Code 是第八席直连，暂不纳入内置飞书（名单仍五席）。
- **文件与真源**：凭据在 `~/.dsh/ai-panel-im.json`（每席 enabled / appId / appSecret / allowedOpenIds / allowGroups / typingPermission；Claude 另有 `approvalMode: 'ask' | 'full'`，缺省或非法值归一为 `ask`）；共享线程在 `~/.dsh/ai-panel-threads.json`。线程 key 为 `im:<cli>:<chatId>`，字段含 cli、title、sessionId、origin、feishu `{chatId, chatType, ownerOpenId}` 与消息列表（每条带 id、seq、ts、role、text、origin、senderName、feishuMessageId、error、tools、done 等）。
- **同一会话**：同一个 `chat_id` 永远落到同一条线程；线程的原生 `sessionId` 只接受非空值、且不会被不同值覆盖。电脑端与飞书读写同一条线程：飞书回合把回复回发原聊天并写回服务端线程；电脑端发起的回合只写共享线程并在 Web 显示，**绝不调用飞书发送接口**。浏览器 localStorage 只是缓存，服务端线程为准，每 2.5 秒拉取增量。
- **串行与历史**：每席一条 Promise 队列；`executeTurn` 先等电脑端 `BUSY_CLI` 结束（最多 10 分钟、最多 2 次尝试；等不到就回一条明确说明）并留 700ms 给桌面同步 sessionId，再调与 `/chat` 相同的 `runHeadlessChat` 执行引擎（合成 POST `/dsh-ai-panel/chat`，等 SSE `done`）。入队时若前面还有飞书消息或电脑端该席正忙，会先回一条排队提示。喂给 CLI 的历史只取 `seq ≤ 本轮用户消息 seq` 的前 40 条，避免并发排队时把后面的问题混进上一轮上下文。
- **入站处理**：`@larksuiteoapi/node-sdk` 的 `WSClient` + `EventDispatcher` 订阅 `im.message.receive_v1`；按 `message_id` 去重 10 分钟；只认 `sender_type=user`；白名单为空时首个发消息者自动成为主人并写入 `allowedOpenIds`；群聊默认忽略，除非开启 `allowGroups` 且消息 @ 了机器人；首版只处理 `text`，其他类型回一条说明。回复文本按 3200 字分段发送。
- **扫码创建机器人**：`lark.registerApp({ createOnly:true, appPreset, addons:{ scopes:{tenant:[im:message.p2p_msg:readonly, im:message.group_at_msg:readonly, im:message:send_as_bot, im:message.reactions:write_only]}, events:{items:{tenant:['im.message.receive_v1']}}, callbacks:{items:['card.action.trigger']} } })`，用 `qrcode` 生成二维码 dataURL 给前端；轮询成功拿到 `client_id/client_secret` 后自动保存并启动长连接。二维码 60 分钟过期，可取消/重试。
- **输入提示（敲键盘的小黄人）**：飞书没有原生 typing 状态接口，采用「给用户入站消息加表情回应」：仅当该席 runtime `state === 'connected'` 且未关闭时，调用 `client.im.v1.messageReaction.create({ path:{message_id}, data:{reaction_type:{emoji_type:'OnIt'}} })`；回复发送完成或本轮失败后在 `finally` 里 `messageReaction.delete` 移除。离线不显示；创建请求有 8 秒兜底，超时后若晚到成功也会补删。缺权限（飞书错误 99991672）时静默降级、不影响回复，并把 `typingPermission` 记为 false。
- **定向权限修复**：已存在的旧机器人若缺表情回复权限或卡片回传回调，`beginPermissionRepair(cli)` 调 `lark.registerApp({ appId: 现有appId, domain:'accounts.feishu.cn', addons:{ preset:false, scopes:{tenant:['im:message.reactions:write_only']}, callbacks:{items:['card.action.trigger']} } })`（不带 createOnly / appPreset），生成权限升级二维码；成功后仅补 `typingPermission:true` 并重连，不新建应用、不更换机器人。新建机器人的授权已包含这两项。界面常显「扫码补开审批按钮权限」入口，便于 1.86.0 及更早创建的旧机器人补开回调。
- **出站富文本**：`normalizeFeishuMarkdown` 把 ATX 标题转成加粗行、分隔线转 `────────`，代码块内原样保留；`buildFeishuMarkdownCard` 生成 `{config:{wide_screen_mode:true},elements:[{tag:'markdown',content}]}`；`splitFeishuMarkdown(text, limit=2600)` 沿段落切分，切在代码块内部时本段补闭合围栏、下段重新打开。`sendFeishuText(runtime, chatId, text, {rich:true})` 用 `msg_type:'interactive'` 发送，API 返回非 0 或异常时记日志并降级用 `msg_type:'text'` 发原文；系统通知不传 rich，保持纯文本。目前只有助手最终回复使用富文本，**入站仍只支持 `text`**。
- **Claude 审批卡片与事件回传**：`runHeadlessChat(cli, payload, hooks)` 用 `StringDecoder` 流式解析合成 SSE，遇 `session` 调 `hooks.onSession`，遇 `approval` 把事件交给 `hooks.onApproval`（返回 Promise<'allow'|'deny'|'allow_all'>），结果交 `resolveApproval(id, decision)` 唤醒审批 MCP 的挂起调用，遇 `approval-end` 通知 `hooks.onApprovalEnd`。`resolveApproval` 仅在 `'allow_all'` 时调 `markApprovalAllowAll(turnId)`：置 `turn.allowAll`、按 `turn.sessionId` 加入进程内 `AUTO_ALLOW_CLAUDE_SESSIONS`（仅当轮尚未拿到 sessionId 时先记 allowAll，后续 sendSession 到达再入集合），并把同一轮其它 `APPROVAL_CALLS` 建 entry 标记 `autoApproved` 后一起 resolve；之后同一 session 的 `tools/call` 直接返回 allow，不再发 approval 事件。卸载插件时清空该集合与 APPROVAL_TURNS。`ask` 模式下 Claude 不传 `permission`，保留默认审批 + guardrails；`full` 模式 `feishuTurnPermission` 返回 `bypassPermissions`，index.js 此时不挂审批 MCP。
- **飞书审批卡片**：`buildFeishuApprovalCard` 生成 interactive 卡片（`config.update_multi:true`、header、工具/操作/会话/参数预览、三按钮）。按钮 value 为 `{kind:'pitower_approval', token, decision:'allow'|'deny'|'allow_all'}`，token 是一次性随机 UUID，不暴露内部审批 id。`requestFeishuApproval` 生成卡片并返回 Promise；发送失败立即按拒绝并给聊天发提示，不让 CLI 干等。`pendingApprovals`（token→记录）/`pendingByApproval`（内部审批 id→记录）/`seenCardClicks` 保存在内存；`settlePendingApproval` 只结算一次、删映射、resolve Promise 并调用 `client.im.v1.message.patch` 原地把卡片换成结果状态（已允许/已拒绝/已全部允许/已超时/自动放行），`finishFeishuApproval` 处理 `approval-end` 的超时与 `auto:true`。`startRuntime` 的 `EventDispatcher` 额外注册 `card.action.trigger`，`handleCardAction` 校验 `action.value.kind/token/decision`、操作者在 `allowedOpenIds`、cli/chatId/messageId 与 pending 一致、`event_id` 去重，再按 allow/deny/allow_all 结算并返回 `{toast}`；`stopRuntime` 会把该 runtime 的 pending 审批按拒绝结算。其他四席不接审批回调，`FEISHU_UNATTENDED_PERMISSION` 固定 codex/opencode/mcode 为 `full`、pi 为 `trust`。
- **Claude 审批方式设置**：`FEISHU_CLAUDE_APPROVAL_MODES=['ask','full']`，`approvalMode` 存 `~/.dsh/ai-panel-im.json` 的 Claude 配置，默认 `ask`。`saveSeat` 只接受合法值且修改不重启长连接、不动凭据/白名单；`clearSecret` 时重置 `ask`。`seatStatus` 返回归一后的 `approvalMode`（其他四席固定 `full` 仅作说明）。`executeTurn` 每轮读取 `feishuTurnPermission(cli, config.seats[cli])`，所以保存后下一轮飞书消息即按新方式执行。
- **界面**：每个支持席位右上角「飞书」打开配置抽屉（600px 渐变头图、卖点卡、大号飞书蓝渐变扫码主按钮、220px 二维码、手动凭据折叠、停用/清空/刷新、扫码补开飞书权限）；Claude 抽屉另有「Claude 审批方式」下拉（每次审批默认 / 全部放行慎用）与独立「保存审批方式」按钮。抽屉是五席共用的：通用提示不点名 Claude，只有 Claude 自身抽屉说明审批卡需求，其他四席各自说明按直接放行执行、无审批卡，权限修复按钮统一叫「扫码补开飞书权限」。原生下拉在深色界面必须显式设深色背景、浅色文字、`color-scheme: dark`，并给 option 同样配色（见 `.ap-approval-mode`）。历史线程列表带「飞书」蓝徽标，共享线程内每条消息标来源（飞书 / 电脑端）。面板版本徽标当前 `v90`（1.88.2 对齐 DSH 0.4.0-rc.1 版本声明；1.88.1 修复用户短消息气泡无谓折行；1.88.0 七席统一异常输出保护、1.87.2 产物预览安全关闭继续保留）。
- **HTTP 接口**（都走宿主正常鉴权）：`GET/POST /dsh-ai-panel/im`（action: status / save / disable / clear / qr-start / qr-cancel / qr-repair-typing；响应永不包含 App Secret）；`GET/POST /dsh-ai-panel/shared-threads`（按 cli 拉取/合并共享线程，只接受电脑端来源的追加与更新，飞书来源以服务端为准）。
- **边界**：App Secret 只在服务端读取；不写其他 CLI 配置；不把飞书线程写入 localStorage 以外的外部位置；不在电脑端回合调用飞书 API；飞书入站不新建浏览器线程，只更新服务端共享线程。

## 八席升级提示（只读）

- **模块**：`updates.js`（`UPDATE_TARGETS` 八席：claude / codex / hermes / pi / openclaw / opencode / mcode / kimi；Kimi 包名 `@moonshot-ai/kimi-code`）。`probeInstalledVersions` 对 npm 管理的 CLI 读其 package.json 的 name+version，读不到时执行 `<cli> --version`（8 秒超时、隐藏窗口、只读）；Hermes 解析 `v1.0.4+1248.g<sha>` 形式的版本与提交号。
- **上游查询**：七家查 npm registry `/latest`（npmmirror 优先、npmjs 兜底）；Hermes 查 GitHub `releases/latest`（正式 release）与 `commits/main`（源码 main 提交是否前进）。`compareVersions` 逐段比较数字，兼容 semver 与日期版本；`1.0.4+1248.gxxxx` 的 git 距离后缀不参与比较，源码版另看提交 sha 是否变化。
- **缓存与接口**：`createUpdateChecker` 内存缓存，成功 TTL **2 小时**（`UPDATE_CHECK_TTL_MS`；插件启动时先只读查一次，不阻塞启动）、全失败 60 秒后重试、单请求 8 秒超时；`GET /dsh-ai-panel/updates`（`?refresh=1` 强制重查）返回 `{ ok, checkedAt, agents:{cli:{installed, installedRaw, installedCommit, latest, latestVersion, available, source, release?, main?, error?, warning?}}, updatable:[...] }`。不写盘、不自动升级、不改任何 CLI 配置。
- **界面**：前端 `UPDATE_HUB` 在首次订阅（面板打开）时拉取一次，之后每 **2 小时**一轮；后台标签页不查，切回前台时若距上次超过 2 小时才补查；`UpgradeMark` 为绿色圆底向上箭头，title 说明「已装 x，最新 y」，`UpgradeTrailing` 通过宿主 `sidebar.panellist.trailing` 槽按席位 id 注册（非交互、装饰性 aria-hidden，展开态 `marginRight:28` 让出宿主图钉位置，折叠态贴图标右上角）；体检列表版本号后也渲染同款 `UpgradeMark`。无新版或无网络时不显示，不影响其它功能。

## 八个席位的收尾与滞留进程回收

- 每个席位用它自己的「本轮结束」信号收尾，而不是只等子进程退出：Claude `result`、Pi `agent_settled`、Codex `turn.completed` / `turn.failed`、MiniMax Code `exec.completed`、Kimi `session.resume_hint`；Hermes / OpenClaw / OpenCode 没有结构化结束事件，以 stdout 结束（EOF）后 250ms 为准。
- 收尾 `completeTurn(code, graceMs)` 是幂等的：清 `BUSY_CLI` / `STEERABLE`、发最终事件与 `done`、结束 SSE、释放审批占位。正常退出仍以 `close`（stdout/stderr 已排空）为准，避免在 `exit` 时切掉尾部输出；`exit` 后 2 秒仍没有 `close` 才用真实退出码兜底。
- 事件收尾后进程若还赖着不走，宽限期后 `killTree` 并记日志：`chat <cli>: 本轮已结束，但进程 <pid> 仍未退出，已回收`。Codex 沿用原来的 1.5 秒宽限，其余席位 8 秒（Claude 实测正常退出约 2.3 秒、Pi 约 1.2 秒、mcode 约 0.1 秒，所以宽限必须长于正常退出）。
- 面板刷新后若服务端报告该席仍在跑，客户端会轮询 `/models` 的 `running`，进程一结束就自动清「工作中」并合并结果，不再需要等用户切换面板。

## 并发自卡修复（1.89.0 起）

- **断线兜底**：`turn-lifecycle.js` 的 `onClientDisconnect(res, handler)` 监听响应对象的 `close`（响应正常结束时不算），浏览器/标签页断开后 CLI 继续跑完；若一直不结束，孤儿上限（`config.orphanCapMs`，默认 2 小时）到点回收子进程，`finalizeTurn` 时清除定时器。
- **定时任务超时**：每次定时任务带随机 `runToken`，5 分钟上限到点后标记 `BOT_ABORTED`、中止请求并 `stopBotRun` 真正终止该轮子进程；迟到启动的同 token 回合也会被拒绝，不再占着席位。
- **飞书排队**：入队时若前面还有飞书消息或电脑端该席正忙，先回一条排队提示；每条最多等电脑端 10 分钟、最多 2 次尝试，等不到就明确回「电脑端还在运行，稍后再发」。
- **浏览器共享队列**：排队消息按 `dsh-ai-panel-queue:<cli>` 存 localStorage，跨标签页通过 `storage` 事件共享；刷新后与 `/models` 的 `running` 对账并自动续发（15 秒 claim 防重发）；流式连接 45 秒没有心跳或新内容时给出等待提示。
- 边界：上游 API 自身的限流/并发限制不在本侧修复范围，遇到 429 等只做清晰提示。

## 三条 Windows 坑（踩过，记在这儿）

1. **pty 里必须跑真 `node.exe`**：用 Electron 自带的 node 模式启动子进程，写 ConPTY 会 0 字节，表现为「终端连不上」。插件会自动从 PATH 找真 node。
2. **中文提示词走 stdin**：直接放进 argv 会被系统 ANSI 代码页转坏，所以 codex / opencode / pi / mcode 的 prompt 一律写入 stdin。
3. **mcode 的原生模块只认真 node**：它包里的 `better-sqlite3` 是按安装时的 Node 编译的，Electron 自带的 node 模式会报 `NODE_MODULE_VERSION` 不匹配并整轮失败 —— 所以 mcode 的对话与终端都用真 `node.exe`（与第 1 条同一个发现逻辑）。

## 隐私与边界

- 面板只读各 CLI 的配置来**探测**「它有没有记忆、连的哪个库」，然后提醒 agent 自己去查、自己去记 —— **不写它们的记忆库**。写别家配置只发生在两处明确操作：输入框「设为默认」的模型行，以及「模型枢纽 → 应用并同步七席」（写前备份）。mcode 的数据目录（`%USERPROFILE%\.minimax`）面板**既不读也不写**。
- 密钥不落代码、不进 git、不在对话里出现：`VECTIDE_API_KEY` / `MINIMAX_API_KEY` 这类 key 由面板**只读**（DSH 凭据库 `~/.dsh/.credentials.yaml`、环境变量、`~/.mmx/config.json`），在 spawn 时注入。只有用户点「应用并同步七席」时，面板才会把 apihub 为该席生成的席位令牌写进该席的 CLI 配置（Claude settings、Hermes `config.yaml`、OpenClaw `.env`；Kimi 的令牌不写进 `config.toml`，只在启动子进程时经环境变量注入）；上游厂商 key 只写进 apihub，由它加密存库，派塔台不落明文。
- **发布包里没有任何一台机器的路径、用户名、内网地址或密钥** —— 各家路径与工作目录一律来自配置（本机配置 / 配置页）或自动发现。
- 给 Claude 的拒绝清单（`--settings`）是**运行时在本机生成**的 `~/.dsh/ai-panel-guardrails.claude.json`：拒绝 Claude 读用户自己的凭据文件（DSH 凭据库、`~/.mmx/config.json`、openclaw 的配置与 `.env`）以及面板工作目录里的 `kb-secret.env` / `db-secret.env`；它与项目已有的设置**合并**，不替换，也不改 Claude 的任何配置文件。
- 产物通道（`/dsh-ai-panel/file`、`/dsh-ai-panel/artifacts`、`/dsh-ai-panel/open`）**只读**：不写、不删、不改任何文件，只服务工作目录内的白名单类型，清单还会按上述噪音口径跳过内部工作文件（细则见「能力一览 → 交付产物」）。
- 对话与草稿存在浏览器 `localStorage`（键 `dsh-ai-panel:<cli>`，最多 24 个会话 × 200 条）。**草稿和「运行中」不落盘**；只有会话内容、当前会话、模型、权限、思考、排队这些真的变了才写一次 —— 打字不会触发写入。飞书共享线程以服务端 `~/.dsh/ai-panel-threads.json` 为准，浏览器只是缓存与增量同步；飞书凭据存 `~/.dsh/ai-panel-im.json`，App Secret 只在服务端使用、不回显。
- 升级提示只读：只访问公开的 npm registry 与 GitHub 只读接口、读取本机已装 CLI 版本，不修改任何文件；不上传任何本机信息（请求只带包名/仓库名）。

## 长对话为什么不卡

- **输入框单独订阅草稿**（`DraftBox` / `SendButton`），面板主体订阅的是「除草稿以外」的字段 ⇒ 打字只重画输入框，不重画整段对话（`useStoreFields` 让快照引用保持不变，`useSyncExternalStore` 因此跳过渲染）。
- **打字不再写本地存储**：写入前先比对「要落盘的那几项」是否真的变了，没变就跳过 ⇒ 旧版每敲一个字都把全部会话 `JSON.stringify` 一遍。
- 对话正文按内容缓存成 DOM（`renderMarkdownCached`），只有还在流式输出的最后一条才每块重解析。
- 代价：超过 200 条的旧消息会被裁掉（会话保留在各家 CLI 自己的历史里，可续接）。

## 加一个新模型（以 TeleAI 的 Xing4.1 为例）

面板本身不存模型清单，**模型来自各家 CLI 自己的配置**；面板只负责把 key 送进子进程、把选中的模型填进命令行。所以「加一个模型」= 在那一家的配置里加一个 provider，面板这边**一行都不用改** —— 除了 codex 这一类「provider 是全局设置」的。

1. **key 只存一处**：写进 DSH 凭据库 `~/.dsh/.credentials.yaml` 的 `TELEAI_API_KEY`（写前备份）。面板读它、作为环境变量交给子进程，**不写任何一家的密钥文件，也不回显**。
2. **各家配置引用这个环境变量**（都不含明文 key）：
   - opencode `~/.config/opencode/opencode.jsonc`：`provider.teleai`（npm 用 `@ai-sdk/openai-compatible`，`options.baseURL` 指端点，`options.apiKey` 写 opencode 的环境变量占位语法，指向 `TELEAI_API_KEY`），`models` 里列 `xing4.1-preview`。
   - pi `~/.pi/agent/models.json`：`providers.teleai`（`baseUrl` + `api: "openai-completions"`，`apiKey` 用 pi 的美元符环境变量占位语法，指向 `TELEAI_API_KEY`，`models` 里列同一模型）。
   - openclaw `~/.openclaw/openclaw.json`：`models.providers.teleai`（`baseUrl` + `api: "openai-completions"`，`apiKey` 用它的环境变量引用对象，`source` 为 `env`、`id` 为 `TELEAI_API_KEY`，`models` 里列同一模型）。★ 它的网关**在启动时**读 `~/.openclaw/.env`，所以新加的 key 要**重启一次网关**（`openclaw gateway restart`）才生效。
   - codex `~/.codex/config.toml`：只加一段 `[model_providers.teleai]`（`base_url` / `env_key` / `wire_api = "responses"`），**不动 `model` / `model_provider`**，codex 的默认模型不变。
3. **codex 要多两件事**（面板已做）：它选 provider 是**全局**的，所以面板会按 `~/.codex/models.json` 里每个模型的 `provider` 字段补 `-c model_provider="teleai"`；TeleAI 不接受 codex 自带的 `web_search` 工具（整个请求 400），条目里写 `web_search: "disabled"`，面板就再补 `-c web_search="disabled"`。没有登记的模型 → 不加任何旗标（旧行为不变）。
4. 验证（都是真跑一轮、不是看配置）：`codex exec`、`node <pi 入口> -p "…" --model teleai/xing4.1-preview`、`opencode run -m teleai/xing4.1-preview`、`openclaw agent --json -m "…" --model teleai/xing4.1-preview`。四个都回 `OK` 才算配上。
5. **pi 的模型清单只显示它自己的白名单**：`settings.json` 里的 `enabledModels`（pi 的 `--models` 作用域，允许 `*` 通配）一设，面板的下拉就只列这几项 —— 机器上认识十几个 provider / 型号时，这是唯一能让选择器保持干净的地方。面板把 `provider/id` 与白名单逐项比对（大小写不敏感、支持 `*`），**没设白名单时行为不变**（列出全部）。

## 版本口径

包版本 = `1.NN.0`，其中 `NN` 跟 UI 迭代号（面板表头的 `vNN`）走。补丁位留给不涉及 UI 的小修。
