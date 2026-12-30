---
name: pi-tower-model-hub
description: "Use when 用户要用派塔台（PI TOWER）的「模型枢纽」：把 Claude Code、Codex、Hermes、Pi、OpenClaw、OpenCode、Kimi Code 七席统一接到一个网关，配置 apihub、渠道与模型池、席位令牌/ACL、同步七席或查看席位用量；也用于排查「网关不可达 / 管理接口未连接 / 缺少 apihub 管理令牌」。用户自备上游 API key，其余安装与接线照此完成。Windows，对应派塔台 1.90.0。"
version: 1.90.1
---

# 模型枢纽（apihub）· 从零接好

这是 [`pi-tower`](../pi-tower/SKILL.md) 的专项技能。模型枢纽是派塔台 1.85+ 的统一模型入口，1.87.1 起主页升级为图标化总览；1.90.0 起视觉收敛为安静管理台与七席用量看板（Kimi Code 为第七席）。

**一句话卖点**：用户不用逐个 CLI 研究第三方 API。渠道、上游 key、模型池只维护一次，七席各拿自己的令牌、可用清单与默认模型。

> **用户负责的只有他自己的上游 API key**（去哪买、充值、额度、服务条款）。**不要把 key 叫用户发到对话里**；推荐让用户自己在派塔台「模型枢纽 → 渠道 / 供应商」的 API Key 栏输入。它只写入本机 apihub 并加密存库，界面以后只显示指纹，不回显明文。其余能代做的安装、接线、验证都由你完成；凡是会改用户机器或重启面板的动作，先说明并取得同意。

## 1. 先认清范围与数据流

- **独立的 apihub 网关**（开源 [chinaantonyfeng/dsh-apihub](https://github.com/chinaantonyfeng/dsh-apihub)，MIT）是模型枢纽的后端，**不随派塔台插件分发**，需要另行安装。它是纯 Go、无需 C 编译器；公开 README 要求 **Go 1.27+**，Windows 已实际构建运行，Linux/macOS 理论可用但未逐一实测。
- 默认只监听本机 **`http://127.0.0.1:3111`**。不要为了本机使用改成 `0.0.0.0`，也不要把管理面暴露到公网。要跨机访问应另加 TLS、鉴权与访问控制，本技能不覆盖。
- **入枢纽的七席**：

  | 席位 | 派塔台 key | 对接 apihub 的协议 | 备注 |
  |---|---|---|---|
  | Claude Code | `claude` | Anthropic Messages（`anthropic`） | 由面板写 settings 的接入配置 |
  | Codex | `codex` | OpenAI Responses（`openai-responses`） | `wire_api = "responses"` |
  | Hermes | `hermes` | OpenAI Chat（`openai-chat`） | 同步 `config.yaml` 的 router 段 |
  | Pi | `pi` | Anthropic Messages（`anthropic`） | 面板维护其 router 模型表 |
  | OpenClaw | `openclaw` | OpenAI Chat（`openai-chat`） | 常驻网关，令牌变化可能重启 |
  | OpenCode | `opencode` | OpenAI Chat（`openai-chat`） | 每个模型必须有 `limit.output`，新版同步会写 |
  | Kimi Code | `kimi` | OpenAI Chat（`openai-chat`） | 同步 `config.toml` 的 `apihub/<模型>` 别名表与 `default_model`；令牌经 `LLM_ROUTER_KEY` 环境注入，不写进 config.toml |

- **MiniMax Code（`mcode`）永远直连 MiniMax 官方**：不经过枢纽、不占用枢纽令牌与额度、**不计入七席用量**，「应用并同步七席」不碰它。Hermes / OpenClaw 在枢纽范围内，但在飞书接入上不用内置飞书（见 `pi-tower-feishu`）。
- **Kimi Code（`kimi`）是枢纽第七席**（1.90.0 起加入；`HUB_SEATS` 含 kimi，`HUB_CLIS` 仍不含它——Kimi 的模型下拉读自己 `config.toml` 里由同步维护的 `apihub/<模型>` 别名表）：有自己的 agent（`win-kimi`）与独立令牌，计入七席用量；默认模型与别名表由「应用并同步七席」写进 `%USERPROFILE%\.kimi-code\config.toml`（只重写 `[models.*]` 与 `[providers.apihub]`、更新顶层 `default_model`，保留注释与 `[thinking]`，写前自动备份）。面板启动 Kimi（对话与终端）时把它的席位令牌注入 `LLM_ROUTER_KEY` 环境变量（还没分配席位令牌时回落 DSH 凭据库里的公共 router 令牌），令牌不落进 config.toml。以前用公共令牌以 `win-router` 记的旧用量不会追认到 Kimi 名下。详见主技能 `pi-tower` 的 Kimi Code 小节。
- 每个枢纽席位在 apihub 有一个 agent（默认名形如 `win-<席位>`），各自独立 `zh-…` 令牌。令牌明文由派塔台保存到本机 `%USERPROFILE%\.dsh\ai-panel-hub.json`，页面只显示尾号；apihub 库中存哈希。**不要手抄/展示这个文件的令牌。**
- 网关按请求的**席位令牌**识别是谁、允许哪些模型，并记账。用量看得见的前提是该席确实通过这些枢纽令牌调用；直接自己改去别家、或 mcode 直连，都不在统计里。

## 2. 开工前只读检查

1. 读主技能 `pi-tower`，调用 `ai_panel_setup`（`mode:"check"`）看八席是否可用、版本与路径是否正常。
2. 先看是否已经有 apihub，**别重复装第二套或覆盖已有数据库**：

   ```powershell
   try { (Invoke-WebRequest 'http://127.0.0.1:3111/healthz' -UseBasicParsing -TimeoutSec 4).Content } catch { $_.Exception.Message }
   ```

   正常回应 `{"ok":true,"service":"apihub"}`。若已经在线，询问用户是否已有为派塔台配置的网关和数据目录，优先复用；找到已有 `hub.tok` 就只需第 4 节接线，别启动同端口第二实例。
3. 问清用户要接哪家上游、准备用哪种协议、模型名与上下文长度。**非常见厂商不要瞎猜 base URL / 模型名 / 上下文长度**；看用户给的厂商文档或让用户确认。若用户只想先试一两家，也可只配那几家，其余席位之后再加。
4. 看默认数据目录 `%USERPROFILE%\.apihub` 是否已有 `hub.db` / `hub.key` / `hub.tok`。它们存在时保留，不要删除或打印内容。`hub.key` 丢了库里渠道密钥解不开；`hub.db`、`hub.key`、`hub.tok` 都是敏感文件，备份要放受保护位置。

## 3. 装并启动 apihub（没有现成网关时）

### 3.1 前置工具

- 需要 `git`（或从 GitHub 下载源码 zip 解压到持久目录）与 Go **1.27+**。先查 `go version`。
- 缺 Go 时先解释用途、征得同意再装官方 Go 工具链，然后重开/刷新终端让 `go` 进 PATH。不要从不明来源下二进制。
- 选一个持久安装目录，例如 `%LOCALAPPDATA%\PI-Tower\apihub`（源码与编译产物）；数据留在默认 `%USERPROFILE%\.apihub`。下面的命令以 PowerShell 为例：

```powershell
$app = Join-Path $env:LOCALAPPDATA 'PI-Tower\apihub'
if (Test-Path $app) { throw "目录已存在，先检查里面是什么；不要覆盖：$app" }
New-Item -ItemType Directory -Force -Path (Split-Path $app) | Out-Null
git clone --depth 1 https://github.com/chinaantonyfeng/dsh-apihub.git $app
Set-Location $app
$env:CGO_ENABLED = '0'
go build -trimpath -o bin\apihub.exe .\cmd\hub
if (-not (Test-Path .\bin\apihub.exe)) { throw '构建未产出 apihub.exe' }
```

   - 已经有源码目录时只做只读核对/按用户同意更新，别 `git reset --hard` 覆盖用户改动。
   - 构建会下载 Go 模块，需要网络。失败就把真实编译错误告诉用户，不要假报已装好。

### 3.2 启动与常驻

- 直接用默认参数即可：`bin\apihub.exe -addr 127.0.0.1:3111`。默认数据目录 `%USERPROFILE%\.apihub`，首次启动建库并自动生成 `hub.key` 与管理令牌文件 `hub.tok`（权限尽量收紧为仅当前用户；不要回显 `hub.tok` 内容）。
- 用后台方式启动，别让助手命令一直占住前台。例如新建 `%USERPROFILE%\.apihub\logs` 后：

```powershell
$exe = Join-Path $env:LOCALAPPDATA 'PI-Tower\apihub\bin\apihub.exe'
$data = Join-Path $env:USERPROFILE '.apihub'
New-Item -ItemType Directory -Force -Path (Join-Path $data 'logs') | Out-Null
Start-Process -FilePath $exe -ArgumentList '-addr','127.0.0.1:3111' -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $data 'logs\apihub.out.log') `
  -RedirectStandardError (Join-Path $data 'logs\apihub.err.log')
Start-Sleep -Seconds 2
(Invoke-WebRequest 'http://127.0.0.1:3111/healthz' -UseBasicParsing -TimeoutSec 5).Content
```

- 要开机/登录后自动可用，设置**用户级**启动项或登录触发计划任务：命令是上面的 `apihub.exe -addr 127.0.0.1:3111`，起始目录用程序目录。让用户知道将新增什么自启项并取得同意；不要把 token 写进任务参数。若用户不想自启，至少说明每次重启后需手动启动网关，否则模型枢纽会显示网关不可达。
- 验证：
  1. `healthz` 返回 `ok:true`；
  2. 只查存在性与长度，不打印内容：`hub.tok` 在 `%USERPROFILE%\.apihub\hub.tok` 且非空（若用自定义 `-db`/环境变量 `APAPI_ADMIN_TOKEN`，以实际数据目录/环境为准）；
  3. `hub.db`、`hub.key` 已生成。新库是空的：渠道 0、模型 0、agent 0，这是正常。
- **不要**把 `hub.key`（加密 key）或 `hub.db` 当管理令牌；派塔台要的只是 `hub.tok` 的**文件路径**。

## 4. 把派塔台接到网关（非密钥配置）

派塔台自己读取 `router.baseUrl` 与管理令牌文件。新版 `ai_panel_setup` 的 `mode:"apply"` 可以直接写这两项，不需要手改 profile 或把令牌贴进对话：

```json
{
  "mode": "apply",
  "hubBaseUrl": "http://127.0.0.1:3111",
  "hubAdminTokenFile": "<你的用户主目录绝对路径>\\.apihub\\hub.tok"
}
```

- 把 `<你的用户主目录绝对路径>` 换成用户真实的绝对路径（即把 `%USERPROFILE%` 在本机展开后的值；JSON 字符串里的反斜杠要写成 `\\`）；传绝对路径。`hubAdminTokenFile` 参数**只是路径字符串**，工具只检查文件存在并把路径写进派塔台自身配置，不读取/回显文件内容，也不写任何上游 key。
- 工具走 profile 的 `configEditor`，会重写 `router.baseUrl`（保留 router 里其它键如 `tokenEnv`），并重启面板。若当前有坐席在跑会拒绝；等答完或让用户停止。之后重载完成，打开左侧「模型枢纽」看「网关在线 / 管理接口已连接」。
- 如果该工具版本还只支持 `paths/cwds`：让用户更新派塔台到 **1.87.1+** 并重启 DSH/新开对话以拿到新版技能与工具；不要擅自大改用户的 DSH 配置。万不得已手改派塔台配置时，先备份、只增加值，并确认 `@local/ai-panel` 的 `router.baseUrl` 与 `hubAdminTokenFile` 位置；不要输出含凭据的整份配置。旧本机配置 `%USERPROFILE%\.dsh\ai-panel-config.json` 也可能保存这些键，profile 配置优先，别写成两份冲突值。
- 故障区分：
  - 页面「尚未配置 router.baseUrl」→ 网关地址没写进去或仍用旧面板。
  - 「未找到 apihub 管理令牌 / 管理接口未连接」但网关在线 → 路径不对、文件为空、用了错的 `hub.key`，或该网关用环境变量/DSH 凭据 `HUB_ADMIN_TOKEN` 而不是文件。核对真实文件位置；不要把令牌文本交给工具或发到对话。
  - 「网关不可达」→ apihub 没起、端口不对、启动即崩（看 `.apihub\logs\apihub.err.log`，只报与密钥无关的错误摘要）。新版界面首次失败会自动重试并在窗口可见时刷新，不需要用户狂按刷新。

## 5. 配渠道与模型池

### 5.1 渠道 / 供应商：用户亲手填 key

打开「模型枢纽 → 渠道 / 供应商 → 新增渠道」。你可以把其它字段准备好、让用户只做最敏感的一步：

- **名称**：用户认得的标签（例如「DeepSeek 官方」「公司中转」）。别把 key 写进名称/备注。
- **协议**：按上游实际支持的 API 选 `openai-chat`（OpenAI Chat/compatible `/v1/chat/completions`）、`openai-responses`（`/v1/responses`）或 `anthropic`（Anthropic Messages）。不确定时看上游文档或问用户，别猜。
- **Base URL**：填上游厂商文档给服务地址；OpenAI 兼容服务通常是 `https://…/v1`，Anthropic 协议按其文档（一般不带末尾 `/v1`）。这是上游地址，**不是**本地 `127.0.0.1:3111`。不确定就先停下来问。
- **API Key**：★ **让用户自己在该密码栏输入并保存**。保存后界面只显示指纹，说明已加密入库；不要叫用户把 key 发到对话里，也不要写进技能备注、日志、脚本、截图。
- 优先级小者优先，默认 100 可从简；先保持启用。
- 若同一上游同时提供多种协议，可各建一条渠道（例如同一家的 Chat 与 Responses 各一条）以获最佳原生兼容；只有一种时建一条即可，网关会对跨协议请求做翻译，但流式工具调用等复杂特性应实际小流量验证。发送给上游的请求仍使用上游真实模型名，不是派塔台显示名。

**助手能代做的部分**：非密钥字段的整理、核对协议/URL/模型名、若拿到用户明确授权且本机有界面自动化可帮忙填表，但密码栏仍应让用户本人输入；没有界面自动化时就用清楚的一句话请用户完成输入并告诉他点哪个按钮。保存前不要截屏带出 API Key。

### 5.2 模型池

1. 进「模型池 → 新增模型」：所属渠道选上一步渠道；**上游 `model_id`** 必须与厂商 API 的真实模型名一致；显示名留空则同名，也可起用户友好的名字；上下文长度按厂商实际上限填（或用户确认的保守值，别乱写 1M）；启用。
2. 同一显示名可在多条渠道/协议上登记，网关会按同协议优先、再按优先级选路。新增后回「席位分配」应能看到模型名可勾选。
3. 助手若用本机管理 API 批量补**非密钥**模型元数据，可先只读 `GET /admin/api/channels`、`GET /admin/api/models`（带管理令牌，令牌只在进程内从 `hub.tok` 读取，不回显）；POST 前向用户展示将新增/修改哪些行并得到同意。能走面板表单就走表单，别绕过派塔台自己另建一套席位令牌或 ACL，否则状态文件不同步。

## 6. 席位分配与「应用并同步七席」

1. 进「席位分配」：七张彩色卡按 Claude Code、Codex、Hermes、Pi、OpenClaw、OpenCode、Kimi Code 排开；每席独立令牌状态（「令牌就绪 …尾号」或「尚未分配令牌」，注意「就绪」只代表已分配，不代表此刻在线）。勾选该席可用模型，选「默认模型」，可选「思维档位」（来自模型元数据与 CLI 支持的交集；外部终端直接运行仍用其自身配置）。点该席「保存分配」只保存期望态，页面会提示还需同步才生效。MiniMax Code 是虚线直连固定卡，不可在此勾选。
2. 点右上 Hero 的「应用并同步七席」，或「同步与记录」里的同名主按钮。它会：
   - 为七席创建或复用 apihub agent 与独立令牌、写 ACL / 默认模型 / 允许的模型清单；令牌明文只存本机 `ai-panel-hub.json`；
   - 把接入配置写进各家 CLI（全部**写前自动备份**）：Claude 的 settings、Codex 的 config.toml（model/provider/base_url）、Pi 的 router 模型表、OpenCode 的 router 模型表与默认模型及 `limit.output`、OpenClaw 的默认模型与 `.env` 的枢纽令牌（变了且没有 OpenClaw 回合在跑时重启其网关）、Hermes 的 `config.yaml` router 段、Kimi 的 `config.toml`（`[providers.apihub]`、`[models."apihub/<模型>"]` 别名表与 `default_model`）；mcode 完全不动；
   - 返回逐席报告：「沿用令牌/新令牌、允许模型数、默认模型」与「CLI 已同步/失败原因」，显示在同步页「上次同步报告」。没装或未配置好的那家可能在报告里失败，其他成功的照常；按错误修那一家再同步，不要声称八席全好（同步只覆盖七个枢纽席位；mcode 直连不走同步）。
3. 这一步会改七家 CLI 配置，是面板**唯一的批量写别家配置例外**；必须是用户明确点按钮或明确让你操作。不要在技能/助手中另外手写同一席的直连配置来「双保险」，两套会互相覆盖造成假同步。
4. 这部分是“派塔台→apihub→CLI”的顺序；只保存渠道/模型而未点同步，CLI 还不会自动拿到新令牌与默认模型。

## 7. 验证与用量怎么读

- **连通**：网关在线、管理接口已连接；总览顶部指标应显示渠道启用数、去重可用模型数、令牌就绪席位数、累计调用。真实数字因用户而异，不能把示例数字写死。
- **逐席真实验证**：在派塔台对已同步的席发一句无害短问（如「只回复 OK」），看有正文、正常结束、无 error；回总览看该席请求/用量是否增长。首次可能是 0 tokens 但请求增加，要结合状态判断。mcode 直接测试它自己的 CLI，不进枢纽用量。
- **用量看板口径（1.87.1）**：
  - 数据来自 apihub `/admin/api/usage`：`stats` 是**全量累计**，按 `agent × model` 汇总 `requests / prompt_tk / completion_tk / errors`；`recent` 是最多最近 100 条请求样本（含时间、agent、模型、状态码、耗时、错误）。页面每 8 秒静默刷新，首次失败有「立即重试」。
  - 总览按七席聚合：调用次数、输入/输出/总 tokens、占七席调用次数比例色带、成功率、失败次数、最近活跃、平均耗时、最近模型；下方有 MiniMax Code 直连说明不计入（它不走枢纽）。
  - 成功率按 `(requests - errors) / requests` 算；`errors` 是状态码 ≥400 的记录。**它是历史代理指标，不等于服务当前健康度**，小样本尤其波动大。平均耗时用最近 100 条样本，不是全量；最近活跃也只是样本里最新时间。
  - **0 tokens ≠ 没有调用**：上游失败、流式中断时可能记 0 token，但请求仍计数（例如 Pi 可能显示有调用、0 tokens、成功率不满百）。如实解释，不要编造用量或把 0 当无请求。
  - 管理接口没连上时不显示伪造的 0，而是「— / 等待管理接口」。看到旧数据要说明它可能滞后。
  - `recent` 时间按 apihub 原始记录展示；排查时不要把样本里的短模型名或错误摘要当完整日志。
- **安全**：截图或发给用户的截图不要包含密钥、渠道指纹不需要时可遮；不要展示 `ai-panel-hub.json` 明文、`hub.tok`、`hub.key`、`.env` 令牌或 im 配置 secret。

## 8. 常见故障速查

| 现象 | 先查什么 / 怎么做 |
|---|---|
| 页面「网关不可达」 | `127.0.0.1:3111/healthz`；进程/端口/日志。网关可能随开机启动项未启用。修复后页面自动重试，不必反复重装。 |
| 「尚未配置 router.baseUrl」/「缺少管理令牌」 | 第 4 节 `ai_panel_setup(mode:"apply")` 是否成功、面板是否已重载；`hubAdminTokenFile` 必须存在且指向 `hub.tok`，不是 `hub.key`。 |
| 「管理接口未连接」但 healthz ok | `hub.tok` 路径/是否空/权限；网关是否换了数据目录或使用 `APAPI_ADMIN_TOKEN`/环境变量。401 是令牌不匹配，不是插件坏了。不要回显令牌内容。 |
| 新装却无渠道、无模型 | 新库本来就是空的；让用户在渠道页添加并亲手填 key，再添加模型。 |
| 用户渠道保存失败 | 名称/协议/base URL 是否空或格式错；key 是否被用户粘贴到错误字段；不要要求他发 key 给你。请用户重输即可，界面不回显。 |
| 席位卡看不到某个模型 | 模型是否停用/保存失败；显示名是否拼写不同；回模型池核对启用状态再保存分配。 |
| 席位显示「令牌就绪」但没调用记录 | 只是令牌已分配；要保存分配并「应用并同步七席」，再用该席实际对话；外部终端绕开配置不会记账。 |
| 同步报告某席失败 | 看该席真实错误（CLI 未安装、配置不存在、文件占用）；只修该席重新同步。OpenClaw 常驻网关需重启生效，若它正忙同步会谨慎处理。不要把 mcode 硬塞进同步。 |
| 用量全是 0 或总数很小 | 是否刚启用新库；是否只用了直连 mcode；请求是否走其他 key。看「最近请求」状态码与错误。只有成功经过 apihub 的记录才计入。 |
| 用量页面整块空白/旧 | 新版会显示连接中或等待管理接口，并自动重试；若代码还是旧界面，重载派塔台并刷新客户端，确认徽标/版本为 1.90.1（v93）。不要为了刷新反复停网关。 |
| Claude/Codex 等同步后仍 401/403 | 看同步报告是否成功与最近请求错误；确认请求实际走了枢纽地址与独立令牌（直连 env 可能残留覆盖，如旧 `VECTIDE_API_KEY`、旧 `ANTHROPIC_*`）；让用户/助手在改旧配置前备份。不要打印令牌。Codex 还要核对 provider 与 wire_api。 |

## 9. 边界清单

- 不替用户购买/充值/申请上游 API key；**不要求用户在对话中发送上游 key、管理令牌或 App Secret**。
- 不在回复、代码、git、日志、台账、记忆里写密钥字面量或管理令牌；只描述路径、指纹、尾号、是否存在。
- 不把 apihub 管理面暴露公网；不删除既有 `hub.db/hub.key/hub.tok`；升级/改配置先备份、先征得同意。
- 不手写 `ai-panel-hub.json` 里的席位令牌，不绕过派塔台的令牌/ACL 同步；只让面板 `ensureHubSeats/sync` 写。外部 API 仅用于只读或经授权的非密钥字段准备。
- 停用派塔台插件不会卸载 apihub 自启项，也不会自动回滚七家 CLI 配置；用户要求清理时先看备份文件并征得同意，别直接删整个目录。
- 模型枢纽没装/不可用时，直连的八席基础能力和飞书（若已配置）仍可各自工作，但用量页不伪造数据。
