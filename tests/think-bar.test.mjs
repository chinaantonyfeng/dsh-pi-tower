import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

const rule = (selector) => {
  const start = client.indexOf(`${selector}{`)
  if (start < 0) return ''
  const open = start + selector.length
  const close = client.indexOf('}', open)
  return close < 0 ? '' : client.slice(open + 1, close)
}

const helperSource = client.match(/const THINKING_LABELS = \{[\s\S]*?const thinkingHint = [^\n]+\n/)
const helpers = helperSource
  ? new Function(`${helperSource[0]}; return { THINKING_LABELS, THINKING_HINTS, thinkingLabel, thinkingHint }`)()
  : null

const globalCssStart = client.indexOf('const GLOBAL_CSS = `')
const globalCssEnd = client.indexOf('`;', globalCssStart)
const globalCss = globalCssStart >= 0 && globalCssEnd > globalCssStart ? client.slice(globalCssStart, globalCssEnd) : ''

test('思维模式是模型下拉后面的触发按钮，旧的第二行横滑轨道与旧下拉都已移除', () => {
  assert.doesNotMatch(client, /h\('select', \{\s*className: 'ap-think'/, '旧的思维下拉必须移除')
  assert.doesNotMatch(client, /h\(ThinkBar, \{/, '旧的横滑轨道组件必须移除')
  assert.doesNotMatch(client, /\.ap-thinkbar\{/, '旧轨道样式必须移除')
  assert.match(client, /h\('select', \{\s*className: 'ap-model',/, '模型选择仍是原生下拉菜单')
  assert.match(client, /className: 'ap-perm'/, '权限仍是下拉菜单')
  assert.match(client, /h\(ThinkPicker, \{\s*thinking,\s*options: thinkingOptions,\s*onChange: changeThinking,\s*\}\)/, '思维模式必须回写原来的 thinking 字段（经 changeThinking 统一处理，Kimi 还要落盘）')
  assert.match(client, /const changeThinking = \(value\) => \{\s*const previous = thinking;\s*store\.set\(\{ thinking: value \}\);\s*if \(cli !== 'kimi'\) return;/, 'changeThinking 仍写原来的 thinking 字段，只有 Kimi 额外落盘')
  // 顺序：模型下拉 → 思维按钮 → 权限下拉
  const modelAt = client.indexOf("h('option', { value: '__custom' }, '自定义…')")
  const thinkAt = client.indexOf('h(ThinkPicker, {')
  const permAt = client.indexOf("className: 'ap-perm'")
  assert.ok(modelAt > 0 && thinkAt > modelAt && permAt > thinkAt, '思维模式按钮必须紧跟在模型下拉后面、排在权限下拉之前')
  const between = client.slice(modelAt, permAt)
  assert.equal((between.match(/h\(ThinkPicker, \{/g) || []).length, 1, '工具条里只出现一次思维模式按钮')
  assert.match(client, /const list = \['', \.\.\.\(options \|\| \[\]\)\]/, '默认档位「跟随 CLI」对应空字符串')
  assert.match(client, /if \(thinking && !list\.includes\(thinking\)\) list\.push\(thinking\)/, '旧配置里的档位不能消失')
})

test('触发按钮像工具条控件一样紧凑，高亮走品牌暖橙变量，没有青色发光', () => {
  const trigger = rule('.ap-effort-trigger')
  assert.match(trigger, /display:inline-flex/)
  assert.match(trigger, /height:26px/)
  assert.match(trigger, /border-radius:8px/)
  assert.match(trigger, /white-space:nowrap/)
  assert.match(rule('.ap-effort-trigger:hover'), /border-color:var\(--ap-accent-line\);background:var\(--ap-accent-soft\)/)
  assert.match(rule('.ap-effort-trigger:focus-visible'), /box-shadow:0 0 0 2px var\(--ap-accent-ring\)/)
  assert.match(rule('.ap-effort-trigger.is-open'), /border-color:var\(--ap-accent-line\);background:var\(--ap-accent-soft\)/)
  assert.match(rule('.ap-effort-trigger.is-open .ap-effort-trigger-caret'), /transform:rotate\(180deg\)/)
  assert.match(rule('.ap-effort-trigger.is-set .ap-effort-gauge,.ap-effort-trigger.is-open .ap-effort-gauge'), /color:var\(--ap-accent\)/)
  assert.match(client, /className: `ap-effort-trigger\$\{open \? ' is-open' : ''\}\$\{thinking \? ' is-set' : ''\}`/)
})

test('强度面板挂在 body 上，带纯色暖橙填充、刻度点与白色圆形滑块（不发光）', () => {
  const pop = rule('.ap-effort-pop')
  assert.match(pop, /position:fixed/)
  assert.match(pop, /width:300px/)
  assert.match(pop, /max-width:calc\(100vw - 16px\)/)
  assert.match(pop, /z-index:2147483500/)
  assert.ok(globalCss.includes('.ap-effort-pop{'), '浮层样式必须写在会注入 head 的 GLOBAL_CSS 里')
  assert.ok(globalCss.includes('.ap-effort-trigger{'), '触发按钮样式也在 GLOBAL_CSS 里')
  assert.match(globalCss, /--ap-accent:#d99a6c/, '品牌暖橙 token 在 GLOBAL_CSS 里定义')
  assert.match(globalCss, /--ap-ok:#7ee0c6/, '品牌薄荷绿 token 在 GLOBAL_CSS 里定义')
  const track = rule('.ap-effort-track')
  assert.match(track, /border-radius:999px/)
  assert.match(track, /overflow:hidden/)
  const fill = rule('.ap-effort-fill')
  assert.match(fill, /background:var\(--ap-accent\)/)
  assert.doesNotMatch(fill, /gradient/, '滑杆填充是纯色，不再是渐变')
  assert.match(fill, /clip-path:inset\(0 calc\(\(1 - var\(--ap-effort-fill,0\)\) \* 100%\) 0 0\)/)
  assert.match(rule('.ap-effort-dots'), /justify-content:space-between/)
  assert.match(rule('.ap-effort-dot'), /width:3px;height:3px;border-radius:50%/)
  assert.match(rule('.ap-effort-dot.is-on'), /background:#ffffff/)
  const range = rule('.ap-effort-range')
  assert.match(range, /-webkit-appearance:none/)
  assert.match(range, /width:100%/)
  assert.match(range, /height:28px/)
  assert.match(range, /cursor:pointer/)
  assert.match(rule('.ap-effort-range::-webkit-slider-runnable-track'), /background:transparent/)
  assert.match(rule('.ap-effort-range::-webkit-slider-thumb'), /width:22px;height:22px/)
  assert.match(rule('.ap-effort-range::-webkit-slider-thumb'), /border-radius:50%/)
  assert.match(rule('.ap-effort-range::-webkit-slider-thumb'), /background:#ffffff/)
  assert.match(rule('.ap-effort-range:focus-visible::-webkit-slider-thumb'), /box-shadow:0 0 0 3px var\(--ap-accent-ring\),0 1px 4px rgba\(0,0,0,\.45\)/)
  assert.equal(rule('.ap-effort-slider.is-dragging .ap-effort-range::-webkit-slider-thumb'), '', '拖动时不再有发光圈')
  assert.equal(rule('.ap-effort-slider.is-dragging .ap-effort-range::-moz-range-thumb'), '', 'Firefox 拖动时也不发光')
  assert.match(rule('.ap-effort-range::-moz-range-thumb'), /border-radius:50%/)
})

test('档位显示为中文，覆盖七个席位所有原生取值', () => {
  assert.ok(helpers, 'THINKING_LABELS / thinkingLabel 定义缺失')
  const expected = {
    '': '跟随 CLI', none: '关', off: '关', minimal: '极简', low: '低', medium: '中',
    high: '高', xhigh: '超高', max: '最高', ultra: '极限',
  }
  for (const [value, label] of Object.entries(expected)) {
    assert.equal(helpers.thinkingLabel(value), label, `${value || '(默认)'} 的中文文案`)
  }
  assert.equal(helpers.thinkingLabel('legacy-level'), 'legacy-level', '未知档位原样显示')
  assert.equal(helpers.thinkingLabel(undefined), '跟随 CLI')
  assert.match(helpers.thinkingHint(''), /跟随 CLI 自己的配置/)
  assert.equal(helpers.thinkingHint('max'), '最高（max）')
  assert.equal(helpers.thinkingHint('weird'), '思考档位：weird')

  const optionBlock = client.slice(client.indexOf('const thinkingOptions ='), client.indexOf('const saveModelAsDefault'))
  const optionValues = [...optionBlock.matchAll(/\[([^\]]*)\]/g)]
    .flatMap((match) => [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]))
  assert.ok(optionValues.length >= 30, '各席档位清单应保持原样')
  for (const value of optionValues) {
    assert.ok(Object.prototype.hasOwnProperty.call(helpers.THINKING_LABELS, value), `缺少档位 ${value} 的中文名`)
  }
  assert.match(optionBlock, /cli === 'claude'\s*\? \['low', 'medium', 'high', 'xhigh', 'max'\]/)
  assert.match(optionBlock, /cli === 'codex'\s*\? \['minimal', 'low', 'medium', 'high'\]/)
  assert.match(optionBlock, /cli === 'hermes'\s*\? \['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'\]/)
  assert.match(optionBlock, /cli === 'opencode'[\s\S]*?\? \['minimal', 'low', 'medium', 'high', 'max'\]/)
  assert.match(optionBlock, /cli === 'mcode'[\s\S]*?\? \['low', 'medium', 'high', 'xhigh', 'max'\]/)
  assert.match(optionBlock, /: \['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'\]/)
})

test('滑杆交互：拖动只预览、松手才写入；键盘、Esc、点外面关闭与无障碍语义齐全', () => {
  // 浮层经 toBody 挂到 body，固定在触发按钮上方（上方放不下才往下）
  assert.match(client, /toBody\(h\('div', \{\s*className: 'ap-effort-pop',\s*role: 'dialog',\s*'aria-label': '思维强度',\s*style: anchor,/)
  assert.match(client, /const above = rect\.top >= 150/)
  assert.match(client, /bottom: window\.innerHeight - rect\.top \+ 8/)
  assert.match(client, /top: rect\.bottom \+ 8/)
  assert.match(client, /const left = Math\.max\(8, Math\.min\(rect\.left, window\.innerWidth - width - 8\)\)/)
  // 原生 range：离散档位、step=1、值跟随预览
  assert.match(client, /type: 'range',\s*className: 'ap-effort-range',\s*min: 0,\s*max: values\.length - 1,\s*step: 1,\s*value: shown,/)
  assert.match(client, /'aria-valuetext': thinkingLabel\(shownValue\)/)
  assert.match(client, /const fraction = values\.length > 1 \? shown \/ \(values\.length - 1\) : 0/)
  assert.match(client, /style: \{ '--ap-effort-fill': String\(fraction\) \}/)
  // 拖动中只更新 preview；松手/键盘抬手/失焦才 commit，且只有变化才写 store
  assert.match(client, /onChange: \(event\) => setPreview\(Number\(event\.target\.value\)\)/)
  assert.match(client, /onPointerDown: \(\) => setDragging\(true\)/)
  assert.match(client, /onPointerUp: \(event\) => commit\(Number\(event\.currentTarget\.value\)\)/)
  assert.match(client, /onKeyUp: \(event\) => \{ if \(\/\^\(Arrow\|Home\|End\|Page\)\/\.test\(event\.key\)\) commit\(Number\(event\.currentTarget\.value\)\) \}/)
  assert.match(client, /onBlur: \(event\) => commit\(Number\(event\.currentTarget\.value\)\)/)
  assert.match(client, /if \(next !== undefined && next !== thinking\) onChange\(next\)/, '只有档位真的变了才回写')
  assert.match(client, /const previewing = preview !== null && preview !== committed/)
  assert.match(client, /className: `ap-effort-value\$\{previewing \? ' is-preview' : ''\}`/)
  // Esc 关闭并把焦点还给触发按钮；点面板与触发按钮以外的地方关闭
  assert.match(client, /if \(event\.key !== 'Escape'\) return/)
  assert.match(client, /close\(true\)/)
  assert.match(client, /if \(target\?\.closest\?\.\('\.ap-effort-pop'\)\) return/)
  assert.match(client, /if \(triggerRef\.current && triggerRef\.current\.contains\?\.\(target\)\) return/)
  assert.match(client, /window\.addEventListener\('keydown', onKey, true\)/)
  assert.match(client, /window\.addEventListener\('mousedown', onPointer, true\)/)
  // 打开后焦点进滑杆；档位被外部改动时清掉预览
  assert.match(client, /rangeRef\.current && rangeRef\.current\.focus\(\{ preventScroll: true \}\)/)
  assert.match(client, /React\.useEffect\(\(\) => \{ setPreview\(null\); setDragging\(false\) \}, \[thinking, optionsKey\]\)/)
  // 无障碍：按钮弹出对话框、滑杆带标签
  assert.match(client, /'aria-haspopup': 'dialog'/)
  assert.match(client, /'aria-expanded': open/)
  assert.match(client, /'aria-label': '思维强度'/)
  // 小表盘指针随档位转动
  assert.match(client, /const angle = -90 \+ Math\.max\(0, Math\.min\(1, Number\(fraction\) \|\| 0\)\) \* 180/)
  assert.match(client, /transform: `rotate\(\$\{angle\} 12 16\.5\)`/)
})

test('package metadata 保持版本号并把本回归加入测试脚本', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.version, '1.90.2')
  assert.match(pkg.scripts.test, /tests\/think-bar\.test\.mjs/)
  assert.match(client, /className: 'ap-ver'[^\n]*'v93'/)
})
