import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')

const client = read('client.js')
const pkg = JSON.parse(read('package.json'))
const logo80 = fs.readFileSync(path.join(root, 'brand', 'pi-tower-logo-80.png'))

test('the shared eight-seat header puts the Pi TOWER mark before the brand and version', () => {
  assert.equal(client.split("h('div', { className: 'ap-head' }").length - 1, 1,
    'the header should stay a single shared renderer for every seat')
  const head = client.slice(client.indexOf("h('div', { className: 'ap-head' }"))
  assert.match(head,
    /h\('span', \{ className: 'ap-brandmark', title: '派塔台 · 一个界面接入 8 个 CLI agent' \},\s+h\(PiTowerMark\),\s+h\('span', \{ className: 'ap-brand' \}, '派塔台'\)\),\s+h\('span', \{ className: 'ap-ver', title: '面板版本（用于确认新代码已加载）' \}, 'v93'\)/,
    'logo → 派塔台 → v93 must stay together in the seat header')
  assert.equal(client.split("className: 'ap-brandmark-logo'").length - 1, 1,
    'one logo mark should be rendered in the shared header')
  assert.equal(client.split("h(PiTowerMark)").length - 1, 1,
    'the shared header should call PiTowerMark exactly once')
  assert.match(client, /\.ap-brandmark\{display:inline-flex;align-items:center;gap:5px;flex:0 0 auto\}/)
  assert.match(client, /\.ap-brandmark-logo\{display:block;width:20px;height:20px;flex:0 0 auto\}/)
})

test('the fixed brand mark is the canonical 80px RGBA asset, embedded once and decorative', () => {
  const match = client.match(/const PI_TOWER_LOGO_SRC = 'data:image\/png;base64,([A-Za-z0-9+/=]+)'/)
  assert.ok(match, 'embedded PNG data URI for the fixed brand mark is missing')
  const embedded = Buffer.from(match[1], 'base64')
  assert.deepEqual(embedded, logo80, 'the header must embed the exact canonical 80px brand asset')
  assert.equal(embedded.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(embedded.readUInt32BE(16), 80)
  assert.equal(embedded.readUInt32BE(20), 80)
  assert.equal(embedded[25], 6, 'the fixed mark must keep its RGBA alpha channel')

  const start = client.indexOf('function PiTowerMark')
  const end = client.indexOf('function DrawnMark')
  assert.ok(start > 0 && end > start, 'PiTowerMark component is missing')
  const mark = client.slice(start, end)
  assert.match(mark, /return h\('img', \{/)
  assert.match(mark, /src: PI_TOWER_LOGO_SRC/)
  assert.match(mark, /width: size, height: size/)
  assert.match(mark, /alt: '', 'aria-hidden': true, draggable: false/)
  assert.doesNotMatch(client, /PI_TOWER_LOGO_GRADIENT/)
})

test('the plugin icon export and packaged brand assets point to the same fixed mark', () => {
  assert.equal(pkg.exports?.['./icon'], './brand/pi-tower-logo-180.png')
  assert.ok(pkg.files.includes('brand'), 'the canonical brand assets must ship with the plugin')
  assert.ok(pkg.files.includes('client.js'))
  const icon = path.join(root, pkg.exports['./icon'])
  assert.ok(fs.existsSync(icon), 'declared plugin icon is missing')
  const bytes = fs.readFileSync(icon)
  assert.ok(bytes.length <= 256 * 1024, 'DSH plugin icon must stay within the 256 KiB limit')
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(bytes.readUInt32BE(16), 180)
  assert.equal(bytes.readUInt32BE(20), 180)
  assert.equal(bytes[25], 6, 'plugin icon keeps the transparent RGBA corners')
})
