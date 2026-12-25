# 第三方声明（THIRD_PARTY_NOTICES）

本项目（PI TOWER / 派塔台）是 DeepSeek Harness 的**第三方插件**，不是 DeepSeek 官方出品，也未获其背书或授权。
"DeepSeek Harness" 与 "DSH" 是 DeepSeek 的商标；本项目仅在描述中如实说明「基于 / 兼容 DeepSeek Harness」。

## 1. 捆绑进仓库的第三方代码

| 文件 | 来源 | 许可 |
|---|---|---|
| `static/xterm.js`、`static/xterm.css` | [@xterm/xterm](https://github.com/xtermjs/xterm.js) 6.0.0 的压缩产物 | MIT，版权归 The xterm.js authors 所有 |
| `static/addon-fit.js` | [@xterm/addon-fit](https://github.com/xtermjs/xterm.js) 0.11.0 的压缩产物 | MIT，版权归 The xterm.js authors 所有 |
| `static/openui-bundle.min.js`、`static/openui-styles.css` | [@openuidev/browser-bundle](https://github.com/thesysdev/openui) 0.2.4 的浏览器渲染包与样式 | MIT，版权归 Thesys / OpenUI contributors 所有 |
| `static/openui-prompt.txt` | OpenUI 官方 openui-lang 系统提示（由 `@openuidev/lang-core` 1.3.0 的提示词生成器 / openuiChatLibrary 生成） | MIT，版权归 Thesys / OpenUI contributors 所有 |

MIT 许可要求在再分发时保留版权与许可声明；上述文件经过压缩，原始版权头已不可见，
因此在此处集中声明。xterm 许可全文见 <https://github.com/xtermjs/xterm.js/blob/master/LICENSE>；
OpenUI 许可全文见 <https://github.com/thesysdev/openui/blob/main/LICENSE>。
`static/openui-frame.html` 是本项目自己写的承载画框（不含上述第三方代码），用于 `/openui` 试验功能；
该功能默认不启用，不使用时这些静态文件不会加载。

## 2. 安装时由 npm 拉取的依赖（不随仓库分发）

| 包 | 版本 | 许可 |
|---|---|---|
| `node-pty` | 1.1.0 | MIT，Microsoft Corporation |
| `@xterm/xterm` | 6.0.0 | MIT |
| `@xterm/addon-fit` | 0.11.0 | MIT |
| `@larksuiteoapi/node-sdk` | ^1.73.0（当前解析 1.73.0） | MIT，Lark Technologies / 飞书开放平台官方 SDK；用于内置飞书 IM 的长连接、消息/富文本卡片发送与更新、卡片回传回调（`card.action.trigger`）及扫码创建应用（<https://github.com/larksuite/node-sdk>） |
| `qrcode` | ^1.5.4（当前解析 1.5.4） | MIT，Soldair / node-qrcode contributors；用于把飞书扫码授权链接生成为二维码图片（<https://github.com/soldair/node-qrcode>） |

以上 npm 依赖只在用户本机 `npm i` 时拉取，不随本仓库分发；其各自传递依赖的许可见对应包的 `package.json`。

## 3. 图标与名称

`icons/` 下的七个图标（`claude.png`、`codex.png`、`hermes.png`、`mcode.png`、`openclaw.png`、`opencode.png`、`pi.png`）
是各命令行工具厂商的官方标识图形，仅用于在界面上标识「这一行是哪个工具」。

- Claude Code — Anthropic
- Codex — OpenAI
- Hermes — Nous Research
- Pi — 其各自权利人
- OpenClaw — 其各自权利人
- OpenCode — 其各自权利人
- MiniMax Code — MiniMax（`mcode.png` 由项目维护者提供，为 MiniMax Code 的官方标识图形）

这些名称与图形均为各自权利人的商标或受版权保护的材料。本项目与上述厂商**无关联**，
未获其授权或背书，也不代表它们对本项目的认可。若权利人认为此处的使用不当，请提 issue，我们会配合调整。
