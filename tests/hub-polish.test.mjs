import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const BT = String.fromCharCode(96)

const cssStart = client.indexOf('const HUB_CSS = ' + BT)
const cssEnd = cssStart >= 0 ? client.indexOf(BT + ';', cssStart) : -1
const hubCss = cssStart >= 0 && cssEnd > cssStart ? client.slice(cssStart, cssEnd) : ''
const editorStart = client.indexOf('function HubSeatEditor')
const panelStart = client.indexOf('function HubPanel')
const hubBlock = editorStart >= 0 ? client.slice(editorStart) : ''

const rule = (source, selector) => {
  const start = source.indexOf(`${selector}{`)
  if (start < 0) return ''
  const open = start + selector.length
  const close = source.indexOf('}', open)
  return close < 0 ? '' : source.slice(open + 1, close)
}
const values = (source, prop) => [...source.matchAll(new RegExp(prop + ':\\s*([^;}\\n]+)', 'g'))].map((m) => m[1].trim())

test('模型枢纽 CSS 存在且只认品牌 token 与安静色板，旧的蓝紫青装饰全部清除', () => {
  assert.ok(hubCss.length > 15000, 'HUB_CSS 必须能取到')
  assert.match(hubCss, /\.ap-hub\{[^}]*font-family:var\(--ap-font\)/, '枢纽页用与席位页一致的中文字体栈')
  assert.match(hubCss, /\.ap-hub\{[^}]*background:transparent/, '页面底色不再自带蓝紫径向光')
  assert.match(client, /\.ap-art-lb,\.ap-hub\{--ap-accent:#d99a6c;/, '品牌暖橙/薄荷绿/字体 token 必须也落在 .ap-hub 上')
  assert.match(hubCss, /--hb-line:var\(--dsw-alias-border-l3,rgba\(var\(--hb-slate-rgb,148,163,184\),\.2\)\)/)
  assert.match(hubCss, /\.ap-hub \.btn\.pri\{[^}]*background:var\(--ap-accent\)/)
  assert.ok(hubCss.includes('var(--ap-ok)'), '正常态应引用品牌薄荷绿 token')
  assert.doesNotMatch(hubCss, /--hb-(blue|cyan|green|amber|rose|violet)\s*:/, '旧的调色盘硬编码变量已删除')
  const hubCssDecorative = hubCss.replace(/var\(--ap-[a-z-]+,[^)]*\)/g, '')
  assert.doesNotMatch(
    hubCssDecorative,
    /#38bdf8|#22d3ee|#67e8f9|#7dd3fc|#60a5fa|#93c5fd|#3b82f6|#2563eb|#4f46e5|#6366f1|#a78bfa|#c4b5fd|rgba\((?:56,189,248|34,211,238|103,232,249|125,211,252|96,165,250|59,130,246|37,99,235|79,70,229|139,92,246|167,139,250|8,145,178|6,182,212|16,185,129)/,
    '青色/蓝色/紫色的装饰性字面量必须清干净（数据色走 --hb-rgb 变量，语义色走 --ap-* 主题变量及其兜底）',
  )
})

test('枢纽页去掉渐变、发光、发光字、背板模糊与宽字距，阴影只留焦点环', () => {
  assert.doesNotMatch(hubCss, /gradient\(/i, '不再使用线性或径向渐变')
  assert.doesNotMatch(hubCss, /drop-shadow/i)
  assert.doesNotMatch(hubCss, /backdrop-filter/i)
  assert.doesNotMatch(hubCss, /text-transform/i)
  assert.doesNotMatch(hubCss, /letter-spacing/i)
  assert.doesNotMatch(hubCss, /filter:/i)
  assert.doesNotMatch(hubCss, /\.hb-hero:(before|after)|\.hb-metric:after|\.hb-usage-card:before/, 'Hero 网格底纹/光晕、指标卡与用量卡的光斑伪元素已删除')
  const shadows = [...hubCss.matchAll(/box-shadow:([^;}]+)/g)].map((m) => m[1].trim())
  assert.ok(shadows.length >= 2, '至少按钮/标签/输入框有焦点环')
  for (const shadow of shadows) assert.match(shadow, /^0 0 0 [23]px var\(--ap-accent-ring\)$/, `只允许品牌暖橙焦点环，发现：${shadow}`)
})

test('字号、字重、圆角收敛到与席位页一致的标准档位', () => {
  const sizes = [...new Set(values(hubCss, 'font-size'))].sort()
  assert.deepEqual(sizes, ['11px', '12px', '13.5px', '15px', '20px'])
  const weights = [...new Set(values(hubCss, 'font-weight'))].sort()
  for (const w of weights) assert.ok(['400', '500', '700'].includes(w), `字重 ${w} 不在 400/500/700 三档内`)
  assert.ok(weights.includes('500') && weights.includes('700'))
  const radii = [...new Set(values(hubCss, 'border-radius'))].sort()
  for (const r of radii) assert.ok(['8px', '12px', '50%', '2px'].includes(r), `圆角 ${r} 不在 8/12/50%/2px 内`)
  assert.ok(radii.includes('8px') && radii.includes('12px'))
})

test('暖橙只做主动作与选中/焦点，薄荷绿只做在线、就绪与正常态', () => {
  const pri = rule(hubCss, '.ap-hub .btn.pri')
  assert.match(pri, /background:var\(--ap-accent\)/)
  assert.match(pri, /color:var\(--ap-on-accent,#1b130c\)/)
  assert.match(pri, /font-weight:700/)
  const tabOn = rule(hubCss, '.hb-tab.is-on')
  assert.match(tabOn, /background:var\(--ap-accent-soft\)/)
  assert.match(tabOn, /color:var\(--ap-accent\)/)
  assert.match(tabOn, /font-weight:700/)
  assert.match(rule(hubCss, '.hb-live.is-ok i'), /background:var\(--ap-ok\)/)
  assert.match(rule(hubCss, '.hb-pill.ok'), /color:var\(--ap-ok\)/)
  assert.match(rule(hubCss, '.hb-map-dot'), /background:var\(--ap-ok\)/)
  assert.match(rule(hubCss, '.ap-hub input:focus,.ap-hub select:focus,.ap-hub textarea:focus'), /box-shadow:0 0 0 3px var\(--ap-accent-ring\)/)
  assert.match(rule(hubCss, '.hb-map-core'), /border:1px solid var\(--ap-accent-line\);background:var\(--ap-accent-soft\)/)
  assert.match(rule(hubCss, '.hb-chk.is-on'), /background:var\(--ap-accent-soft\)/)
  assert.match(rule(hubCss, '.hb-pill.violet'), /color:var\(--hb-mut\)/, '协议标签不再用紫色，只做中性标注')
})

test('紧凑状态头替代营销 Hero：保留网关/管理状态、三个动作与七席拓扑图', () => {
  assert.ok(panelStart > editorStart && editorStart > 0, 'HubPanel 与 HubSeatEditor 应能定位')
  assert.match(hubBlock, /h\('h1', \{ className: 'hb-brandmark' \}, h\(HubIco, \{ name: 'hub', size: 18 \}\), '模型枢纽'\)/)
  assert.match(rule(hubCss, '.hb-brandmark'), /font-size:20px;font-weight:700/, '标题用 20px/700，不再是 35px 渐变大字')
  assert.doesNotMatch(hubBlock, /不折腾第三方 API/, '营销标语已移除')
  assert.doesNotMatch(hubBlock, /hb-grad/, '渐变字类不再被引用')
  assert.doesNotMatch(hubCss, /\.hb-grad\{/, '渐变字样式已删除')
  for (const s of ['网关在线', '网关不可达', '管理接口已连接', '管理接口未连接']) assert.ok(hubBlock.includes(s), `状态必须保留：${s}`)
  for (const s of ['应用并同步七席', '刷新状态', '管理渠道']) assert.ok(hubBlock.includes(s), `动作必须保留：${s}`)
  assert.ok(hubBlock.includes("className: 'hb-map'") && hubBlock.includes("className: 'hb-map-core'") && hubBlock.includes('HUB_SEAT_ORDER.map'), '七席拓扑图保留')
  assert.doesNotMatch(hubCss, /\.hb-metric:after/, '指标卡光斑装饰已删除')
  assert.match(hubBlock, /常用说明|七个席位共用一套模型入口/, '说明文案收敛为一句')
})

test('数据可视化语义色保留：席位色只用于图表、进度条与用量卡；金额类展示只用中性色', () => {
  const metaStart = client.indexOf('const HUB_SEAT_META')
  const metaSlice = client.slice(metaStart, client.indexOf('};', metaStart))
  assert.equal((metaSlice.match(/rgb: '/g) || []).length, 8, '八个席位的语义色（七席枢纽 + MiniMax 直连）仍保留')
  assert.match(metaSlice, /kimi: \{ name: 'Kimi Code', role: '长上下文编程与多步工具调用', rgb: '163,230,53' \}/, 'Kimi Code 有独立席位语义色')
  assert.equal((client.match(/const HUB_SEAT_ORDER = \[[^\]]*\]/) || [''])[0].match(/'/g).length / 2, 7, '枢纽席位清单为七个（含 kimi）')
  assert.ok(hubBlock.includes('style: { width: `${pct}%`, background: `rgb(${meta.rgb})`, color: `rgb(${meta.rgb})` }'), '用量占比条仍按席位色绘制')
  assert.ok(hubBlock.includes("style: { '--hb-rgb': meta.rgb }"), '用量卡与拓扑节点仍带席位色变量')
  assert.match(rule(hubCss, '.hb-usage-bar>span'), /background:rgb\(var\(--hb-rgb,148,163,184\)\)/)
  assert.equal(rule(hubCss, '.hb-usage-bar>span').includes('box-shadow'), false, '进度条去发光')
  assert.equal(rule(hubCss, '.hb-usage-seg').includes('box-shadow'), false, '占比段去发光')
  assert.match(rule(hubCss, '.hb-usage-tokens'), /color:rgb\(var\(--hb-rgb,148,163,184\)\)/)
  assert.match(rule(hubCss, '.hb-usage-card'), /border:1px solid rgba\(var\(--hb-rgb,148,163,184\),\.24\)/)
  assert.doesNotMatch(rule(hubCss, '.hb-metric-ico'), /--hb-rgb|rgb\(/, '四张统计卡的图标不再各带蓝紫绿橙额色')
})

test('HubPanel 逻辑、五个分区与接口调用原样保留；token 数改用统一 formatTokens', () => {
  for (const call of ["hubCall('apply'", "hubCall('assign'", "act('channel'", "act('model'", "act('channel-delete'", "act('model-delete'", 'setChDraft(', 'setMdDraft(', 'setApplyReport(']) {
    assert.ok(hubBlock.includes(call), `逻辑调用必须保留：${call}`)
  }
  for (const tab of ['总览与用量', '渠道 / 供应商', '模型池', '席位分配', '同步与记录']) assert.ok(hubBlock.includes(tab), `分区必须保留：${tab}`)
  for (const expr of ['formatTokens(totals.totalTokens)', 'formatTokens(data.totalTokens)', 'formatTokens(s.totalTokens)', 'formatTokens(s.promptTokens)', 'formatTokens(s.completionTokens)', 'formatTokens(m.context_len)', 'formatTokens(r.prompt_tk ?? 0)', 'formatTokens(r.completion_tk ?? 0)']) {
    assert.ok(hubBlock.includes(expr), `token 展示应走 formatTokens：${expr}`)
  }
  assert.ok((hubBlock.match(/formatTokens\(/g) || []).length >= 8)
  for (const expr of ['hubCompact(totals.requests)', 'hubCompact(data.requests)', 'hubCompact(requests)', 'hubCompact(s.errors)']) {
    assert.ok(hubBlock.includes(expr), `请求次数等计数仍走 hubCompact：${expr}`)
  }
  assert.doesNotMatch(hubBlock, /hubCompact\((?:totals\.totalTokens|data\.totalTokens|s\.totalTokens|s\.promptTokens|s\.completionTokens|m\.context_len|r\.prompt_tk|r\.completion_tk)/, 'token 字段不再混用旧格式化')
  const renderSlice = hubBlock.slice(hubBlock.indexOf('function HubPanel'))
  assert.doesNotMatch(renderSlice, /linear-gradient|radial-gradient/, '渲染里不再有内联渐变')
  assert.doesNotMatch(renderSlice, /fontSize: 10\.5|fontSize: 10,/, '渲染里不再有 10.5px/10px 的小字')
  const hexes = [...new Set(renderSlice.match(/#[0-9a-fA-F]{6}\b/g) || [])]
  assert.deepEqual(hexes, ['#fda4af'], '内联色只剩错误信息的警示红；其余走 token')
  assert.ok(editorStart > 0 && client.slice(editorStart, panelStart).includes("msg.ok ? 'var(--ap-ok)' : 'var(--ap-bad-soft,#fda4af)'"), '保存结果提示的成功色走薄荷绿 token')
})

test('package 脚本包含模型枢纽回归，版本为 1.90.2（徽标 v93）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.match(pkg.scripts.test, /tests\/hub-polish\.test\.mjs/)
  assert.equal(pkg.version, '1.90.2')
  assert.ok(client.includes("'v93'"), '徽标为 v93')
})
