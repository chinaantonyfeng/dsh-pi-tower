---
name: pi-tower
description: "Use when 用户要安装、配置、自检或使用派塔台（PI TOWER）面板 —— 在一个界面里调用 Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode / MiniMax Code / Kimi Code 八个 CLI agent。含：从零装机、配 API key 与模型、模型枢纽与内置飞书的入口与分工、八席升级提示、路径/工作目录、新版面板功能与排障。Windows 版，对应派塔台 1.90.0。"
version: 1.90.2
---

# 派塔台（PI TOWER）· Windows 装机与使用手册

派塔台是 DSH 的一个插件：在左侧栏给八个 CLI agent 各一个入口，统一对话、终端、审批、体检与自动任务；还带一个**模型枢纽**（统一管七席的模型渠道、密钥与席位令牌，含 Kimi Code）和**内置飞书 IM**（五席可各自扫码接一个飞书机器人）。Kimi Code 是枢纽第七席，暂不纳入内置飞书。
它**不自研 agent 能力** —— 各家 CLI 怎么干活、怎么记记忆，都归它们自己。

**随插件自动安装三份技能**（都在 `%USERPROFILE%\.dsh\skills\`，本文件是总入口）：

| 技能 | 什么时候加载 / 读 |
|---|---|
| `pi-tower`（本文件） | 安装/自检/更新八个 CLI、直连方式配一个 key、面板各项功能、通用排障 |
| `pi-tower-model-hub` | 用户要用**模型枢纽**：把多家 AI 服务统一接给 Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode，配渠道/模型/席位/用量，或「模型枢纽」页提示网关不可达 / 管理接口未连接 |
| `pi-tower-feishu` | 用户要**接入飞书**：扫码创建机器人、手动凭据、白名单、同会话、富文本回复、Claude 三按钮审批卡、审批方式与权限修复 |

**先问清用户想走哪条路**：只用一个服务、一两个 CLI，可以按本文件第 3 步直连；想「一个 key 给多个 CLI 共用、以后换模型只改一处」，先读 `pi-tower-model-hub` 并走模型枢纽（推荐，也是新版的主打用法）。飞书是独立可选能力，与用不用模型枢纽无关。

## 用户要提供什么（★ 只有这些）

| # | 用户给你什么 | 说明 |
|---|---|---|
| 1 | **他自己的上游 API key** ★ 用户自己负责获取、充值、保管 | 哪家的都行（Anthropic / OpenAI / DeepSeek / MiniMax / 通义 / 智谱 / 硅基流动 / OpenRouter / 自建中转 …）。**不要把 key 发在对话里，也不要叫用户把它发给你**：走模型枢纽时让用户自己在派塔台「渠道 / 供应商」表单里填；走直连时让用户自己写进本机凭据/环境变量，或经他明确同意后由你在本机进程内读取后转写，全程不回显、不落台账/仓库。 |
| 2 | 非常见厂商时：**服务地址（base URL）+ 模型名** | 不确定就问，**不要瞎猜 base URL 或模型名** |
| 3 | 一句同意 | 允许你代跑安装/升级命令、写必要的本机配置文件；写前备份、不覆盖无关设置 |
| 4 | （只有用 MiniMax Code 且走托管登录时）**他自己跑一次 `mcode login --region cn`** | 登录要浏览器和账号，只能由用户自己做；走 key 方式或模型枢纽同步就不需要这一条 |
| 5 | （只有接飞书时）**用户本人用飞书 App 扫码并在手机确认** | 也可以由用户在抽屉里手填飞书应用的 App ID / App Secret；不要让他把 Secret 发进对话。详见 `pi-tower-feishu` |

用户的基础：**Windows 10/11 上装好 DSH 并能正常对话**，再装派塔台插件（这份技能随插件自动装到 `%USERPROFILE%\.dsh\skills\pi-tower\SKILL.md`）。
要代理才能连的服务：**让用户自己配好代理**（面板不代配）。

**除密钥由用户掌控外，剩下能代做的都由你（DSH agent）来做**：自检、装/升 CLI、写配置前备份、逐家验证。面板平时**不自作主张装 CLI 或改别家配置**；只有用户明确点「设为默认」（claude / codex 的模型行）或「应用并同步七席」（模型枢纽）时才写，且写前自动备份。注意：新版有模型枢纽后，**优先引导用它的「应用并同步七席」去写七席配置，不要另手写一套互相打架**。

## 总流程（五步）

1. **自检** → 2. **选路线（直连 / 模型枢纽）并装缺的 CLI 与可选网关** → 3. **配 key 与模型** → 4. **验证** → 5. **告诉用户怎么用**

只想用其中一两家就只装那几家；其余在面板里显示「没装」是正常的。
模型枢纽需要额外安装独立的 apihub 网关；是否使用由用户决定，不想装就用直连，其余面板功能照常。

---

## 第 1 步：自检（只读，什么都不改）

调用工具 **`ai_panel_setup`**（默认 `mode: "check"`）。它逐家告诉你：能不能用、面板**实际会跑哪个可执行文件**、这个值来自「按配置（含面板本机配置）/ 自动发现 / 没找到」、**实际会在哪个目录**工作、没装的那家附**安装命令**。
把结果用几句人话转述给用户，不要把原始输出整段贴出来。

**工具列表里没有 `ai_panel_setup`？** 说明插件是在这场对话开始之后才装/才重启的 —— 请用户开一个新对话再试，别自己猜路径去改文件。

面板找 CLI 的顺序：**用户配置 → PATH → npm 全局目录（`%APPDATA%\npm`、`%LOCALAPPDATA%\npm`、`%ProgramFiles%\nodejs`、`NPM_CONFIG_PREFIX`）→ `%LOCALAPPDATA%\hermes\bin` / `%LOCALAPPDATA%\Programs\hermes\bin`**；openclaw / opencode / kimi 还会找 npm 前缀下的包内入口（Kimi 是 `<前缀>\node_modules\@moonshot-ai\kimi-code\dist\main.mjs`）。

---

## 第 2 步：装缺的 CLI

**先问用户同意，再代跑。** 装完每家跑一次 `<命令> --version` 确认。

| CLI | 安装命令 | 备注 |
|---|---|---|
| Claude Code | `npm.cmd i -g @anthropic-ai/claude-code` | 装完是原生可执行文件 |
| Codex | `npm.cmd i -g @openai/codex` | |
| Pi | `npm.cmd i -g --ignore-scripts @earendil-works/pi-coding-agent` | `--ignore-scripts` 是故意的，别去掉 |
| OpenClaw | `npm.cmd i -g openclaw@latest` | 网关型产品，面板会自己把网关拉起来 |
| OpenCode | `npm.cmd i -g --allow-scripts=opencode-ai opencode-ai@latest` | |
| Hermes | `pipx install hermes-agent` | ★ PyPI 上的版本偏旧；官方安装器装到 `%LOCALAPPDATA%\hermes\bin`（面板会自动找到），或 git 检出后用自带 `hermes update` |
| MiniMax Code（`mcode`） | `npm.cmd i -g @minimax-ai/code@latest --registry=https://registry.npmjs.org/ --ignore-scripts=false --include=optional --allow-scripts=@minimax-ai/code,better-sqlite3` | ★ **Node 版本有硬要求**：`>=22.19 <23 \|\| >=24 <27`（它 `package.json` 的 `engines.node`），版本不对它起不来；`--allow-scripts` 不能省（包里有原生模块 `better-sqlite3`，不装脚本就没有） |
| Kimi Code（`kimi`） | `npm.cmd i -g @moonshot-ai/kimi-code@latest` | ★ 要求 **Node ≥ 24.15**（包 `engines.node`）；入口是包里的 `dist/main.mjs`，npm 装出 `kimi.cmd` shim；面板会解析 shim 并用真 `node.exe` 启动。装到自定义目录可加 `--prefix <目录>`，再用 `ai_panel_setup` 的 `paths.kimi` 指向 `<目录>\kimi.cmd`（或在面板本机配置写 `kimiPath`） |

Windows 注意事项：

- 没有 Node.js 先让用户装（`winget install OpenJS.NodeJS.LTS` 或官网安装包）；npm 装出来的 CLI 在 `%APPDATA%\npm`。
- PowerShell 里用 **`npm.cmd`**，不要用 `npm`（会先命中 `npm.ps1`，受执行策略影响）。
- 装完 **PATH 变了要重启 DSH** 才看得到（`%APPDATA%\npm` 一般本来就在 PATH 里，那就只需再 check 一次）。
- pipx 装的 Hermes 在 `%USERPROFILE%\.local\bin`，要 `pipx ensurepath` **并重启 DSH**。
- **绝不要**用 npm 上的 `hermes-agent` 包（那是第三方非官方桥接包）。
- mcode 装完是 npm 的 `mcode.cmd` shim（真入口是包里的 `cli.js`）：面板会自己解析出入口，**并且必须用真 `node.exe` 起**（它包里的原生模块是按安装时的 Node 编译的，Electron 自带的 node 模式会报 `NODE_MODULE_VERSION` 不匹配）。这一条面板已经处理，你不用管；只是别把 mcode 装到 Node 版本不满足的机器上。

---

## 第 3 步：配 key 与模型（★ 这一步让「只给 key 就能用」成立）

> **先选路线**：想「一次配置，Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode / Kimi Code 七席共用渠道、按席独立令牌与用量」→ 读 `pi-tower-model-hub`，按它先装 apihub、再用 `ai_panel_setup` 写网关地址与令牌文件路径，随后由用户在模型枢纽表单里录入上游 key。下面的 3.1–3.2 是**不装网关的逐家直连手册**（只用一个服务/一两个 CLI 时更轻）；两条路不要同时给同一席写两套模型配置。

### 3.0 先问用户三件事

1. **key 是哪家的？**
2. **他自己把 key 放到哪里了？** ★ 不要让用户在对话里发 key。推荐：走模型枢纽→用户自己填进「渠道 / 供应商」的 API Key 栏；直连→用户自己在 DSH 凭据/系统环境变量里建好（或只看面板已有 provider，用面板「设为默认」），或者由用户明确同意后由你在本机非回显地接收并转写——凭据值只在本机进程内用，**不回显、不写进回复/代码/git/台账/记忆**。
3. 非常见厂商：**base URL** 和 **模型名**（不确定就问，不要猜）。

**key 是哪家的，就配到能接那家的 CLI 上** —— 一家 key 不一定各家都能用；用不了的那几家如实告诉用户「这家要另一家的 key」。

### 3.1 key 放哪里

最终要进到那家 CLI 自己的配置里（3.2 逐家写）。**面板会自动注入这三个环境变量**，用得上就省事：

| 变量名 | 面板注入给 | 面板从哪读（按这个顺序） |
|---|---|---|
| `VECTIDE_API_KEY` | codex / pi / opencode | DSH 凭据库 `%USERPROFILE%\.dsh\.credentials.yaml` 里 `refs:` 下的 `VECTIDE_API_KEY:`（**优先**）→ 同名环境变量 |
| `MINIMAX_API_KEY` | codex / openclaw / **mcode** | 同名环境变量（**优先**）→ `%USERPROFILE%\.mmx\config.json` 的 `api_key` |
| `MINIMAX_CN_API_KEY` | pi | 面板自己从上面的 MiniMax key 填（并把 pi 环境里的 `MINIMAX_API_KEY` 删掉，免得选错端点） |
| `LLM_ROUTER_KEY`（或 `router.tokenEnv` 指定的名字） | **kimi**（终端与对话都注入） | 优先 Kimi 自己的枢纽席位令牌（`hubSeatToken('kimi')`，存 `ai-panel-hub.json`），还没分配时回落 DSH 凭据库里的同名键（`credentialValue(routerTokenEnv(config))`）；Kimi 自己只从 `config.toml` 的 `api_key_env` 指名读取，不自动读 shell 同名变量 |

- 写环境变量：由用户在终端自己执行 `setx VECTIDE_API_KEY "<key>"`（用户级）→ **必须重启 DSH 才生效**；若你代设，必须先给用户看清将只写哪个变量并得到同意，命令和回执里不出现明文。
- **不要手改 DSH 的凭据库文件**，除非用户明确要求；真要改就先把整个文件复制一份备份，改完确认 DSH 还能正常启动。
- key **绝不**写进项目代码、git、对话、台账或记忆。

### 3.2 逐家配置

> 通用规矩：能用这家 CLI 自带的命令就用（不会写坏格式）；只能手写配置文件时，**先把要写的内容给用户看并得到同意**，已存在的文件**先备份**（`copy <文件> <文件>.bak`）。用户不想让你写，就把路径和内容给他，让他自己粘。

#### Claude Code

- **官方账号**：让用户自己跑一次 `claude` 完成登录即可，不用配。
- **自定义服务**：写 settings.json 的 `env`。
  ★ **注意优先级**：面板与 claude 都按「**工作目录**里的 `.claude\settings.json` → `.claude\settings.local.json` → 用户级 `%USERPROFILE%\.claude\settings.json`」叠着读，**项目级盖过用户级**。所以先看工作目录里有没有 `.claude\settings.json` 且带 `env.ANTHROPIC_BASE_URL` —— 有就改那份，没有才写用户级那份。

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "<服务地址>",
    "ANTHROPIC_AUTH_TOKEN": "<用户的 key>",
    "ANTHROPIC_MODEL": "<模型名>"
  }
}
```

  可选：`ANTHROPIC_DEFAULT_SONNET_MODEL` / `_OPUS_MODEL` / `_HAIKU_MODEL`（四个模型位都指到同一个模型）、`CLAUDE_CODE_AUTO_COMPACT_WINDOW`（上下文窗口）。
  已有 `settings.json` 时**只补 `env` 里缺的键**，别整份覆盖（用户可能还有 `permissions` / `hooks`）。
- 面板**不给 claude 注入任何 key**（它只读自己的 settings.json）。
- 面板的「设为默认」会写 `env.ANTHROPIC_MODEL`（先备份成 `.bak-时间戳`）。
- 面板每轮还会给 claude 传一份**运行时生成**的拒绝清单 `%USERPROFILE%\.dsh\ai-panel-guardrails.claude.json`（只用来拒绝它读用户自己的凭据文件），不改 claude 的任何配置。

#### Codex

key **只能走环境变量**（`config.toml` 用 `env_key` 引用，不支持内联 key）。
面板按「环境变量 `CODEX_HOME` → **可执行文件旁边的 `codex-home`** → `%USERPROFILE%\.codex`」找目录，**优先用 `config.toml` 里有 `model =` 的那个**。新用户写 `%USERPROFILE%\.codex\config.toml` 即可：

```toml
model = "<模型名>"
model_provider = "<provider 名>"
forced_login_method = "api"

[model_providers.<provider 名>]
name = "<显示名>"
base_url = "<服务地址>/v1"
env_key = "<环境变量名>"
wire_api = "responses"
```

  然后 `setx <环境变量名> "<key>"` → **重启 DSH**。

  - `wire_api`：本机在用 `responses`；只支持 `/v1/chat/completions` 的服务填 `chat`，不确定就查 codex 文档或问用户。
  - 可选：`model_reasoning_effort`、`model_context_window`。
  - 用户已有 `~/.codex`（比如登录过官方账号）：**先备份再改**，并说明这会改成走自定义服务。
- 面板的「设为默认」会写这份 `config.toml` 的 `model =`（先备份）。

#### Pi

写 `%USERPROFILE%\.pi\agent\models.json`：

```json
{
  "providers": {
    "<provider 名>": {
      "baseUrl": "<服务地址>",
      "api": "anthropic-messages",
      "apiKey": "$VECTIDE_API_KEY",
      "models": [
        { "id": "<模型名>", "name": "<显示名>", "contextWindow": 200000, "maxTokens": 32000 }
      ]
    }
  }
}
```

  - `api` 按服务商协议填（本机在用 `anthropic-messages`，此时 baseUrl 不带 `/v1`；其它取值以 pi 文档为准）。
  - `apiKey` 可以写成 `"$环境变量名"` 让 pi 从环境读 —— 面板正是这样把 `VECTIDE_API_KEY` 传给 pi 的。
  - 模型项可选 `reasoning`、`input`。
- **直连模式**下面板不改 pi 的文件；**模型枢纽模式**下只有用户点「应用并同步七席」才写 pi 的 router 模型表/默认模型（写前备份），由专项技能 `pi-tower-model-hub` 负责。

#### OpenCode

写 `%USERPROFILE%\.config\opencode\opencode.jsonc`（JSONC，可以有注释）：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "<provider 名>": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "<显示名>",
      "options": { "baseURL": "<服务地址>/v1", "apiKey": "<用户的 key>" },
      "models": {
        "<模型名>": { "name": "<显示名>", "limit": { "context": 200000, "output": 32000 } }
      }
    }
  },
  "model": "<provider 名>/<模型名>"
}
```

  直连模式下面板会给 opencode 注入 `VECTIDE_API_KEY`、不改它的文件；模型枢纽模式下仅在用户「应用并同步七席」时写入 router 模型表与默认模型（含必需的 `limit.output`，写前备份）。

#### OpenClaw（★ 用它自带的非交互命令，别手写 JSON）

```powershell
openclaw config file                                        # 先看配置文件在哪
openclaw config get gateway.mode
openclaw config set models.providers.<provider 名>.baseUrl "<服务地址>/v1"
openclaw config set models.providers.<名>.api openai-completions
openclaw config set models.providers.<名>.apiKey "<key>"     # 或走环境变量（见下）
openclaw config set agents.defaults.model "<provider 名>/<模型名>"
openclaw config validate                                    # 写完校验
```

  - key 走环境变量：`openclaw config set models.providers.<名>.apiKey --ref-provider default --ref-source env --ref-id <环境变量名>`，再 `setx` + 重启 DSH。面板本来就会给 openclaw 注入 `MINIMAX_API_KEY`。
  - 一次写多个值：`openclaw config patch --stdin`（JSON5，一次校验）；看模型清单：`openclaw models`。
  - **全新安装推荐 `openclaw onboard`**（引导 auth / models / Gateway / workspace）。
  - 状态：`openclaw doctor`、`openclaw health`。
  - **不要手改 `gateway` 段**：面板会自己起 `openclaw gateway --port 18789` 并保持它活着；起不来时面板自动退回 `--local`（不经网关也能跑）。
- 直连模式下面板不改 openclaw 的文件；模型枢纽模式下同步会在用户点击后写默认模型与 `.env` 的枢纽令牌（写前备份），若令牌变化且无轮次在跑会重启其网关。细节与排障读 `pi-tower-model-hub`。

#### Hermes

- **加 key（可非交互）**：`hermes auth add <provider> --type api-key --api-key "<key>" --label "<备注>"`（provider id 例如 `anthropic` / `openai-codex` / `openrouter`，以 `hermes model` 列出的为准）。查看：`hermes auth list`、`hermes auth status`。
- **选默认模型（交互，必须用户自己跑）**：`hermes model` 或 `hermes setup model`。
- 验证：`hermes status`。
- 直连模式下面板不改 hermes 的文件（只在配置了 `hermesHome` 时传 `HERMES_HOME`）；模型枢纽模式下仅在用户「应用并同步七席」时写其 `config.yaml` 的 router provider / 默认模型（写前备份）。

#### MiniMax Code（`mcode`）★ 用它自带的命令，别手写它的配置

它的数据目录是 `%USERPROFILE%\.minimax`（桌面版与 CLI 共用），默认模型在其中的 `config.yaml` 的 `defaultModel:` 一行。

- **key 两种方式（都非交互）**：
  1. **托管登录（推荐）**：`mcode login --region cn`（或 `--region global`；加 `--no-browser` 不自动开浏览器）。登录后与桌面版共用账号。
  2. **API key**：`mcode provider use api-key` 切到 key 来源，再 `mcode provider set-minimax-key --api-key-env MINIMAX_API_KEY`（**只接受环境变量名，不接受在命令行直接给明文 key** —— 这点很好，照做）。面板本来就会把 `MINIMAX_API_KEY` 作为环境变量传给 mcode，所以 `setx MINIMAX_API_KEY "<key>"` + 重启 DSH 即可。
- **看现状**：`mcode provider list`（`--json` 给机器读）；`mcode --version`。
- **自定义 provider**（接别家服务时）：
  `mcode provider add --name <名> --base-url <url> --api-format anthropic-messages|openai-completions|openai-responses|google-generative-ai --model <id>`（`--model` 可重复）`--api-key-env <环境变量名> --context-limit <n> --output-limit <n> [--support-image] [--use]`。
- **选模型**：
  - **只对某一次运行**：`mcode exec --model minimax/<id> "…"`（面板里选了模型就是这么传的，**只对本次运行生效**）。
  - **改它的默认模型**：改 `%USERPROFILE%\.minimax\config.yaml` 里的 `defaultModel:` 一行。★ 规矩同其它家：**先把要改的那一行给用户看 → 得到同意 → 先备份（`copy <文件> <文件>.bak`）→ 再改**。★ **那个文件里有一行 `apiKey:` —— 绝对不要打印该文件的全部内容，也不要把它贴进对话 / 日志 / 台账**；只读你要改的那一行、只写那一行。
- **验证判据**（面板与手动都一样）：`mcode exec --output-format json --cwd <目录> "只回复两个字：收到"` → 退出码 0 + `status === "succeeded"` + `output` 有正文（**不要只看 usage**）。续接：`mcode exec --cwd <目录> --session <上一次的 sessionId> --output-format stream-json "…"` → 流里出现 `session.resumed`，且模型答得出上一轮的内容；`sessionId` 形如 `mvs_<32 hex>`。
- **mcode 始终直连，不纳入模型枢纽**：枢纽同步不碰 mcode 的文件，也不计入七席用量；它的「设为默认」是灰的。用直连命令或它自己的 CLI 改配置，不要把 mcode 的模型写进枢纽 ACL 里凑数。
- **常见报错**：
  - `was compiled against a different Node.js version … NODE_MODULE_VERSION` → 用**真 `node.exe`** 跑（面板已经这么做）；手动跑时别用 Electron 自带的 node 模式。
  - `does not support reasoning effort selection` → 这个模型不支持 `--effort`，去掉它（或换模型）。
  - `--permission ask requires an interactive host` → 无人值守只能用 `smart` / `full` / `off`；`ask` 只在 TUI / ACP 里可用。
  - 起不来 / 报 Node 版本 → 它要求 `>=22.19 <23 || >=24 <27`。

#### Kimi Code（`kimi`）

- **配置在哪**：`%USERPROFILE%\.kimi-code\config.toml`（`KIMI_CODE_HOME` 可覆盖目录；`kimi doctor` 只读检查语法）。字段是 snake_case；顶层 `default_model = "<别名>"`，每个模型一个 `[models."<别名>"]` 表（`provider`、`model`、`max_context_size` 必填，`max_context_size = 500000`）。模型下拉就是读这里的别名；面板平时不改模型字段，也**不读/不回显** providers 里的凭证。**例外**：① 用户在派塔台思维滑杆选择档位时，面板只改 `[thinking] effort` 这一行（写前备份 `config.toml.bak-ai-panel-<时间>`，保留其它段与注释）；② 模型枢纽点「应用并同步七席」时，面板只重写 `[models.*]` 别名表与 `[providers.apihub]`、更新顶层 `default_model`（写前备份 `config.toml.bak-<时间>.pre-modelhub`，保留注释与 `[thinking]`）；「设为默认」对 Kimi 仍是灰的。
- **接本机 apihub（面板里现用）**：provider 用 `type = "openai"`、`base_url = "http://127.0.0.1:3111/v1"`，凭证只写 `api_key_env = "LLM_ROUTER_KEY"`（**不要把令牌明文写进 config.toml**）；模型别名用 `apihub/<模型 id>`：

```toml
default_model = "apihub/deepseek-v4.1-flash-1214"

[providers.apihub]
type = "openai"
base_url = "http://127.0.0.1:3111/v1"
api_key_env = "LLM_ROUTER_KEY"

[models."apihub/deepseek-v4.1-flash-1214"]
provider = "apihub"
model = "deepseek-v4.1-flash-1214"
max_context_size = 500000
```

  面板在对话与终端页签启动 Kimi 时，优先把 Kimi 自己的枢纽席位令牌（`hubSeatToken('kimi')`，存 `ai-panel-hub.json`）注入 `LLM_ROUTER_KEY` 环境变量；还没分配席位令牌时回落到 DSH 凭据库里的公共 router 令牌。token 只走环境。用户若绕过面板在系统终端直接跑 `kimi`，需要他自己在那个终端设同名环境变量，或改用 `kimi login` 的官方托管账号（`kimi login` 是交互登录，让用户本人做）。
- **改配置的规矩**：同别家 —— 手工改 `config.toml` 前先把要改的内容给用户看、得到同意、已有文件先备份 `copy config.toml config.toml.bak-<日期>`；文件里如果出现 `api_key = "…"` 绝不打印整份。模型列表增删只需增删 `[models."别名"]` 表并让 `default_model` 指向已存在的别名。
- **选模型 / 思考档位**：本轮用哪个模型由面板传 `--model <别名>`（只对本次运行生效）；别名必须已在 `config.toml` 里声明，否则报 `Model "…" is not configured in config.toml.`。**Kimi 无头模式没有逐轮思考档位参数**（`kimi --help` 没有 effort 旗标；`KIMI_MODEL_THINKING_EFFORT` 只对 Kimi 自家供应商生效，对 apihub 这类 `type="openai"` 通道无效），实际生效的是 `config.toml` 的 `[thinking] effort`（官方五档 `low / medium / high / xhigh / max`）。用户要求普通用户也能在 UI 里调，所以面板的思维滑杆给 Kimi 显示 跟随 CLI / 低 / 中 / 高 / 超高 / 最高，松手即由面板写入 `/dsh-ai-panel/kimi-thinking`（写前备份、只改这一行、值已一致不写盘）。**这是全局设置**：改动对派塔台对话与 Kimi 终端都生效（之后新启动的 Kimi 进程都会读到这份配置）。选「跟随 CLI」还原面板第一次改动前的值（原来没有 effort 就删掉该行、原来没有 `[thinking]` 表则删掉面板建的空表），原值记在 `~/.dsh/ai-panel-kimi-thinking.json`；手工改过 config 后若想重置原值，可删这个状态文件再选档。失败时界面回滚并提示；起进程前 `handleChat` 还会按本轮档位再确保一次落盘，写不进去会明确报错并拒绝启动本轮。
- **权限**：`kimi -p`（非交互）固定走它自己的 auto 权限 —— 常规读写与命令自动执行，配置文件里的 deny 规则仍会拦截；官方明确 `-p` 不能与 `--yolo` / `--auto` / `--plan` 同用，也没有逐次运行的权限档位开关。所以面板对 Kimi 的权限选项只有「默认：自动执行」，传参里**不带任何权限旗标**。要收紧范围就改 Kimi 自己的权限配置（先按上面规矩给用户看并备份）。终端页签是 Kimi 原生 TUI，交互模式由 Kimi 自己管。
- **模型网关的范围**：Kimi 是**枢纽第七席**（`HUB_SEATS` 含 kimi；`HUB_CLIS` 仍六家——它的模型下拉读 `config.toml` 别名表，别名表由枢纽模型目录同步维护）。它有自己的 agent/令牌与用量归属（`win-kimi`），「应用并同步七席」会写它的 `config.toml`（别名表、`[providers.apihub]`、`default_model`，写前备份）；以前用公共 `LLM_ROUTER_KEY`（`win-router`）记的用量不会追认到 Kimi 名下。它不在内置飞书五席和 `/openui` 试点白名单里。
- **验证判据**：`kimi -p --stdin --output-format stream-json`（prompt 从 stdin 传，UTF-8，走真实 `node.exe` 跑 `dist\main.mjs` 或通过 `kimi.cmd`）→ 退出码 0；stdout 逐行 JSON，出现 `{"role":"assistant","content":"…"}` 正文并以 `{"role":"meta","type":"session.resume_hint","session_id":"session_<uuid>",…}` 收尾才算正常完成（没有 hint 的 exit 0 面板会按未完成隔离）。续接：`kimi -S <session_id> -p --stdin --output-format stream-json`（`-r <id>` 实测也可）。会话不存在报 `Session "…" not found.`，面板会清掉旧 session id 并告诉你重发即新开。
- **常见报错**：`Model "…" is not configured in config.toml.` → 用下拉里已配置的别名或在 config.toml 里加 `[models."…"]`；`Session "…" not found.` → 旧会话接不上，重发一次新开；`kimi` 不在 PATH / 体检说没装 → 用绝对路径 `kimiPath`（`<前缀>\kimi.cmd`）；Node < 24.15 → 先升级 Node 再装。

### 3.3 面板的「设为默认」只支持 claude / codex

输入框上方那排里的「设为默认」只对 claude、codex 有效（面板只写这两家的模型行，并先备份）。pi / opencode / openclaw / hermes / mcode / kimi 的按钮是灰的 —— 按 3.2 里各自的做法改。

---

## 第 4 步：验证

1. 再跑一次 `ai_panel_setup`（`mode: "check"`）：装的那几家应当 ✔，「可执行文件」是真实存在的路径。
2. 在面板里对每家发一句「你好，回复 ok」—— **看有没有正文回来**（各家输出格式不同：claude 给 `result`，codex / pi / openclaw 只给 `usage`，hermes 给 `text`+`done`，mcode 给 `item.completed` 的正文 + `exec.completed`，kimi 给 `assistant` 正文 + `meta session.resume_hint`；**有正文 + 正常结束 + 无 error 就算过**）。
3. 有一家不过 → 对照下面「常见问题」。

---

## 第 5 步：告诉用户怎么用（讲人话）

- **左侧栏八个坐席图标** = 八个 agent；点头部「总览」看每家一张卡（能不能用 + 擅长什么）。下面另有「**模型枢纽**」和「更多」，没配置成功的项如实说，不要假装已连通。
- **空状态的三张示例卡**可以点，点一下就把提示词填进输入框。
- **右上角**：体检（看各家状态与失败原因）、收起、导出、终端、高级设置（右栏默认收起）、新对话。
- **产物预览**：点文本/代码/PDF/网页/图片产物会在派塔台内打开预览浮层（不是另开系统窗口）；浮层从 DSH 标题栏下方开始，工具栏最右是醒目的「关闭预览（Esc）」按钮（不在窗口右上角），只关预览，不会关 DSH；也可按 Esc 或点浮层背景。若看到旧徽标或预览按钮仍与窗口关闭键重叠，先让用户刷新/重载派塔台，确认徽标变为 v93（1.90.2，已含 1.88.1 气泡修复与明亮主题适配）。
- **用户气泡宽度（1.88.1）**：自己的短消息按文字自适应、保持右对齐且不再被过窄上限挤成两行；长消息仍会正常自然折行。若看到一句约 40 字的中文仍被压成两行，先确认徽标为 v93（1.90.1 已含此修复）；1.88.0 的 v88 仍是旧宽度。
- **明亮主题适配（1.90.1）**：切到 DSH 明亮主题后各席回复不再发灰、模型枢纽边框与控件轮廓清晰，暗色保持原观感；状态色与下拉框随主题切换。旧徽标 v92 或更早的面板需更新并刷新客户端。
- **长任务异常输出保护（1.88.0 起，现覆盖八席）**：统一在显示出口拦截明显重复退化、超长正文和失败轮半成品；黄橙色警告卡会明说「模型输出异常，已隐藏异常正文」，不是派塔台排版坏了。工具过程、改动文件与产物保留；报错原本是 `max_output_tokens` / 输出上限时会翻成人话。复制/导出/飞书也只得到警告摘要，不传播异常原文。若旧线程的坏回复已写入 CLI 自己的原生会话，仍建议新开对话或从出错前正常轮「分叉」，不要靠重试或压缩清污；这是显示防护，不根治模型退化。
- **思维强度滑杆（1.89.0）**：输入框下方工具条里，模型下拉后紧跟「思维 · 当前档位」按钮（小表盘指针随档位转动，手动设过档位时变蓝）；点开在按钮上方（上方不够则在下方）浮出强度面板，拖动滑杆时标题实时预览档位、松手才生效，Esc 或点面板外关闭，键盘 ← → / Home / End 也能调。档位按各席 CLI 实际支持显示为中文（跟随 CLI / 关 / 极简 / 低 / 中 / 高 / 超高 / 最高 / 极限），其余席位传给 CLI 的仍是原生英文取值，空值＝跟随 CLI 配置。**Kimi 席位**显示 跟随 CLI / 低 / 中 / 高 / 超高 / 最高，松手即写入 Kimi 自己的 `config.toml` `[thinking] effort`（全局生效、写前备份、只改这一行；「跟随 CLI」还原原值），其余席位仍只影响派塔台对话。
- **并发与排队（1.89.0）**：同席同时只跑一轮；定时任务超过 5 分钟会被真正停掉；浏览器排队消息跨标签页/刷新自动续发；飞书入队会先提示前面还有几条或电脑端正忙，最多等电脑端 10 分钟、最多 2 次尝试，等不到会回一条明确说明；流式连接 45 秒没有心跳会提示等待。上游 API 自身的限流/并发限制只做清晰提示，不属于本侧修复范围。
- **升级提示更省（1.89.0）**：八席版本检查成功缓存 2 小时（启动时只读查一次），前端每 2 小时且仅在页面可见时检查，切回前台超过 2 小时才补查；手动 `?refresh=1` 仍立即重查。
- **右侧一列横杠** = 提问刻度，一次提问一根，点一下跳到那一轮。
- **终端页签**是各家自己的 TUI：回看 / 复制 / 同步到对话。
- **自动任务**（`/bots`）让某个 agent 按间隔或目录变化自己干活。
- 报错气泡已经说人话（「发生了什么 + 你该做什么」），原始报错折叠在下面。
- **模型枢纽（1.87.1 新版界面；1.90.0 七席 + 视觉统一）**：点左侧「模型枢纽」默认进入「总览与用量」——紧凑状态头（网关在线 / 管理接口状态签 + 三个动作）、七席接入拓扑图、四张指标（渠道 / 可用模型 / 令牌就绪席位 / 累计调用）与七张用量卡；1.90.0 起已是安静管理台风格（暖橙主行动、薄荷绿正常态、零渐变零发光）。五个分区是「总览与用量」「渠道 / 供应商」「模型池」「席位分配」「同步与记录」。页面首次连不上会显示「立即重试」并每 8 秒自动重试；之后每 8 秒静默刷新，**正常现象，不用叫用户反复 Ctrl+R**。用量只展示 apihub 真账：上游失败或流式中断可能让某次 token 记 0（例如 Pi 有调用但 0 tokens），请求与错误仍计数；MiniMax Code 一直直连官方，不在七席用量与同步范围里；Kimi Code 已纳入第七席的同步与用量统计。详细配置一律读 `pi-tower-model-hub`。
- **飞书（1.86+，1.87.0/1.87.1 增强）**：支持 `Claude Code / Codex / Pi / OpenCode / MiniMax Code` 五席，每席右上角有「**飞书**」按钮和抽屉；Hermes / OpenClaw 不在内置范围（各有官方飞书插件），Kimi Code 暂不纳入内置飞书名单。扫码即可创建机器人，飞书和电脑端读写同一条线程与同一个原生会话；电脑端消息不会外发飞书。详细接入与审批卡规则一律读 `pi-tower-feishu`。
- **八席升级提示（只读）**：侧栏某个坐席名后/体检版本号后出现绿色圆底向上箭头 ↑（title/悬浮提示「已装 x，最新 y」）表示有新版本，**它只是提示，不是自动升级**。文案告诉用户哪些可升；升级前先征得同意、逐个升并 `--version` 复核，不能凭箭头就声称已升级。`OpenCode` 等已最新时不显示。

### 用户点头后怎么帮八席升级

1. 以面板实际体检 / 绿色箭头提示为准报出「已装版本 → 最新版本」；不要凭本文件的发布日期猜最新版。
2. 先等该席当前回合结束；npm 管理的七家按第 2 步对应安装命令重跑（把包名加 `@latest`；Pi / OpenCode / mcode 的 `--ignore-scripts`、`--allow-scripts`、registry 等参数照抄，不要省；Kimi 若装在自定义前缀，保持同样的 `--prefix`）。Hermes 走它的官方安装器 / `hermes update`，成功判据是版本号升上去且普通命令不再报剩余更新。
3. 每家升级后跑 `<cli> --version` 或不取密钥的只读探针，再请面板刷新体检；若升级改动了配置格式导致某席不通，按第 4 步验证并查专项技能。**不要升完就被绿色箭头自动带入下一家；也绝不升没被同意的席位。**
4. 升级后若某字段在上下文里仍显示旧值，先重启 DSH 再判断，不要连续重复安装。

---

## 要固定路径或工作目录（可选）

用 `ai_panel_setup` 的 `mode: "apply"`：

- `paths`：`{"claude": "<claude 可执行文件的绝对路径>"}`；给空字符串 = 清掉这一项，交给自动发现。
- `cwds`：`{"claude": "<工作目录的绝对路径>"}`；给空字符串 = 用默认目录。
- `hubBaseUrl`：模型枢纽的 apihub 网关地址，例如 `"http://127.0.0.1:3111"`；只写地址，不写令牌；给空字符串清除 `router.baseUrl`。
- `hubAdminTokenFile`：apihub 管理令牌文件的**绝对路径**（默认位置是 `%USERPROFILE%\.apihub\hub.tok`，传给工具前先把 `%USERPROFILE%` 展开成你本机主目录的真实绝对路径）；工具只核对文件存在并写路径，不读取/回显内容。注意这不是上游 API key，也不是填写令牌字符串的地方。给空字符串清除。
- 只写**派塔台自己的配置**（走官方 configEditor）。**绝不写任何一家的内部配置文件**（`~/.claude`、`~/.codex`、`~/.pi`、`~/.config/opencode`、openclaw 的配置 …），也**不写它们的记忆库**。
- 这个 profile 存不了插件配置时，apply 会改写面板的**本机配置** `%USERPROFILE%\.dsh\ai-panel-config.json`（不进包、不进 git），**下次面板启动时生效**（重启 DSH，或在「插件」页把派塔台关一次再开）。
- 面板还认两个本机配置项：`extraSearchDirs`（额外搜索目录 / npm 前缀）与 `openclawSnapshotsRoot`（openclaw 私有快照根目录）。
- 走 configEditor 的 apply 会让面板重启一次；**有 agent 正在跑时它会拒绝** —— 先等那一轮答完，或让用户点「停止」。
- 路径/目录/令牌文件不存在时工具直接报错，不会写进去；`hubBaseUrl` 只接受 http/https，拒绝在 URL 里内嵌用户名或密码（不要把任何密钥拼进地址）。
- 上述 `apply` 本身不安装 apihub、不创建渠道、不填上游 key、不同步七席；完整顺序见 `pi-tower-model-hub`。

---

## 常见问题

| 现象 | 怎么办 |
|---|---|
| 体检里「没装或路径不对」 | 按报告里的安装命令装 CLI，或用 `apply` 指定路径 |
| 装完 CLI 面板还是找不到 | PATH 变了 → **重启 DSH**；或用 `apply` 的 `paths` 直接给绝对路径 |
| 「工作目录用默认的 X」 | 想换目录就 `apply` 的 `cwds` |
| 「已自动找到：…」 | 正常：配置里写的路径这台机器上没有，面板自己找到了 |
| 某家一直转圈 / 超时 | 看气泡里的报错；多半是网络、key、或第 3 步那家的配置没写对 |
| 401 / 403 | key 不对或没生效（`setx` 之后没重启 DSH）；codex 403 也可能是回落到了官方端点（`CODEX_HOME` 没指到有 `model =` 的那份 `config.toml`） |
| claude 改了用户级 settings.json 却没生效 | 工作目录里有 `.claude\settings.json` 盖着它 —— 改项目级那份 |
| openclaw 网关起不来 | `openclaw doctor`；不要手改 `gateway` 段（面板会自动退回 `--local`） |
| 终端页签进不去 | 面板自己会找真正的 `node.exe`，一般不用管；仍不行就重启 DSH |
| 「设为默认」是灰的 | 这家（pi / opencode / openclaw / hermes / mcode / kimi）由它自己的命令或配置改，见 3.2 |
| Kimi 报 `Model "…" is not configured in config.toml.` | 该别名不在 `~/.kimi-code/config.toml` 的 `[models."…"]` 里：换下拉里已配置的，或加表；Kimi 只认自己文件里声明过的别名 |
| Kimi 报 `Session "…" not found.` | 旧会话接不上了：面板会清掉旧 session id，重发一次新开会话（历史仍在面板） |
| Kimi 体检说没装 / 找不到 | 安装目录不在 PATH 时用 `ai_panel_setup` 的 `paths.kimi` 写成 `<安装目录>\kimi.cmd`；Node 需 ≥ 24.15 |
| mcode 报 `NODE_MODULE_VERSION` 不匹配 | 用真 `node.exe` 跑（面板已经这么做）；手动跑别用 Electron 自带的 node 模式 |
| mcode 报 `does not support reasoning effort selection` | 这个模型不支持 `--effort`：去掉思考档或换模型 |
| mcode 报 `--permission ask requires an interactive host` | 无人值守只能用 `smart` / `full` / `off`；`ask` 只在 TUI / ACP 里可用 |
| 模型枢纽显示「网关不可达 / 管理接口未连接 / 尚未配置 router.baseUrl / 缺少 apihub 管理令牌」 | 读 `pi-tower-model-hub`：确认 apihub 已在 `127.0.0.1:3111` 健康、用 `ai_panel_setup` 写网关地址与令牌文件路径、重载后再看；页面自己会每 8 秒重试 |
| 模型枢纽用量卡显示 0 tokens 或成功率偏低 | 对照「失败 N 次」与「最近请求」状态码/错误；token 0 可能是上游失败/流式中断的真实记账，不是 UI 算错。MiniMax Code 不在七席统计内 |
| 飞书扫码后没连上 / 发消息没回复 / 收不到审批按钮 | 读 `pi-tower-feishu`：先看抽屉状态与最近错误；白名单默认只认主人；群聊默认忽略需 @；旧机器人按提示「扫码补开飞书权限」 |
| 某家连上了但出现 401 / 403，且在用模型枢纽 | 先确认「应用并同步七席」是否成功、错误属于哪一席；不要绕过面板另手写一套配置把枢纽同步覆盖掉。OpenClaw 是常驻网关，同步后可能需其自身重载，按专项技能排查 |

---

## 边界（别越线）

1. **不写任何一家的记忆库** —— 面板与本技能都只读探测、如实报告。mcode 的数据目录 `%USERPROFILE%\.minimax` 面板**既不读也不写**。
2. **不替用户申请账号、不替用户购买/充值 API**；上游 key 由用户自己提供。直连模式下，你按上文代写各家配置前：先给用户看、得到同意、已有文件先备份、key 不回显、不写进代码 / git / 对话 / 台账。模型枢纽模式下上游 key 只经用户自己的手进派塔台→apihub 加密存库，管理令牌文件与席位令牌明文只在受保护本机文件/服务端内存里；前端和工具回执只显示指纹/尾号。飞书 App Secret 只由用户手填或扫码创建自动写入本机 IM 配置，绝不回显。
3. **不代跑未经用户同意的安装命令**。
4. 面板不判断对错、不替 agent 做决定 —— 它只负责把任务交给 CLI 并把过程呈现出来。
5. 面板给 Claude 传的拒绝清单是**运行时在本机生成**的 `%USERPROFILE%\.dsh\ai-panel-guardrails.claude.json`：只用来拒绝 Claude 读用户自己的凭据文件，不改 Claude 的任何配置。
6. **发布包里没有任何一台机器的路径、用户名、内网地址或密钥** —— 各家路径与工作目录一律来自配置（本机配置 / 配置页）或自动发现。
7. **明确例外写配置**：用户点「模型枢纽 → 应用并同步七席」后，面板会把七席独立令牌、默认模型、模型表写进七个枢纽席位的配置（写前备份；MiniMax Code 不碰）。`ai_panel_setup` 写的是派塔台自身配置（路径/目录/网关地址/令牌文件路径）；三份技能都不会让助手去读或输出任何上游 key、管理令牌明文或 App Secret。
