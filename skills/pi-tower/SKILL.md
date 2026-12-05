---
name: pi-tower
description: "Use when 用户要安装、配置、自检或使用派塔台（PI TOWER）面板 —— 在一个界面里调用 Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode / MiniMax Code 七个 CLI agent。含：从零装机（装 CLI、配 API key 与模型、验证）、路径与工作目录怎么配、面板各功能怎么用、常见报错怎么修。Windows 版。"
version: 1.73.0
---

# 派塔台（PI TOWER）· Windows 装机与使用手册

派塔台是 DSH 的一个插件：在左侧栏给七个 CLI agent 各一个入口，统一对话、终端、审批、体检与自动任务。
它**不自研 agent 能力** —— 各家 CLI 怎么干活、怎么记记忆，都归它们自己。

## 用户要提供什么（★ 只有这些）

| # | 用户给你什么 | 说明 |
|---|---|---|
| 1 | **一个 API key** | 哪家的都行（Anthropic / OpenAI / DeepSeek / MiniMax / 通义 / 智谱 / 硅基流动 / OpenRouter / 自建中转 …） |
| 2 | 非常见厂商时：**服务地址（base URL）+ 模型名** | 不确定就问，**不要瞎猜 base URL** |
| 3 | 一句同意 | 允许你代跑安装命令、允许你写各家的配置文件 |
| 4 | （只有用 MiniMax Code 且走托管登录时）**他自己跑一次 `mcode login --region cn`** | 登录要浏览器和账号，只能由用户自己做；走 key 方式就不需要这一条（见 3.2） |

用户的基础：**Windows 10/11 上装好 DSH 并能正常对话**，再装派塔台插件（这份技能随插件自动装到 `%USERPROFILE%\.dsh\skills\pi-tower\SKILL.md`）。
要代理才能连的服务：**让用户自己配好代理**（面板不代配）。

**剩下的一切由你（DSH agent）来做**；面板自己**不装 CLI、不写各家配置、不写密钥文件**。

## 总流程（五步）

1. **自检** → 2. **装缺的 CLI** → 3. **配 key 与模型** → 4. **验证** → 5. **告诉用户怎么用**

只想用其中一两家就只装那几家；其余在面板里显示「没装」是正常的。

---

## 第 1 步：自检（只读，什么都不改）

调用工具 **`ai_panel_setup`**（默认 `mode: "check"`）。它逐家告诉你：能不能用、面板**实际会跑哪个可执行文件**、这个值来自「按配置（含面板本机配置）/ 自动发现 / 没找到」、**实际会在哪个目录**工作、没装的那家附**安装命令**。
把结果用几句人话转述给用户，不要把原始输出整段贴出来。

**工具列表里没有 `ai_panel_setup`？** 说明插件是在这场对话开始之后才装/才重启的 —— 请用户开一个新对话再试，别自己猜路径去改文件。

面板找 CLI 的顺序：**用户配置 → PATH → npm 全局目录（`%APPDATA%\npm`、`%LOCALAPPDATA%\npm`、`%ProgramFiles%\nodejs`、`NPM_CONFIG_PREFIX`）→ `%LOCALAPPDATA%\hermes\bin` / `%LOCALAPPDATA%\Programs\hermes\bin`**；openclaw / opencode 还会找 npm 前缀下的包内入口。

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

Windows 注意事项：

- 没有 Node.js 先让用户装（`winget install OpenJS.NodeJS.LTS` 或官网安装包）；npm 装出来的 CLI 在 `%APPDATA%\npm`。
- PowerShell 里用 **`npm.cmd`**，不要用 `npm`（会先命中 `npm.ps1`，受执行策略影响）。
- 装完 **PATH 变了要重启 DSH** 才看得到（`%APPDATA%\npm` 一般本来就在 PATH 里，那就只需再 check 一次）。
- pipx 装的 Hermes 在 `%USERPROFILE%\.local\bin`，要 `pipx ensurepath` **并重启 DSH**。
- **绝不要**用 npm 上的 `hermes-agent` 包（那是第三方非官方桥接包）。
- mcode 装完是 npm 的 `mcode.cmd` shim（真入口是包里的 `cli.js`）：面板会自己解析出入口，**并且必须用真 `node.exe` 起**（它包里的原生模块是按安装时的 Node 编译的，Electron 自带的 node 模式会报 `NODE_MODULE_VERSION` 不匹配）。这一条面板已经处理，你不用管；只是别把 mcode 装到 Node 版本不满足的机器上。

---

## 第 3 步：配 key 与模型（★ 这一步让「只给 key 就能用」成立）

### 3.0 先问用户三件事

1. **key 是哪家的？**
2. **key 本身**（**不要在回复里回显**）。
3. 非常见厂商：**base URL** 和 **模型名**。

**key 是哪家的，就配到能接那家的 CLI 上** —— 一家 key 不一定各家都能用；用不了的那几家如实告诉用户「这家要另一家的 key」。

### 3.1 key 放哪里

最终要进到那家 CLI 自己的配置里（3.2 逐家写）。**面板会自动注入这三个环境变量**，用得上就省事：

| 变量名 | 面板注入给 | 面板从哪读（按这个顺序） |
|---|---|---|
| `VECTIDE_API_KEY` | codex / pi / opencode | DSH 凭据库 `%USERPROFILE%\.dsh\.credentials.yaml` 里 `refs:` 下的 `VECTIDE_API_KEY:`（**优先**）→ 同名环境变量 |
| `MINIMAX_API_KEY` | codex / openclaw / **mcode** | 同名环境变量（**优先**）→ `%USERPROFILE%\.mmx\config.json` 的 `api_key` |
| `MINIMAX_CN_API_KEY` | pi | 面板自己从上面的 MiniMax key 填（并把 pi 环境里的 `MINIMAX_API_KEY` 删掉，免得选错端点） |

- 写环境变量：`setx VECTIDE_API_KEY "<key>"`（用户级）→ **必须重启 DSH 才生效**。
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
- 面板**不改** pi 的任何文件。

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

  面板会给 opencode 注入 `VECTIDE_API_KEY`；**面板不改**它的任何文件。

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
- 面板**不改** openclaw 的任何文件。

#### Hermes

- **加 key（可非交互）**：`hermes auth add <provider> --type api-key --api-key "<key>" --label "<备注>"`（provider id 例如 `anthropic` / `openai-codex` / `openrouter`，以 `hermes model` 列出的为准）。查看：`hermes auth list`、`hermes auth status`。
- **选默认模型（交互，必须用户自己跑）**：`hermes model` 或 `hermes setup model`。
- 验证：`hermes status`。
- 面板**不改** hermes 的任何文件（只在配置了 `hermesHome` 时传 `HERMES_HOME`）。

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
- **面板不改 mcode 的任何文件**：面板既不读也不写 `%USERPROFILE%\.minimax`；它的「设为默认」是灰的。
- **常见报错**：
  - `was compiled against a different Node.js version … NODE_MODULE_VERSION` → 用**真 `node.exe`** 跑（面板已经这么做）；手动跑时别用 Electron 自带的 node 模式。
  - `does not support reasoning effort selection` → 这个模型不支持 `--effort`，去掉它（或换模型）。
  - `--permission ask requires an interactive host` → 无人值守只能用 `smart` / `full` / `off`；`ask` 只在 TUI / ACP 里可用。
  - 起不来 / 报 Node 版本 → 它要求 `>=22.19 <23 || >=24 <27`。

### 3.3 面板的「设为默认」只支持 claude / codex

输入框上方那排里的「设为默认」只对 claude、codex 有效（面板只写这两家的模型行，并先备份）。pi / opencode / openclaw / hermes / mcode 的按钮是灰的 —— 按 3.2 里各自的做法改。

---

## 第 4 步：验证

1. 再跑一次 `ai_panel_setup`（`mode: "check"`）：装的那几家应当 ✔，「可执行文件」是真实存在的路径。
2. 在面板里对每家发一句「你好，回复 ok」—— **看有没有正文回来**（各家输出格式不同：claude 给 `result`，codex / pi / openclaw 只给 `usage`，hermes 给 `text`+`done`，mcode 给 `item.completed` 的正文 + `exec.completed`；**有正文 + 正常结束 + 无 error 就算过**）。
3. 有一家不过 → 对照下面「常见问题」。

---

## 第 5 步：告诉用户怎么用（讲人话）

- **左侧栏七个图标** = 七个 agent；点头部「总览」看每家一张卡（能不能用 + 擅长什么）。
- **空状态的三张示例卡**可以点，点一下就把提示词填进输入框；输入框上方的**起手式**（解释代码 / 修报错 / 写脚本 / 总结文件）同理。
- **右上角**：体检（看各家状态与失败原因）、收起、导出、终端、高级设置（右栏默认收起）、新对话。
- **右侧一列横杠** = 提问刻度，一次提问一根，点一下跳到那一轮。
- **终端页签**是各家自己的 TUI：回看 / 复制 / 同步到对话。
- **自动任务**（`/bots`）让某个 agent 按间隔或目录变化自己干活。
- 报错气泡已经说人话（「发生了什么 + 你该做什么」），原始报错折叠在下面。

---

## 要固定路径或工作目录（可选）

用 `ai_panel_setup` 的 `mode: "apply"`：

- `paths`：`{"claude": "<claude 可执行文件的绝对路径>"}`；给空字符串 = 清掉这一项，交给自动发现。
- `cwds`：`{"claude": "<工作目录的绝对路径>"}`；给空字符串 = 用默认目录。
- 只写**派塔台自己的配置**（走官方 configEditor）。**绝不写任何一家的内部配置文件**（`~/.claude`、`~/.codex`、`~/.pi`、`~/.config/opencode`、openclaw 的配置 …），也**不写它们的记忆库**。
- 这个 profile 存不了插件配置时，apply 会改写面板的**本机配置** `%USERPROFILE%\.dsh\ai-panel-config.json`（不进包、不进 git），**下次面板启动时生效**（重启 DSH，或在「插件」页把派塔台关一次再开）。
- 面板还认两个本机配置项：`extraSearchDirs`（额外搜索目录 / npm 前缀）与 `openclawSnapshotsRoot`（openclaw 私有快照根目录）。
- 走 configEditor 的 apply 会让面板重启一次；**有 agent 正在跑时它会拒绝** —— 先等那一轮答完，或让用户点「停止」。
- 路径写错/不存在时工具直接报错，不会写进去。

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
| 「设为默认」是灰的 | 这家（pi / opencode / openclaw / hermes / mcode）由它自己的命令改，见 3.2 |
| mcode 报 `NODE_MODULE_VERSION` 不匹配 | 用真 `node.exe` 跑（面板已经这么做）；手动跑别用 Electron 自带的 node 模式 |
| mcode 报 `does not support reasoning effort selection` | 这个模型不支持 `--effort`：去掉思考档或换模型 |
| mcode 报 `--permission ask requires an interactive host` | 无人值守只能用 `smart` / `full` / `off`；`ask` 只在 TUI / ACP 里可用 |

---

## 边界（别越线）

1. **不写任何一家的记忆库** —— 面板与本技能都只读探测、如实报告。mcode 的数据目录 `%USERPROFILE%\.minimax` 面板**既不读也不写**。
2. **不替用户申请账号**；面板自己只**读** key（DSH 凭据库 / 环境变量 / `~/.mmx/config.json`），**从不写**密钥文件；它唯一会写的别家文件，是 claude 的 `settings.json` 与 codex 的 `config.toml` 里的**模型行**（仅当用户点「设为默认」，且先备份）。你代写各家配置时：先给用户看、得到同意、已存在的文件先备份、key 不回显、不写进代码 / git / 对话 / 台账。
3. **不代跑未经用户同意的安装命令**。
4. 面板不判断对错、不替 agent 做决定 —— 它只负责把任务交给 CLI 并把过程呈现出来。
5. 面板给 Claude 传的拒绝清单是**运行时在本机生成**的 `%USERPROFILE%\.dsh\ai-panel-guardrails.claude.json`：只用来拒绝 Claude 读用户自己的凭据文件，不改 Claude 的任何配置。
6. **发布包里没有任何一台机器的路径、用户名、内网地址或密钥** —— 各家路径与工作目录一律来自配置（本机配置 / 配置页）或自动发现。
