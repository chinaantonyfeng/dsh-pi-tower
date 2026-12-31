import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

const cssStart = client.indexOf('const GLOBAL_CSS')
const panelStart = client.indexOf('const PANEL_CSS = ARTIFACT_CSS')
const cssEnd = panelStart >= 0 ? client.indexOf('`;', panelStart) : -1
const css = cssStart >= 0 && cssEnd > panelStart ? client.slice(cssStart, cssEnd) : ''

const rule = (source, selector) => {
  const start = source.indexOf(`${selector}{`)
  if (start < 0) return ''
  const open = start + selector.length
  const close = source.indexOf('}', open)
  return close < 0 ? '' : source.slice(open + 1, close)
}

test('席位面板 CSS 只用品牌色 token，不再有青色、渐变、发光与脉冲动画', () => {
  assert.ok(css.length > 20000, 'GLOBAL/PANEL CSS 必须能取到')
  assert.match(css, /--ap-accent:#d99a6c/, '品牌暖橙（logo 提示符 >）')
  assert.match(css, /--ap-ok:#7ee0c6/, '品牌薄荷绿（logo 光标 _）')
  assert.match(css, /--ap-accent-soft:rgba\(217,154,108,\.12\)/)
  assert.match(css, /--ap-accent-line:rgba\(217,154,108,\.45\)/)
  assert.doesNotMatch(css, /#38bdf8|#22d3ee|#7dd3fc|rgba\(56,189,248|rgba\(34,211,238|rgba\(125,211,252/i, '旧的青色系与青色 rgba 必须清干净')
  assert.doesNotMatch(css, /gradient\(/i, '席位面板 CSS 不再使用渐变')
  assert.doesNotMatch(css, /drop-shadow/i, '不再有发光滤镜')
  assert.doesNotMatch(css, /ap-pulse/, '不再有脉冲/呼吸动画')
  assert.match(rule(css, '.ap-side-ring'), /background:var\(--ap-ok,var\(--dsw-alias-state-success-primary,#7ee0c6\)\)/, '侧栏忙碌点是静态薄荷绿点（回退到宿主成功色）')
  assert.doesNotMatch(rule(css, '.ap-side-ring'), /box-shadow|animation|#22d3ee/)
  assert.match(rule(css, '.ap-hud-chip'), /border:1px solid var\(--dsw-border/, 'HUD 胶囊中性细边')
  assert.doesNotMatch(rule(css, '.ap-hud-chip'), /rgba\(56,189,248|0 0 0 1px/)
  assert.match(rule(css, '.ap-effort-fill'), /background:var\(--ap-accent\)/, '思维滑杆填充是纯色暖橙')
  assert.equal(rule(css, '.ap-effort-slider.is-dragging .ap-effort-range::-webkit-slider-thumb'), '')
  assert.equal(rule(css, '.ap-mtick.is-on'), 'width:13px;background:var(--ap-accent)')
  assert.match(rule(css, '.ap-chip.is-primary'), /background:var\(--ap-accent\)/, '新对话是实底暖橙主按钮')
})

test('中文优先的字体、字号/字重刻度与面板语言声明', () => {
  assert.match(css, /--ap-font:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans SC"/)
  assert.match(css, /\.ap-panel\{[^}]*font-family:var\(--ap-font\);font-size:13\.5px/)
  assert.match(client, /h\('div', \{ className: 'ap-panel', lang: 'zh-Hans', 'data-cli': cli/)
  const sizes = new Set([...css.matchAll(/font-size:\s*([\d.]+px)/g)].map((m) => m[1]))
  assert.deepEqual([...sizes].sort(), ['11px', '12px', '13.5px', '15px', '20px'], '字号只留五档')
  const weights = new Set([...css.matchAll(/font-weight:\s*(\d+)/g)].map((m) => m[1]))
  assert.deepEqual([...weights].sort(), ['400', '500', '700'], '字重只留三档')
  const spacings = new Set([...css.matchAll(/letter-spacing:\s*([^;}\n]+)/g)].map((m) => m[1]))
  assert.deepEqual([...spacings], ['normal'], '中文标签不再加宽字距')
  assert.match(rule(css, '.ap-title'), /font-weight:700;font-size:15px;letter-spacing:normal/)
  assert.match(rule(css, '.ap-brand'), /font-size:12px;font-weight:500;letter-spacing:normal/, '派塔台小标不再是宽字距胶囊')
  assert.match(css, /\.ap-status\{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;padding:5px 16px 8px;font-family:var\(--ap-font\);font-size:11px;font-variant-numeric:tabular-nums;color:var\(--dsw-text-muted,#64748b\)\}/, '底部状态行用界面字体 + 等宽数字')
})

test('顶栏主次分组：新对话为主按钮，次要功能收进更多菜单', () => {
  const actionsAt = client.indexOf("h('div', { className: 'ap-actions' },")
  const menuAt = client.indexOf("showMore ? h('div', { className: 'ap-menu', role: 'menu' },", actionsAt)
  assert.ok(actionsAt > 0 && menuAt > actionsAt)
  const visible = client.slice(actionsAt, menuAt)
  const visibleChips = visible.match(/className: [`']ap-chip/g) || []
  assert.equal(visibleChips.length, 6, '可见控件：总览、历史、产物、终端、更多、新对话')
  assert.match(visible, /className: 'ap-chip is-primary'[\s\S]*?'新对话'/, '新对话是唯一主按钮')
  assert.match(visible, /ap-chip ap-chip-more/)
  for (const piece of ["}, '总览'),", "}, showHistory ? '收起' : `历史 ${threads.length}`),", "}, showArts ? '收起' : '产物'),", "}, showTerm ? '返回对话' : '终端'),"]) {
    assert.ok(visible.includes(piece), `可见按钮保留：${piece}`)
  }
  const menuEnd = client.indexOf("'高级设置')) : null)),", menuAt)
  assert.ok(menuEnd > menuAt)
  const menu = client.slice(menuAt, menuEnd + 30)
  for (const item of ['飞书', '导出为 Markdown', '体检', '高级设置', '收起设置', "role: 'menuitem'"]) {
    assert.ok(menu.includes(item), `更多菜单应包含：${item}`)
  }
  assert.match(client, /const \[showMore, setShowMore\] = React\.useState\(false\)/)
  assert.match(client, /target\.closest\('\.ap-menu, \.ap-chip-more'\)/)
  assert.match(client, /event\.key === 'Escape'/)
  assert.match(rule(css, '.ap-chip'), /height:26px;padding:0 10px;box-sizing:border-box;border-radius:8px/, '顶栏控件等高等圆角')
  assert.match(css, /\.ap-menu\{position:absolute;right:0;top:calc\(100% \+ 6px\)/)
  assert.match(css, /\.ap-menu-item\{display:flex;align-items:center;gap:8px;width:100%;height:30px;padding:0 8px;box-sizing:border-box/)
})

test('符号字形换成内联线条图标，品牌 logo/徽标顺序不变', () => {
  assert.match(client, /function QuietIcon\(\{ name, size = 16, open = false, className \}\)/)
  assert.match(client, /const toolGlyph = \(name\) => \{[\s\S]*?return h\(QuietIcon, \{ name: pick, size: 14 \}\)/)
  assert.ok(!client.includes('TODO_MARK'), 'TODO_MARK 字符表已删除')
  const afterIcons = client.slice(client.indexOf('const QUIET_ICON_SHAPES'))
  assert.doesNotMatch(afterIcons, /[▤✎⌕☑⇗⧉○▾✕]/, '代码里不再出现旧的工具/折叠/审批符号（导出文本里的 ▸、飞书提示里的 ✓ 属文案，保留）')
  assert.ok((afterIcons.match(/h\(QuietIcon, \{/g) || []).length >= 10, '各处控件改用 QuietIcon')
  assert.match(client, /'ap-send-square' \}\) : h\(QuietIcon, \{ name: 'arrowUp', size: 16 \}\)/, '发送钮是线条箭头，停止仍是方块')
  assert.match(client, /h\('span', \{ className: 'ap-brandmark', title: '派塔台 · 一个界面接入 8 个 CLI agent' \},\s*h\(PiTowerMark\),\s*h\('span', \{ className: 'ap-brand' \}, '派塔台'\)\),\s*h\('span', \{ className: 'ap-ver'/, 'logo → 派塔台 → v93 保持相邻')
})

test('金额与 token 数字统一格式；每轮成本不再重复贴一行', () => {
  const start = client.indexOf('const formatUsd = (value) => {')
  const tokensAt = client.indexOf('const formatTokens = (count) => {')
  const end = client.indexOf('\n    };', tokensAt)
  assert.ok(start > 0 && tokensAt > start && end > tokensAt)
  const helpers = new Function(`${client.slice(start, end + 7)}; return { formatUsd, formatTokens }`)()
  assert.equal(helpers.formatUsd(2589.4127), '$2,589.41')
  assert.equal(helpers.formatUsd(1234567.891), '$1,234,567.89')
  assert.equal(helpers.formatUsd(0), '$0.00')
  assert.equal(helpers.formatUsd(0.004), '< $0.01')
  assert.equal(helpers.formatTokens(1796000), '1.80M')
  assert.equal(helpers.formatTokens(1000000), '1.00M')
  assert.equal(helpers.formatTokens(17960), '18.0k')
  assert.equal(helpers.formatTokens(179600), '180k')
  assert.equal(helpers.formatTokens(1234), '1.2k')
  assert.equal(helpers.formatTokens(500), '500')
  assert.ok(!client.includes('ap-foot'), '每轮回答末尾的成本行与其样式已删除')
  assert.ok(!client.includes('toFixed(4)'), '不再有四位小数成本')
  assert.match(client, /if \(lastRun\.cost\) statusBits\.push\(formatUsd\(lastRun\.cost\)\)/)
  assert.match(client, /statusBits\.push\(`\$\{formatTokens\(total\)\} tok · 缓存 \$\{cachePct\}%`\)/)
  assert.match(client, /statusBits\.push\(`待审批 \$\{pendingApproval\} 项`\)/)
  assert.match(client, /h\('span', \{ className: 'ap-rail-val' \}, formatUsd\(totalCost\(messages\)\)\)/)
  assert.match(client, /本会话累计成本 \$\{formatUsd\(sum\)\}（\$\{messages\.length\} 条消息）/)
})

test('小毛病清理：圆角统一、hover 兜底提亮、权限文案去括号、占位符改中文', () => {
  assert.match(css, /\.ap-panel\{--ap-radius:8px;--ap-content:var\(--dsh-chat-content-width,912px\)\}/)
  assert.match(rule(css, '.ap-send'), /border-radius:var\(--ap-radius,8px\)/)
  assert.ok(!css.includes('.ap-send{border-radius:50%') && !/\.ap-textarea,\.ap-send\{/.test(css), '50% 圆角死声明已删')
  assert.match(rule(css, '.ap-link:hover'), /color:var\(--dsw-text-primary,#e2e8f0\)/, 'hover 兜底色不再变暗')
  assert.match(css, /\.ap-bubble\.is-user\{max-width:100%;border-radius:12px;padding:8px 12px\}/)
  assert.ok((client.match(/'全部放行'/g) || []).length >= 5, '权限下拉只留「全部放行」')
  assert.ok(!client.includes('全部放行（慎用）') && !client.includes('全部放行（可改可跑）'), '警告词不再塞进选中值')
  assert.match(client, /正在运行…（Enter 把消息插进这一轮，点右下角停止）/)
  assert.match(client, /modelNote \|\| \(sessionId \? '可继续追问' : '新会话'\)\)/, '输入框右侧不再重复「运行中…」')
})

test('package 脚本包含本次视觉回归', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.match(pkg.scripts.test, /tests\/unslop-polish\.test\.mjs/)
  assert.equal(pkg.version, '1.90.2')
})
