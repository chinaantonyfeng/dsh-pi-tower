# 派塔台（PI TOWER）固定品牌标识

> 定稿日期：2026-12-28（北京时间）。状态：本地定稿，仅用于本地 `ai-panel`；尚未同步到 GitHub、Gitee 或任何 Release。

## 正式图形

深海军蓝圆角方形底、银蓝色终端窗口描边、暖橙提示符 `>`、薄荷绿光标 `_`。四个角在圆角外透明，图形本身不含文字。

**母版：`pi-tower-logo-1024.png`（1024×1024 RGBA）。** 其余尺寸全部由母版派生，不再单独生成或重绘。

| 文件 | 尺寸 | 用途 |
|---|---|---|
| `pi-tower-logo-1024.png` | 1024×1024 | 归档母版、重新导出各尺寸的唯一来源 |
| `pi-tower-logo-512.png` | 512×512 | 大图、商店与 README 物料 |
| `pi-tower-logo-180.png` | 180×180 | 本机插件 `./icon` 导出（33,537 B，在 DSH 的 256 KiB 图标上限内） |
| `pi-tower-logo-80.png` | 80×80 | 已内嵌进 `client.js`，七席顶栏按 20px 显示，4× 像素密度 |
| `pi-tower-logo-40.png` | 40×40 | 小尺寸备用（2× 像素密度） |

## 来源与定稿依据

- 生成工具：本机 `mmx.cmd` v1.0.31，`image generate --model MiniMax-H3-Image`，以旧的 `assets/icon-512.png` 为参考图、`--size 1024x1024 --output-format png --n 4` 一次生成四个候选；seed 不被该模型支持，因此未固定 seed。
- 第一批 `image-01` 四张把提示符画成了两根斜杠，缩小后像暂停键，**未采用**。H3 参考图编辑的四个候选全部保留在包外候选目录；选中的是 **A（`pt-logo-h3_001.png`）**：终端描边最简洁、橙色 `>` 与绿色光标在小尺寸下最清楚。
- 原始候选（保留不改）位于包外相对路径 `../../branding/pi-tower/candidates/h3-ref-20261228/pt-logo-h3_001.png`，SHA-256 `ea94373f387d93e7b16305d6ad1a713b6f3d855d679252ed18cb9d69fbaa8d35`。
- 后处理只动背景与尺寸：按实际外轮廓去除圆角外不透明深色底、生成透明通道并清理抗锯齿边缘底色，再用 Lanczos 缩出 512/180/80/40。母版内部像素与候选一致；图形、配色与构图未重画。

## 定稿文件校验（SHA-256）

- `pi-tower-logo-1024.png`：1,012,607 B，`a26e6fe0afbfa38ea13ca807d8f98822632c30ca48b6aaaef08a2cd7c413a8b5`
- `pi-tower-logo-512.png`：248,931 B，`c2000c5429d11f3bca34db15b3a02012efceacd992b23cb4ceb8b19751396ef0`
- `pi-tower-logo-180.png`：33,537 B，`707fe4182e5ce84075eb2e152ad71bbee892bac37bfa934bca3d6d4db7931668`
- `pi-tower-logo-80.png`：8,290 B，`066429dbe9311d72c4bc89d3d587d0beabe3660dc5000625de40a9b2ea2f24a0`
- `pi-tower-logo-40.png`：2,747 B，`02506b6b1f07f8f7984a283af18bcb9bf754c6e8e5ef366e02a47313488772c1`

## 使用规则

- 只能从上述定稿文件派生；保持比例、圆角透明边界、原配色与字形，不拉伸、不镜像、不改色、不加文字或描边。
- 界面最小显示尺寸 20px；顶栏当前用 80px 图按 20×20 CSS 像素显示（4× 密度），不要再用小于 40px 的源图去放大。
- 更换母版时，必须重新导出全部尺寸、替换 `client.js` 中内嵌的 80px 图，并运行 `tests/panel-brand-logo.test.mjs`；测试会核对内嵌字节、尺寸、透明通道与 `./icon` 导出一致性。
- 这是派塔台自己的标识，不替代七个 CLI 席位的厂商图标；席位图标仍由 `icons/` 提供。

## 同步边界与后续

- 本机 `ai-panel` 已使用新标：`client.js` 七席共用顶栏内嵌 80px 定稿图；`package.json` 的 `./icon` 导出指向 `brand/pi-tower-logo-180.png`，`brand` 已加入发布文件清单。根目录旧 `icon.svg` 仅保留作旧版备份，不再被 `./icon` 或顶栏引用。
- **尚未同步**：`dsh-pi-tower` 发布仓、GitHub/Gitee、Release、npm、市场图标与 README 仍是旧标；后续用户安排大升级时，把 `brand/` 定稿文件与 `package.json`、`client.js`、测试一起同步，再决定把发布仓的 `assets/icon-180.png`、`assets/icon-512.png`、市场图标和旧 `icon.svg` 替换或退役。
