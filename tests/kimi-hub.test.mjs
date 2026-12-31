import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { HUB_SEATS, HUB_SEAT_KEYS, readHubState, saveSeatAssignment, summarizeHubUsage } from '../hub-admin.js'
import { hubProviders, refreshRouterCatalog, syncModelHub, writeKimiConfig } from '../model-hub.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const indexSource = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const hubAdminSource = fs.readFileSync(path.join(root, 'hub-admin.js'), 'utf8')
const modelHubSource = fs.readFileSync(path.join(root, 'model-hub.js'), 'utf8')

test('hub-admin：Kimi Code 是第七个枢纽席位，可保存席位分配，用量按 win-kimi 归属', () => {
  assert.equal(HUB_SEATS.length, 7)
  assert.deepEqual(HUB_SEAT_KEYS, ['claude', 'codex', 'hermes', 'pi', 'openclaw', 'opencode', 'kimi'])
  const kimi = HUB_SEATS.find((s) => s.key === 'kimi')
  assert.equal(kimi.label, 'Kimi Code')
  assert.equal(kimi.protocol, 'OpenAI Chat')
  assert.equal(kimi.prefix, 'apihub/')
  assert.equal(HUB_SEATS.some((s) => s.key === 'mcode'), false, 'MiniMax Code 仍是直连，不进七席分配矩阵')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimi-hub-admin-test-'))
  const prevState = process.env.AI_PANEL_HUB_STATE
  process.env.AI_PANEL_HUB_STATE = path.join(dir, 'hub-state.json')
  try {
    const saved = saveSeatAssignment({ seat: 'kimi', allowed: ['deepseek-v4.1-flash-1214', 'kimi-k3.2-flash'], defaultModel: 'deepseek-v4.1-flash-1214', effort: 'high' })
    assert.deepEqual(saved.allowed, ['deepseek-v4.1-flash-1214', 'kimi-k3.2-flash'])
    assert.equal(saved.defaultModel, 'deepseek-v4.1-flash-1214')
    assert.equal(saved.effort, 'high')
    assert.equal(saved.hasToken, false, '分配不等于发令牌：令牌要等「应用并同步」才创建')
    assert.equal(readHubState().seats.kimi.effort, 'high')
    assert.throws(() => saveSeatAssignment({ seat: 'mcode', allowed: ['x'], defaultModel: 'x' }), /七个枢纽席位/)
    assert.throws(() => saveSeatAssignment({ seat: 'kimi', allowed: ['a'], defaultModel: 'b' }), /默认模型必须在允许清单里/)
  } finally {
    if (prevState === undefined) delete process.env.AI_PANEL_HUB_STATE
    else process.env.AI_PANEL_HUB_STATE = prevState
    fs.rmSync(dir, { recursive: true, force: true })
  }

  const summary = summarizeHubUsage(
    [
      { agent_name: 'win-kimi', model_name: 'kimi-k3.2-flash', requests: 3, prompt_tk: 120, completion_tk: 30, errors: 1 },
      { agent_name: 'win-claude', model_name: 'deepseek-v4.1-flash', requests: 2, prompt_tk: 10, completion_tk: 5, errors: 0 },
    ],
    [{ agent_name: 'win-kimi', ts: '2026-12-29 19:30:00', model_name: 'kimi-k3.2-flash', latency_ms: 2000, status: 200 }],
    { seats: { kimi: { agentId: 12 } } },
  )
  assert.equal(summary.totals.requests, 5)
  assert.equal(summary.seats.kimi.requests, 3)
  assert.equal(summary.seats.kimi.totalTokens, 150)
  assert.equal(summary.seats.kimi.errors, 1)
  assert.equal(summary.seats.kimi.agentId, 12)
  assert.equal(summary.seats.kimi.lastModel, 'kimi-k3.2-flash')
  assert.equal(summary.seats.kimi.avgLatencyMs, 2000)
  assert.equal(summary.other.requests, 0, '认得出的 win-kimi 不再落到 other')
})

test('hub-admin：Kimi 的思维档位与对话页一致（low/medium/high/xhigh/max）', () => {
  assert.match(hubAdminSource, /kimi: \['low', 'medium', 'high', 'xhigh', 'max'\],/)
  assert.match(hubAdminSource, /\{ key: 'kimi', label: 'Kimi Code', protocol: 'OpenAI Chat', prefix: 'apihub\/' \}/)
})

test('model-hub：writeKimiConfig 把别名表与默认模型写进 config.toml，保留 [thinking] 与注释，写前备份且幂等', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimi-hub-cfg-test-'))
  const home = path.join(dir, 'kimi-home')
  fs.mkdirSync(home, { recursive: true })
  const file = path.join(home, 'config.toml')
  const original = [
    '# 顶部注释',
    'default_model = "apihub/old-model"',
    '',
    '[providers.apihub]',
    'type = "openai"',
    'base_url = "http://stale.example/v1"',
    'api_key_env = "OLD_ENV"',
    '',
    '[models."apihub/old-model"]',
    'provider = "apihub"',
    'model = "old-model"',
    'max_context_size = 500000',
    '',
    '[thinking]',
    'effort = "high"',
    '',
  ].join('\n')
  fs.writeFileSync(file, original, 'utf8')
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: [{ id: 'deepseek-v4.1-flash-1214' }, { id: 'kimi-k3.2-flash' }, { id: 'MiniMax-M4' }] }) })
  try {
    const config = { router: { baseUrl: 'http://127.0.0.1:3111', tokenEnv: 'LLM_ROUTER_KEY' }, kimiHome: home }
    const catalog = await refreshRouterCatalog(config, 0)
    assert.deepEqual(catalog, ['deepseek-v4.1-flash-1214', 'kimi-k3.2-flash', 'MiniMax-M4'])

    const report = syncModelHub(config, ['kimi'], { defaultModel: 'kimi-k3.2-flash' })
    assert.equal(report.length, 1)
    assert.equal(report[0].cli, 'kimi')
    assert.equal(report[0].ok, true)
    assert.equal(report[0].changed, true)
    assert.equal(report[0].defaultModel, 'apihub/kimi-k3.2-flash')
    assert.equal(report[0].models, 3)

    const out = fs.readFileSync(file, 'utf8')
    const defAt = out.indexOf('default_model = "apihub/kimi-k3.2-flash"')
    assert.ok(defAt >= 0, '默认模型写成 apihub/<裸 id> 别名')
    assert.ok(defAt < out.indexOf('['), '顶层 default_model 必须在第一个表头之前')
    assert.equal((out.match(/^default_model\s*=/gm) || []).length, 1)
    assert.ok(out.startsWith('# 顶部注释'), '顶部注释保留')
    assert.match(out, /\[thinking\]\r?\neffort = "high"/, '[thinking] 段原样保留')
    assert.match(out, /\[providers\.apihub\]\r?\ntype = "openai"\r?\nbase_url = "http:\/\/127\.0\.0\.1:3111\/v1"\r?\napi_key_env = "LLM_ROUTER_KEY"/)
    assert.equal((out.match(/\[models\./g) || []).length, 3, '旧别名表整体换成目录里的新表')
    assert.ok(out.includes('[models."apihub/deepseek-v4.1-flash-1214"]'))
    assert.ok(out.includes('[models."apihub/kimi-k3.2-flash"]'))
    assert.ok(out.includes('[models."apihub/MiniMax-M4"]'))
    assert.match(out, /\[models\."apihub\/MiniMax-M4"\][^[]*max_context_size = 204800/, 'MiniMax 窗口沿用 200K 口径')
    assert.match(out, /\[models\."apihub\/kimi-k3\.2-flash"\][^[]*max_context_size = 500000/)
    assert.equal(out.includes('old-model'), false, '被替换的旧别名不再残留')
    assert.equal(out.includes('OLD_ENV'), false, '受管 provider 段整体重写')

    const backups = fs.readdirSync(home).filter((n) => n.startsWith('config.toml.bak-') && n.includes('pre-modelhub'))
    assert.equal(backups.length, 1, '写前留下固定备份')

    const second = syncModelHub(config, ['kimi'], { defaultModel: 'kimi-k3.2-flash' })
    assert.equal(second[0].ok, true)
    assert.equal(second[0].changed, false, '内容一致时不重复写入')
    assert.equal(fs.readdirSync(home).filter((n) => n.includes('pre-modelhub')).length, 1)

    const keepDefault = writeKimiConfig(hubProviders(config), config)
    assert.equal(keepDefault.changed, false)
    assert.equal(keepDefault.defaultModel, 'apihub/kimi-k3.2-flash', '未指定默认时保留现有默认')

    const bad = syncModelHub(config, ['kimi'], { defaultModel: 'no-such-model' })
    assert.equal(bad[0].ok, false)
    assert.match(bad[0].error, /不在枢纽模型清单里/)
    assert.equal(fs.readFileSync(file, 'utf8'), out, '校验失败时不改文件')

    // 目录新增模型：只换别名表，默认保持不变
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: [{ id: 'deepseek-v4.1-flash-1214' }, { id: 'kimi-k3.2-flash' }, { id: 'MiniMax-M4' }, { id: 'glm-5.4' }] }) })
    await refreshRouterCatalog(config, 0)
    const grown = syncModelHub(config, ['kimi'])
    assert.equal(grown[0].ok, true)
    assert.equal(grown[0].changed, true)
    assert.equal(grown[0].models, 4)
    assert.equal(grown[0].defaultModel, 'apihub/kimi-k3.2-flash')
    const after = fs.readFileSync(file, 'utf8')
    assert.ok(after.includes('[models."apihub/glm-5.4"]'))
    assert.match(after, /\[thinking\]\r?\neffort = "high"/, '更新别名表后 [thinking] 仍在')
  } finally {
    globalThis.fetch = realFetch
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('model-hub：syncRouterModels 的目录同步也覆盖 Kimi 别名表，HUB_CLIS 仍是六家', () => {
  assert.match(modelHubSource, /const r = writeKimiConfig\(hubProviders\(config\), config\)\r?\n\s*report\.push\(\{ cli: 'kimi', ok: true, \.\.\.r \}\)/)
  const hubLine = modelHubSource.match(/export const HUB_CLIS = \[[^\]]*\]/)?.[0] || ''
  assert.equal(hubLine.includes('kimi'), false, 'Kimi 下拉仍读自己的 config.toml 别名表，不走 hubOptions')
  assert.match(modelHubSource, /kimi: \(hub, config, options\) => writeKimiConfig\(hub, config, options\)/)
})

test('index.js：「应用并同步七席」包含 kimi 分支，对话与终端都优先注入 Kimi 自己的席位令牌', () => {
  assert.match(indexSource, /else if \(seat\.key === 'kimi'\) \{\s*\/\/[^\n]*\n\s*const synced = syncModelHub\(config, \['kimi'\], \{ defaultModel: want\.defaultModel \}\)/)
  assert.match(indexSource, /report\.push\(\{ seat: 'kimi', ok: r\.ok !== false, file: r\.file, defaultModel: r\.defaultModel, models: r\.models, synced \}\)/)
  const hits = indexSource.match(/const routerKey = hubSeatToken\('kimi'\) \|\| credentialValue\(routerTokenEnv\(config\)\)/g) || []
  assert.equal(hits.length, 2, '对话路径与终端路径两处注入都要优先 win-kimi 席位令牌、未分配时回落公共 router 令牌')
  assert.doesNotMatch(indexSource, /if \(cli === 'kimi'\) \{\s*const routerKey = credentialValue\(routerTokenEnv\(config\)\)/, '旧的只用公共令牌写法已替换')
})

test('client.js：模型枢纽加入 Kimi Code（元数据/拓扑/文案/布局），不再残留六席说法', () => {
  assert.ok(client.includes("const HUB_SEAT_ORDER = ['claude', 'codex', 'hermes', 'pi', 'openclaw', 'opencode', 'kimi'];"))
  assert.match(client, /kimi: \{ name: 'Kimi Code', role: '长上下文编程与多步工具调用', rgb: '163,230,53' \}/)
  const hubStart = client.indexOf('const HUB_CSS')
  const hubBlock = client.slice(client.indexOf('const HUB_SEAT_ORDER'))
  assert.doesNotMatch(hubBlock, /六席|六个席位|六个枢纽/, '枢纽页不再写六席')
  for (const s of ['应用并同步七席', '七个席位共用一套模型入口', '七席共享一个模型入口 · MiniMax Code 直连官方', '七席令牌与模型分配', '累计调用 · 七席合计']) {
    assert.ok(hubBlock.includes(s), `文案必须保留：${s}`)
  }
  assert.ok(hubBlock.includes("h('small', null, `/ ${seats.length} 席`)"), '指标卡「令牌就绪 N / 席位总数」的分母随席位清单变化，不再写死 6')
  assert.ok(hubBlock.includes('`${hasTokenCount}/${seats.length}`'), '「席位分配」页签计数同样随席位清单变化')
  assert.equal(hubBlock.includes('`${hasTokenCount}/6`') || hubBlock.includes("'/ 6 席'"), false, '不再残留写死的 /6 席位分母')
  assert.ok(hubBlock.includes('MiniMax Code 直连，不会被改动'), 'MiniMax Code 仍是直连说明')
  const css = client.slice(hubStart, client.indexOf('`;', hubStart))
  assert.match(css, /\.hb-map-grid\{position:relative;display:flex;flex-wrap:wrap;justify-content:center;gap:8px\}/, '拓扑图 7 个节点三列居中排布')
  assert.match(css, /\.hb-map-node\{[^}]*flex:0 0 calc\(\(100% - 16px\)\/3\)/, '拓扑节点每行三个')
  assert.match(css, /\.hb-usage-grid\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(260px,1fr\)\);gap:12px\}/, '用量卡按宽度自适应列数')
  assert.ok(css.includes('.hb-map-dot') && css.includes('var(--ap-ok)'), '拓扑在线点仍走薄荷绿正常态')
})

test('package 脚本包含 Kimi 枢纽回归，版本 1.90.2 / 徽标 v93', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.match(pkg.scripts.test, /tests\/kimi-hub\.test\.mjs/)
  assert.equal(pkg.version, '1.90.2')
  assert.ok(client.includes("'v93'"))
})
