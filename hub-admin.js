/**
 * 模型枢纽（apihub）管理代理 —— 派塔台「模型枢纽」页的后端。
 *
 * 设计契约（见记忆库 #70/#72）：
 *   - 派塔台设置 = 期望态（唯一编辑入口）；apihub SQLite = 运行态；CLI 配置 = 派生态。
 *   - 上游 key 只经管理 API 写入 apihub（加密存库），派塔台不落明文、不回显。
 *   - 七席（claude/codex/hermes/pi/openclaw/opencode/kimi）各用独立 apihub agent+token；
 *     mcode 直连 MiniMax 官方，不进枢纽、不发令牌、不进分配矩阵。
 *     Kimi Code 用 OpenAI Chat 协议经 apihub 访问，模型别名写作 `apihub/<模型名>`。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { credentialValue } from './model-hub.js'

export const HUB_SEATS = [
  { key: 'claude', label: 'Claude Code', protocol: 'Anthropic Messages', prefix: '' },
  { key: 'codex', label: 'Codex', protocol: 'OpenAI Responses', prefix: '' },
  { key: 'hermes', label: 'Hermes', protocol: 'OpenAI Chat', prefix: 'router/' },
  { key: 'pi', label: 'Pi', protocol: 'Anthropic Messages', prefix: 'router/' },
  { key: 'openclaw', label: 'OpenClaw', protocol: 'OpenAI Chat', prefix: 'router/' },
  { key: 'opencode', label: 'OpenCode', protocol: 'OpenAI Chat', prefix: 'router/' },
  { key: 'kimi', label: 'Kimi Code', protocol: 'OpenAI Chat', prefix: 'apihub/' },
]
export const HUB_SEAT_KEYS = HUB_SEATS.map((s) => s.key)
export const MCODE_DIRECT = {
  key: 'mcode', label: 'MiniMax Code', direct: true,
  note: '直连 MiniMax 官方，不支持外来 API，不走枢纽、不记枢纽账',
  models: ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'DeepSeek-Flash'],
}

function usageNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 把 apihub `/admin/api/usage` 的「席位 × 模型」累计行，整理成派塔台用量看板要用的
 * 「每席一行」结构。只在进程内做算术，不改 apihub，也不估算上游没有返回的 token。
 *   - stats 是 apihub 的全量累计聚合（requests / prompt_tk / completion_tk / errors）
 *   - recent 是它返回的最近一段请求样本（最多 100 条，用于最近活跃/延迟/状态）
 * 上游失败或流式中断的请求可能记 0 token，所以 tokens 为 0 不等于没调用过。
 */
export function summarizeHubUsage(stats, recent, state = { seats: {} }) {
  const rows = Array.isArray(stats) ? stats : []
  const sample = Array.isArray(recent) ? recent : []
  const totals = { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, errors: 0, successRate: null }
  for (const r of rows) {
    totals.requests += usageNumber(r?.requests)
    totals.promptTokens += usageNumber(r?.prompt_tk)
    totals.completionTokens += usageNumber(r?.completion_tk)
    totals.errors += usageNumber(r?.errors)
  }
  totals.totalTokens = totals.promptTokens + totals.completionTokens
  totals.successRate = totals.requests > 0
    ? Math.round(Math.max(0, totals.requests - totals.errors) / totals.requests * 1000) / 10
    : null
  const seats = {}
  const knownAgents = new Set()
  for (const seat of HUB_SEATS) {
    const agentName = `win-${seat.key}`
    knownAgents.add(agentName)
    const own = rows.filter((r) => String(r?.agent_name ?? '') === agentName)
    const ownRecent = sample.filter((r) => String(r?.agent_name ?? '') === agentName)
    const s = { key: seat.key, label: seat.label, agentName, agentId: Number(state?.seats?.[seat.key]?.agentId ?? 0) || 0 }
    for (const r of own) {
      s.requests = (s.requests ?? 0) + usageNumber(r.requests)
      s.promptTokens = (s.promptTokens ?? 0) + usageNumber(r.prompt_tk)
      s.completionTokens = (s.completionTokens ?? 0) + usageNumber(r.completion_tk)
      s.errors = (s.errors ?? 0) + usageNumber(r.errors)
    }
    s.requests = s.requests ?? 0
    s.promptTokens = s.promptTokens ?? 0
    s.completionTokens = s.completionTokens ?? 0
    s.errors = s.errors ?? 0
    s.totalTokens = s.promptTokens + s.completionTokens
    s.successRate = s.requests > 0 ? Math.round(Math.max(0, s.requests - s.errors) / s.requests * 1000) / 10 : null
    s.models = own.map((r) => ({
      name: String(r.model_name ?? '未知模型'),
      requests: usageNumber(r.requests),
      promptTokens: usageNumber(r.prompt_tk),
      completionTokens: usageNumber(r.completion_tk),
      totalTokens: usageNumber(r.prompt_tk) + usageNumber(r.completion_tk),
      errors: usageNumber(r.errors),
    })).sort((a, b) => b.requests - a.requests || b.totalTokens - a.totalTokens)
    const lat = ownRecent.map((r) => Number(r?.latency_ms)).filter((n) => Number.isFinite(n) && n >= 0)
    s.avgLatencyMs = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : null
    s.lastActive = ownRecent[0]?.ts ? String(ownRecent[0].ts) : ''
    s.lastModel = ownRecent[0]?.model_name ? String(ownRecent[0].model_name) : ''
    s.lastStatus = ownRecent[0] && Number.isFinite(Number(ownRecent[0].status)) ? Number(ownRecent[0].status) : null
    seats[seat.key] = s
  }
  const unknown = rows.filter((r) => !knownAgents.has(String(r?.agent_name ?? '')))
  const other = { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, errors: 0 }
  for (const r of unknown) {
    other.requests += usageNumber(r.requests)
    other.promptTokens += usageNumber(r.prompt_tk)
    other.completionTokens += usageNumber(r.completion_tk)
    other.errors += usageNumber(r.errors)
  }
  other.totalTokens = other.promptTokens + other.completionTokens
  return { totals, seats, other, sampleCount: sample.length, updatedAt: new Date().toISOString() }
}

// 各 CLI 自己接受的思考档位（与对话页下拉一致）。真正展示给用户的选项还会
// 先和「模型元数据里声明的档位」取交集；没有模型元数据时才退回这里。
const SEAT_EFFORT_LEVELS = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  hermes: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  pi: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  openclaw: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  opencode: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  kimi: ['low', 'medium', 'high', 'xhigh', 'max'],
}

/**
 * 从本机已有的模型元数据里读「这个模型支持哪些思考档位」。
 *  1) DSH provider 配置里的 reasoningEfforts（模型官方档位的本地投影）；
 *  2) Codex 的 models.json（supported_reasoning_levels，Codex 自己读的那份）。
 * 只取档位名字，不读取/返回任何 key。读不到就返回空表，由调用方用 CLI 档位兜底。
 */
function readModelEffortCatalog(config) {
  const map = new Map()
  const add = (name, level) => {
    const n = String(name ?? '').trim()
    const l = String(level ?? '').trim()
    if (!n || !l || l === 'null') return
    if (!map.has(n)) map.set(n, new Set())
    map.get(n).add(l)
  }
  // (1) DSH cordis.patch.yml：按缩进扫 `- id:` 下的 reasoningEfforts 映射。
  try {
    const file = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml')
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    let model = null, modelIndent = -1, inEfforts = false, effortsIndent = -1
    for (const raw of lines) {
      if (!raw.trim() || raw.trim().startsWith('#')) continue
      const indent = raw.length - raw.trimStart().length
      const text = raw.trim()
      if (inEfforts) {
        if (indent <= effortsIndent) inEfforts = false
        else {
          const m = text.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
          if (m) add(model, m[1])
          continue
        }
      }
      const idm = text.match(/^-\s+id\s*:\s*([^\s#]+)/)
      if (idm) { model = idm[1].replace(/^['"]|['"]$/g, ''); modelIndent = indent; continue }
      if (model && indent > modelIndent && /^reasoningEfforts\s*:\s*$/.test(text)) {
        inEfforts = true; effortsIndent = indent; continue
      }
      if (model && indent <= modelIndent) model = null
    }
  } catch { /* 没有 DSH 配置就跳过 */ }
  // (2) Codex 的模型目录（可能有多份候选，取并集）。
  const codexCandidates = []
  if (config?.codexHome) codexCandidates.push(String(config.codexHome))
  if (process.env.CODEX_HOME) codexCandidates.push(process.env.CODEX_HOME)
  if (config?.codexPath) {
    const dir = path.dirname(String(config.codexPath))
    codexCandidates.push(path.join(path.dirname(dir), 'codex-home'), path.join(dir, 'codex-home'))
  }
  // 面板不一定显式配置 codexPath：从 PATH 上找到真实的 codex 可执行文件，
  // 便携安装的 CODEX_HOME 就在它旁边的 ../codex-home。
  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    try {
      if (fs.existsSync(path.join(dir, 'codex.exe')) || fs.existsSync(path.join(dir, 'codex.cmd'))) {
        codexCandidates.push(path.join(path.dirname(dir), 'codex-home'), path.join(dir, 'codex-home'))
      }
    } catch { /* ignore unreadable PATH entry */ }
  }
  codexCandidates.push(path.join(os.homedir(), '.codex'))
  for (const dir of new Set(codexCandidates)) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, 'models.json'), 'utf8'))
      const list = Array.isArray(data?.models) ? data.models : (Array.isArray(data) ? data : [])
      for (const m of list) {
        const name = m?.slug || m?.id
        for (const lv of m?.supported_reasoning_levels ?? []) add(name, typeof lv === 'string' ? lv : lv?.effort)
      }
    } catch { /* 该目录没有 Codex 模型目录 */ }
  }
  return map
}

/** 每个席位 × 每个可选模型 → 下拉选项（模型声明的档位 ∩ CLI 接受的档位）。 */
function effortChoicesBySeat(config, modelNames) {
  const catalog = readModelEffortCatalog(config)
  const out = {}
  for (const seat of HUB_SEATS) {
    const cli = SEAT_EFFORT_LEVELS[seat.key] ?? []
    out[seat.key] = {}
    for (const name of modelNames) {
      const declared = catalog.get(name)
      const options = declared ? cli.filter((lv) => declared.has(lv)) : []
      out[seat.key][name] = options.length
        ? { options, source: 'model' }
        : { options: cli.slice(), source: 'cli' }
    }
  }
  return out
}
export const PROTOCOLS = [
  { v: 'openai-chat', n: 'OpenAI Chat' },
  { v: 'openai-responses', n: 'OpenAI Responses' },
  { v: 'anthropic', n: 'Anthropic Messages' },
]

export function hubStateFile() {
  return process.env.AI_PANEL_HUB_STATE || path.join(os.homedir(), '.dsh', 'ai-panel-hub.json')
}

export function readHubState() {
  try {
    const j = JSON.parse(fs.readFileSync(hubStateFile(), 'utf8'))
    if (j && typeof j === 'object') return { version: 1, seats: {}, ...j }
  } catch { /* no state yet */ }
  return { version: 1, seats: {} }
}

export function writeHubState(state) {
  const file = hubStateFile()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
  try { fs.chmodSync(file, 0o600) } catch { /* windows best effort */ }
}

export function hubBase(config) {
  // hubAdminBaseUrl 只用于开发/隔离验证（面板仍按 router.baseUrl 同步 CLI）；
  // 生产不配它，走 router.baseUrl 同一地址。
  return String(config?.hubAdminBaseUrl ?? config?.router?.hubAdminBaseUrl ?? config?.router?.baseUrl ?? '').trim().replace(/\/+$/, '')
}

export function routerTokenEnv(config) {
  return String(config?.router?.tokenEnv ?? '').trim() || 'LLM_ROUTER_KEY'
}

/** 派塔台里某席位的枢纽令牌（只读自本机 state；不在任何响应里回显明文）。 */
export function hubSeatToken(cli) {
  const st = readHubState()
  return String(st.seats?.[cli]?.token ?? '')
}

function adminToken(config) {
  const r = config?.router ?? {}
  const envName = String(config?.hubAdminTokenEnv ?? r.hubAdminTokenEnv ?? r.adminTokenEnv ?? '').trim() || 'HUB_ADMIN_TOKEN'
  let tok = credentialValue(envName)
  const tokenFile = config?.hubAdminTokenFile ?? r.hubAdminTokenFile ?? r.adminTokenFile
  if (!tok && tokenFile) {
    try { tok = fs.readFileSync(String(tokenFile), 'utf8').trim() } catch { /* missing file */ }
  }
  return tok
}

async function adminFetch(config, pathname, options = {}) {
  const base = hubBase(config)
  if (!base) throw new Error('尚未配置 router.baseUrl（apihub 地址）')
  const tok = adminToken(config)
  if (!tok) throw new Error('缺少 apihub 管理令牌：请配置 router.adminTokenFile 或在 DSH 凭据库设置 HUB_ADMIN_TOKEN')
  const headers = { authorization: `Bearer ${tok}` }
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(`${base}${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 10000),
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = { error: text.slice(0, 500) } }
  if (!res.ok) throw new Error(data?.error || `apihub 管理接口 HTTP ${res.status}`)
  return data
}

async function publicGet(config, pathname, token) {
  const base = hubBase(config)
  const res = await fetch(`${base}${pathname}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(4000),
  })
  return res
}

function safeSeatState(st, seat) {
  const s = st.seats?.[seat] ?? {}
  return {
    allowed: Array.isArray(s.allowed) ? s.allowed : [],
    defaultModel: String(s.defaultModel ?? ''),
    effort: String(s.effort ?? ''),
    agent: String(s.agent ?? ''),
    agentId: Number(s.agentId ?? 0) || 0,
    tokenTail: String(s.token ?? '').slice(-8),
    hasToken: Boolean(s.token),
    syncedAt: String(s.syncedAt ?? ''),
  }
}

export async function hubSnapshot(config) {
  const base = hubBase(config)
  const state = readHubState()
  const out = {
    ok: true,
    gateway: { baseUrl: base, reachable: false, health: null, error: '' },
    admin: { tokenPresent: Boolean(adminToken(config)), available: false, error: '' },
    channels: [], models: [], agents: [], acl: {}, tokens: [], usage: null,
    seats: HUB_SEATS.map((s) => ({ ...s, ...safeSeatState(state, s.key) })),
    effortChoices: {},
    mcode: MCODE_DIRECT,
    protocols: PROTOCOLS,
    routerTokenEnv: routerTokenEnv(config),
  }
  if (!base) { out.gateway.error = '尚未配置 router.baseUrl'; return out }
  try {
    const res = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2500) })
    out.gateway.reachable = res.ok
    try { out.gateway.health = await res.json() } catch { out.gateway.health = null }
  } catch (error) { out.gateway.error = String(error?.message ?? error) }
  if (!out.admin.tokenPresent) { out.admin.error = '未找到 apihub 管理令牌（router.adminTokenFile / HUB_ADMIN_TOKEN）'; return out }
  try {
    const [channels, models, agents, acl, tokens, usage] = await Promise.all([
      adminFetch(config, '/admin/api/channels'),
      adminFetch(config, '/admin/api/models'),
      adminFetch(config, '/admin/api/agents'),
      adminFetch(config, '/admin/api/acl'),
      adminFetch(config, '/admin/api/tokens'),
      adminFetch(config, '/admin/api/usage').catch(() => null),
    ])
    out.channels = Array.isArray(channels) ? channels : []
    out.models = Array.isArray(models) ? models : []
    out.agents = Array.isArray(agents) ? agents : []
    out.acl = acl && typeof acl === 'object' ? acl : {}
    out.tokens = Array.isArray(tokens) ? tokens.map((t) => ({ id: t.id, agent_id: t.agent_id, agent_name: t.agent_name, token_tail: t.token_tail, enabled: t.enabled, created_at: t.created_at })) : []
    const names = [...new Set(out.models.filter((m) => m.enabled).map((m) => m.display_name || m.model_id).filter(Boolean))]
    out.effortChoices = effortChoicesBySeat(config, names)
    if (usage) {
      const stats = Array.isArray(usage.stats) ? usage.stats : []
      const recent = Array.isArray(usage.recent) ? usage.recent.slice(0, 100) : []
      out.usage = { stats, recent, ...summarizeHubUsage(stats, recent, state) }
    }
    out.admin.available = true
  } catch (error) {
    out.admin.error = String(error?.message ?? error)
  }
  return out
}

export async function saveChannel(config, body) {
  const b = body ?? {}
  const payload = {
    id: Number(b.id ?? 0) || 0,
    name: String(b.name ?? '').trim(),
    protocol: String(b.protocol ?? '').trim(),
    base_url: String(b.base_url ?? '').trim(),
    api_key: String(b.api_key ?? ''),
    enabled: b.enabled === undefined ? true : Boolean(b.enabled),
    priority: Number(b.priority ?? 100) || 100,
    note: String(b.note ?? ''),
  }
  if (!PROTOCOLS.some((p) => p.v === payload.protocol)) throw new Error('协议必须是 openai-chat / openai-responses / anthropic 之一')
  return adminFetch(config, '/admin/api/channel', { method: 'POST', body: payload })
}

export async function deleteChannel(config, id) {
  // apihub 的集合路由（channels/models/tokens）负责 DELETE ?id=，单数路由只管 POST。
  return adminFetch(config, `/admin/api/channels?id=${encodeURIComponent(Number(id))}`, { method: 'DELETE' })
}

export async function saveModel(config, body) {
  const b = body ?? {}
  const payload = {
    id: Number(b.id ?? 0) || 0,
    channel_id: Number(b.channel_id ?? 0) || 0,
    model_id: String(b.model_id ?? '').trim(),
    display_name: String(b.display_name ?? '').trim(),
    context_len: Number(b.context_len ?? 0) || 0,
    enabled: b.enabled === undefined ? true : Boolean(b.enabled),
  }
  return adminFetch(config, '/admin/api/model', { method: 'POST', body: payload })
}

export async function deleteModel(config, id) {
  return adminFetch(config, `/admin/api/models?id=${encodeURIComponent(Number(id))}`, { method: 'DELETE' })
}

/** 保存某席位期望的可用模型/默认模型（只写派塔台 state；点「应用并同步」才推 apihub 与 CLI）。 */
export function saveSeatAssignment(body) {
  const seat = String(body?.seat ?? '').trim()
  if (!HUB_SEAT_KEYS.includes(seat)) throw new Error('只能给七个枢纽席位分配模型（mcode 直连，不参与）')
  const allowed = [...new Set((Array.isArray(body.allowed) ? body.allowed : []).map((x) => String(x).trim()).filter(Boolean))]
  const defaultModel = String(body.defaultModel ?? '').trim()
  if (!allowed.length) throw new Error('至少允许一个模型')
  if (!defaultModel || !allowed.includes(defaultModel)) throw new Error('默认模型必须在允许清单里')
  const st = readHubState()
  st.seats = st.seats ?? {}
  const old = st.seats[seat] ?? {}
  st.seats[seat] = { ...old, allowed, defaultModel, effort: String(body.effort ?? old.effort ?? '') }
  writeHubState(st)
  return safeSeatState(st, seat)
}

/**
 * 把期望态推到 apihub：每席建独立 agent+token（必要时轮换）、写 ACL 与默认模型。
 * 返回新的 state 摘要（不含明文令牌）。
 */
export async function ensureHubSeats(config) {
  const st = readHubState()
  const [models, agents, tokens] = await Promise.all([
    adminFetch(config, '/admin/api/models'),
    adminFetch(config, '/admin/api/agents'),
    adminFetch(config, '/admin/api/tokens'),
  ])
  // 同一显示名会按协议登记在多条渠道上（chat / anthropic / responses 各一行）。
  // ACL 必须把这些行全部放行，否则网关按「同协议优先」选到原生渠道后会被 ACL
  // 过滤掉，只剩某一条跨协议候选 —— 表现就是 Responses 能通、Chat/Anthropic 502。
  const modelsByName = new Map()
  for (const m of models ?? []) {
    const name = String(m.display_name || m.model_id || '')
    if (!name || !m.enabled) continue
    if (!modelsByName.has(name)) modelsByName.set(name, [])
    modelsByName.get(name).push(m)
  }
  const report = []
  for (const seat of HUB_SEATS) {
    const want = st.seats?.[seat.key]
    if (!want || !Array.isArray(want.allowed) || !want.allowed.length) continue
    const allowedIds = []
    for (const name of want.allowed) {
      const rows = modelsByName.get(name)
      if (!rows?.length) throw new Error(`${seat.label}：模型「${name}」不在枢纽启用模型里`)
      for (const m of rows) if (!allowedIds.includes(m.id)) allowedIds.push(m.id)
    }
    if (!want.defaultModel || !want.allowed.includes(want.defaultModel)) throw new Error(`${seat.label}：默认模型不在允许清单里`)
    const defaultId = modelsByName.get(want.defaultModel)[0].id
    const agentName = `win-${seat.key}`
    let agent = (agents ?? []).find((a) => a.name === agentName)
    if (!agent) {
      agent = await adminFetch(config, '/admin/api/agent', { method: 'POST', body: { name: agentName, note: `派塔台 · ${seat.label}`, enabled: true } })
      if (!agent?.id) throw new Error(`创建席位 ${agentName} 失败`)
      agents.push(agent)
    }
    // 验证旧令牌是否还能用；不能用或没有就新建，并吊销该 agent 的其它旧令牌
    let token = String(want.token ?? '')
    let valid = false
    if (token) {
      try {
        const r = await publicGet(config, '/v1/models', token)
        valid = r.ok
      } catch { valid = false }
    }
    let created = false
    if (!valid) {
      const res = await adminFetch(config, `/admin/api/tokens?agent_id=${agent.id}`, { method: 'POST' })
      token = String(res?.token ?? '')
      if (!token) throw new Error(`${seat.label}：创建枢纽令牌失败`)
      created = true
    }
    const tail = token.slice(-8)
    // 新令牌生效后，吊销该 agent 名下其它旧令牌（仅本席位专属 agent，不影响别人）
    try {
      const nowTokens = created ? await adminFetch(config, '/admin/api/tokens') : tokens
      for (const t of nowTokens ?? []) {
        if (t.agent_id === agent.id && t.enabled && t.token_tail !== tail) {
          await adminFetch(config, `/admin/api/tokens?id=${t.id}`, { method: 'DELETE' }).catch(() => {})
        }
      }
    } catch { /* best effort */ }
    await adminFetch(config, '/admin/api/acl', { method: 'POST', body: { agent_id: agent.id, model_ids: allowedIds, default_model_id: defaultId } })
    st.seats[seat.key] = { ...want, agent: agentName, agentId: agent.id, token, tokenTail: tail, syncedAt: new Date().toISOString() }
    report.push({ seat: seat.key, agent: agentName, agentId: agent.id, tokenCreated: created, allowed: want.allowed.length, defaultModel: want.defaultModel })
  }
  writeHubState(st)
  return report
}

/** 清掉某席位的令牌（用于回滚/解绑）；不动 apihub 里的 agent。 */
export function forgetSeatToken(seat) {
  if (!HUB_SEAT_KEYS.includes(seat)) throw new Error('unknown seat')
  const st = readHubState()
  if (st.seats?.[seat]) {
    delete st.seats[seat].token
    delete st.seats[seat].tokenTail
    delete st.seats[seat].agentId
    delete st.seats[seat].agent
    writeHubState(st)
  }
  return safeSeatState(st, seat)
}
