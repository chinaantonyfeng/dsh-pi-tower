# PI TOWER（派塔台）

在一个界面里调用七个 AI 编程命令行助手：**Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode / MiniMax Code**。

> 本项目是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的**第三方插件**，
> 不是 DeepSeek 官方出品，也未获其背书。已在 DSH **0.2.2-rc.5** 上验证；
> DSH 官方声明目前处于 developer preview，会有兼容性破坏性变更。

## 它做什么

- **统一对话**：像聊天一样给任意一家派任务，支持会话续接、回顾、复制。
- **长对话不卡**：输入框只更新它自己 —— 打字不会重画整段对话，也不会每次按键都把全部会话重新存一遍。
- **输入框「＋」是一个菜单**：「添加」图片或视频、看产物清单；「指令」压缩上下文、新建对话、停止这一轮、历史会话、导出为 Markdown、本会话成本、全部指令。键盘 ↑/↓ 选、Enter 执行、Esc 关闭。「压缩上下文」是让这家把当前对话压成一份交接摘要，再开一条新会话只带摘要继续（旧对话留在历史里）。
- **统一终端**：真终端（xterm + node-pty），带 TUI 页签。
- **交付产物直接看**：agent 产出的图片、视频、音频、PDF、网页、文本 / 代码会在对话里变成可点的卡片 —— 图片点开可放大、视频可直接播、网页在沙箱里预览；表头的「产物」按钮列出这次对话与该家工作目录里的最近产物。
- **审批卡片**：要动你的文件，先问过你。
- **状态可见**：侧栏状态点、「谁在飞」浮标、右侧提问刻度。
- **运维小工具**：体检（`/health`）、自动任务（`/bots`）、角色（`/persona`）、诊断（`/diag`）。
- **自动发现**：装好插件就能找到本机已装的 CLI；没装的会告诉你怎么装。
- **随附装机技能**：`skills/pi-tower/SKILL.md` —— 让 DSH 照着它帮你装 CLI、配模型、逐个验证。

面板只做接入与呈现，**不替任何一家做决定**：各家自己的模型与权限仍由它们自己的配置决定。

## 安装

1. 先装好 DeepSeek Harness，并确认能正常对话（本项目在 **0.2.2-rc.5** 上验证）。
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

- DeepSeek Harness（验证过 0.2.2-rc.5）
- Node.js（`node-pty` 是原生模块；若终端页签提示未安装，在插件目录执行 `npm i`）
- 七家 CLI 各自安装（命令表在 `skills/pi-tower/SKILL.md`）

## 已知限制

- 七家 CLI 的安装命令**尚未在全新机器上逐一验证**。
- Hermes 选默认模型需要用户交互（`hermes model`）。
- Codex 的 `wire_api` 取值依服务商而定。
- MiniMax Code（mcode）仍在 0.x，参数与输出格式可能变化；面板不列出它的历史会话；面板只保证把图片随 `--file` 送到，**模型看不看得见图由模型决定**。
- 图片附件目前只接入了四家（Codex、Claude Code、Hermes、MiniMax Code）；Pi、OpenCode、OpenClaw 的图片暂时传不过去。
- 面板**只读**密钥（DSH 凭据库 / 环境变量 / `~/.mmx/config.json`），从不写入任何一家的记忆库。
- 交付产物通道**只读**，只允许读取各家自己工作目录里的白名单类型文件；代码类文件只打开所在文件夹、不会被执行；产物卡片只识别绝对路径。

## 目录

| 路径 | 内容 |
|---|---|
| `index.js` | 服务端：七个 agent 的接入、路由、自动发现 |
| `client.js` | 面板界面 |
| `discover.js` | 在本机寻找已安装 CLI 的可执行文件 |
| `artifacts.js` | 交付产物的只读服务（文件预览、清单、打开所在文件夹） |
| `cordis.patch.yml` | DSH 插件挂载配置 |
| `icons/` | 七家 CLI 的标识图标（第三方，详见第三方声明） |
| `static/` | 捆绑的 xterm 前端资源 |
| `skills/pi-tower/SKILL.md` | 装机与配置技能（给 DSH agent 读） |
| `docs/DETAIL.md` | 详细说明 |

## 许可与政策

- [LICENSE](LICENSE) —— MIT
- [OPEN_SOURCE_POLICY.md](OPEN_SOURCE_POLICY.md) —— 完全开源；可修改、可再分发、可商用，**须注明出处**
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) —— 第三方代码、图标与商标声明

## 声明

本项目与 DeepSeek、Anthropic、OpenAI、Nous Research、MiniMax 及本项目接入的各 CLI 厂商**无关联**，
未获其授权或背书。所有被接入的命令行工具由用户自行安装、使用并承担相应费用与条款。
