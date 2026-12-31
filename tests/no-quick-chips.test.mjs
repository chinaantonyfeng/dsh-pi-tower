import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const detail = fs.readFileSync(path.join(root, 'docs', 'DETAIL.md'), 'utf8')

test('输入框上方不再渲染四个起手式 chip', () => {
  // 用户 2026-12-29 明确不要「解释这段代码 / 帮我修报错 / 写个脚本 / 总结这个文件」这四个按钮。
  assert.doesNotMatch(client, /className: 'ap-quick'/, '起手式容器不应再渲染')
  assert.doesNotMatch(client, /className: 'ap-quick-chip'/, '起手式按钮不应再渲染')
  assert.doesNotMatch(client, /\bconst QUICK = \[/, 'QUICK 常量应已删除')
  assert.doesNotMatch(client, /\bQUICK\.map\(/, '不应再引用 QUICK')
  for (const label of ['解释这段代码', '帮我修报错', '写个脚本', '总结这个文件']) {
    assert.ok(!client.includes(`label: '${label}'`), `不应残留按钮文案：${label}`)
  }
  assert.ok(!client.includes('.ap-quick{') && !client.includes('.ap-quick-chip{'), '起手式样式应已删除')
  assert.ok(!client.includes('起手式'), '相关注释应已清理')
})

test('输入区其余结构保持不变：附件、输入框、文件选择、工具条都还在', () => {
  const attachments = client.indexOf("className: 'ap-attachments'")
  const draft = client.indexOf('h(DraftBox, {')
  const fileInput = client.indexOf("type: 'file',")
  const toolbar = client.indexOf("className: 'ap-toolbar'")
  assert.ok(attachments > 0 && draft > attachments, '附件列表之后应直接是输入框')
  assert.ok(fileInput > draft, '文件选择 input 仍在')
  assert.ok(toolbar > fileInput, '工具条仍在输入框下方')
  // 输入框与工具条之间不应再夹着任何起手式区域
  const between = client.slice(draft, fileInput)
  assert.ok(!/ap-quick/.test(between), '输入框与文件选择之间不应再有起手式')
})

test('文档同步删除起手式说明，测试脚本包含本回归', () => {
  assert.doesNotMatch(detail, /起手式|解释这段代码 \/ 帮我修报错/)
  assert.match(detail, /^3\. \*\*「＋」是一个菜单/m)
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.version, '1.90.2')
  assert.match(pkg.scripts.test, /tests\/no-quick-chips\.test\.mjs/)
})
