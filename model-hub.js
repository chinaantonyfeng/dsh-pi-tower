/**
 * 模型中心（单点真源）
 *
 * 目标：除 mcode 之外，六家 CLI 的模型下拉只显示同一份清单里的四项；baseUrl / 模型 /
 * key 的环境变量名都只写在这里（面板配置 `modelHub`），改一处、各家统一。
 *
 * 设计约束（各家 CLI 保留自己的文件格式，面板只做「翻译」）：
 *   - pi / openclaw / opencode / hermes 的模型名是 `<provider>/<model>`，provider 名必须
 *     与它们配置里的 provider 键一致 —— 所以面板按 `key` 写进各家配置；
 *   - codex / claude 的模型名是裸 id，靠每次运行的旗标 / 环境变量切通道；
 *   - 凭据仍只存在 DSH 凭据库一处，这里只出现「环境变量名」。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 默认的三条通道（面板配置里不写 `modelHub` 时用这份）。 */
export const DEFAULT_HUB = [
  {
    key: 'minimax-cn',
    label: 'MiniMax（国内）',
    apiKeyEnv: 'MINIMAX_GO_API_KEY',
    openaiBaseUrl: 'https://api.minimaxi.com/v1',
    anthropicBaseUrl: 'https://api.minimaxi.com/anthropic',
    models: ['MiniMax-M4', 'MiniMax-M3.1-Flash'],
  },
  {
    key: 'vectide',
    label: 'Vectide',
    apiKeyEnv: 'VECTIDE_API_KEY',
    openaiBaseUrl: 'https://vectide.cn/v1',
    anthropicBaseUrl: 'https://vectide.cn',
    models: ['deepseek-v4.1-flash-1214'],
  },
  {
    key: 'teleai',
    label: 'TeleAI（电信）',
    apiKeyEnv: 'TELEAI_API_KEY',
    openaiBaseUrl: 'https://api-maas.teleai.com.cn/v1',
    anthropicBaseUrl: 'https://api-maas.teleai.com.cn',
    models: ['xing4.1-preview'],
  },
]

/**
 * 走模型中心的六家。claude 也在内，但它只能在**发每一轮之前**把选择落到自己的
 * settings.json（运行时环境变量盖不过去），所以它在面板里换来换去时，是面板替它
 * 改写配置（`applyClaude`），而不是像别家那样只改命令行参数。
 */
export const HUB_CLIS = ['claude', 'codex', 'hermes', 'pi', 'openclaw', 'opencode']

/**
 * 统一内部 API 路由（new-api 等网关）：面板配置里写了 `router.baseUrl` 时，
 * 模型中心变成**一条通道**——模型目录实时取自路由的 /v1/models，路由后台
 * 添加/作废模型，七家下拉跟着变；真 key 只存在路由里，各家配置只引用
 * 路由令牌的环境变量名（默认 LLM_ROUTER_KEY，值在 DSH 凭据库）。
 * 不配 router 时行为与旧版完全一致（三条通道直连），开源用户不受影响。
 */
const ROUTER_CACHE = { at: 0, models: [] }

export function routerConfig(config) {
  const raw = config?.router ?? {}
  const baseUrl = String(raw.baseUrl ?? '').trim().replace(/\/+$/, '')
  const tokenEnv = String(raw.tokenEnv ?? '').trim() || 'LLM_ROUTER_KEY'
  return { baseUrl, tokenEnv, enabled: Boolean(baseUrl) }
}

/** 拉路由模型目录（5 秒缓存；失败保留上一份目录，绝不清空）。 */
export async function refreshRouterCatalog(config, maxAgeMs = 5000) {
  const { baseUrl, tokenEnv, enabled } = routerConfig(config)
  if (!enabled) return []
  if (ROUTER_CACHE.models.length > 0 && Date.now() - ROUTER_CACHE.at < maxAgeMs) return ROUTER_CACHE.models
  try {
    const token = credentialValue(tokenEnv)
    const res = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000),
    })
    const data = await res.json()
    const ids = (Array.isArray(data?.data) ? data.data : [])
      .map((m) => String(m?.id ?? '').trim()).filter(Boolean)
    if (ids.length > 0) {
      ROUTER_CACHE.at = Date.now()
      ROUTER_CACHE.models = [...new Set(ids)]
    }
  } catch { /* 路由不可达：沿用上一份目录 */ }
  return ROUTER_CACHE.models
}

/**
 * 路由目录 → 四家 CLI 的静态模型表（pi / openclaw / opencode / hermes）。
 * 这四家要求模型必须列在自己配置的 provider 模型表里才认，所以目录一变就把
 * router provider 的 models 段同步一次（其它键原样；首次写前留固定备份）。
 * ★ 这是 D12「不写别家配置」的唯一例外（D14）：只写 router provider 的模型表，
 * 源是路由目录 —— 用户口径「新 API 只进路由，所有人同步」。
 */
let LAST_SYNCED_SIG = ''
function backupOnce(file) {
  try {
    const target = `${file}.bak-pre-router-sync`
    if (fs.existsSync(file) && !fs.existsSync(target)) fs.copyFileSync(file, target)
  } catch { /* best effort */ }
}
export function syncRouterModels(config) {
  const router = routerConfig(config)
  if (!router.enabled || ROUTER_CACHE.models.length === 0) return { skipped: 'no-router' }
  const models = [...ROUTER_CACHE.models]
  const sig = models.join(',')
  if (sig === LAST_SYNCED_SIG) return { skipped: 'unchanged' }
  const report = []
  // pi: models.json 的 providers.router.models
  try {
    const file = path.join(os.homedir(), '.pi', 'agent', 'models.json')
    const data = readJson(file)
    if (data?.providers?.router) {
      data.providers.router.models = models.map((id) => ({ id, name: id, reasoning: true, input: ['text'], contextWindow: ctxOf(id) }))
      backupOnce(file)
      fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
      report.push({ cli: 'pi', ok: true })
    } else report.push({ cli: 'pi', skipped: 'no-router-provider' })
  } catch (error) { report.push({ cli: 'pi', ok: false, error: String(error?.message ?? error) }) }
  // openclaw: models.providers.router.models（默认模型失效时回落目录第一项）
  try {
    const file = path.join(os.homedir(), '.openclaw', 'openclaw.json')
    const data = readJson(file)
    if (data?.models?.providers?.router) {
      data.models.providers.router.models = models.map((id) => ({ id, name: id, api: 'openai-completions', reasoning: true, contextWindow: ctxOf(id) }))
      const cur = String(data.agents?.defaults?.model ?? '')
      if (cur.startsWith('router/') && !models.includes(cur.slice('router/'.length))) {
        data.agents.defaults.model = `router/${models[0]}`
      }
      backupOnce(file)
      fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
      report.push({ cli: 'openclaw', ok: true })
    } else report.push({ cli: 'openclaw', skipped: 'no-router-provider' })
  } catch (error) { report.push({ cli: 'openclaw', ok: false, error: String(error?.message ?? error) }) }
  // opencode: provider.router.models
  try {
    const file = path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc')
    const data = readJson(file)
    if (data?.provider?.router) {
      data.provider.router.models = Object.fromEntries(models.map((id) => [id, { name: id, limit: { context: ctxOf(id), output: outputOf(id) } }]))
      const cur = String(data.model ?? '')
      if (cur.startsWith('router/') && !models.includes(cur.slice('router/'.length))) data.model = `router/${models[0]}`
      backupOnce(file)
      fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
      report.push({ cli: 'opencode', ok: true })
    } else report.push({ cli: 'opencode', skipped: 'no-router-provider' })
  } catch (error) { report.push({ cli: 'opencode', ok: false, error: String(error?.message ?? error) }) }
  // hermes: config.yaml 只改 router provider 块内的 models 子段与 default_model
  try {
    const root = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'hermes')
    const file = path.join(root, 'config.yaml')
    const lines = fs.readFileSync(file, 'utf8').split('\n')
    const start = lines.findIndex((l) => /^  router:\s*$/.test(l))
    if (start < 0) { report.push({ cli: 'hermes', skipped: 'no-router-provider' }) }
    else {
      let end = lines.length
      for (let i = start + 1; i < lines.length; i += 1) {
        if (/^  \S/.test(lines[i]) || /^\S/.test(lines[i])) { end = i; break }
      }
      const block = lines.slice(start, end)
      const mi = block.findIndex((l) => /^    models:\s*$/.test(l))
      if (mi < 0) { report.push({ cli: 'hermes', skipped: 'no-models-block' }) }
      else {
        let me = block.length
        for (let i = mi + 1; i < block.length; i += 1) {
          if (/^    \S/.test(block[i])) { me = i; break }
        }
        const entries = models.flatMap((id) => [`      ${id}:`, `        context_length: ${ctxOf(id)}`])
        const nextBlock = [...block.slice(0, mi + 1), ...entries, ...block.slice(me)]
        const di = nextBlock.findIndex((l) => /^    default_model:\s*/.test(l))
        if (di >= 0) {
          const cur = nextBlock[di].replace(/^    default_model:\s*/, '').trim()
          if (!models.includes(cur)) nextBlock[di] = `    default_model: ${models[0]}`
        }
        const next = [...lines.slice(0, start), ...nextBlock, ...lines.slice(end)]
        backupOnce(file)
        fs.writeFileSync(file, next.join('\n'), 'utf8')
        report.push({ cli: 'hermes', ok: true })
      }
    }
  } catch (error) { report.push({ cli: 'hermes', ok: false, error: String(error?.message ?? error) }) }
  // kimi: config.toml 的 [providers.apihub] 与 [models."apihub/<id>"] 别名表跟着目录走（默认模型不动）
  try {
    const r = writeKimiConfig(hubProviders(config), config)
    report.push({ cli: 'kimi', ok: true, ...r })
  } catch (error) { report.push({ cli: 'kimi', ok: false, error: String(error?.message ?? error) }) }
  LAST_SYNCED_SIG = sig
  return { ok: true, changed: true, count: models.length, report }
}

export function hubProviders(config) {
  const router = routerConfig(config)
  if (router.enabled && ROUTER_CACHE.models.length > 0) {
    return [{
      key: 'router',
      label: 'LLM Router',
      apiKeyEnv: router.tokenEnv,
      openaiBaseUrl: `${router.baseUrl}/v1`,
      anthropicBaseUrl: router.baseUrl,
      models: [...ROUTER_CACHE.models],
    }]
  }
  const list = Array.isArray(config?.modelHub) && config.modelHub.length > 0
    ? config.modelHub
    : DEFAULT_HUB
  return list
    .filter((item) => item && typeof item.key === 'string' && item.key.trim())
    .map((item) => ({
      key: item.key.trim(),
      label: String(item.label ?? item.key),
      apiKeyEnv: String(item.apiKeyEnv ?? '').trim(),
      openaiBaseUrl: String(item.openaiBaseUrl ?? '').trim(),
      anthropicBaseUrl: String(item.anthropicBaseUrl ?? '').trim(),
      models: (Array.isArray(item.models) ? item.models : []).filter((m) => typeof m === 'string' && m.trim()),
    }))
    .filter((item) => item.models.length > 0)
}

/** 下拉里显示的模型名：`provider/model` 那几家带前缀，codex / claude 用裸 id。 */
export function hubOptions(config, cli) {
  const providers = hubProviders(config)
  const prefixed = cli === 'pi' || cli === 'openclaw' || cli === 'opencode' || cli === 'hermes'
  const names = []
  for (const provider of providers) {
    for (const model of provider.models) names.push(prefixed ? `${provider.key}/${model}` : model)
  }
  return [...new Set(names)]
}

/** `provider/model` 或裸 id → 命中的通道。 */
export function hubProviderOf(config, model) {
  const wanted = String(model ?? '').trim()
  if (!wanted) return null
  for (const provider of hubProviders(config)) {
    if (provider.models.some((id) => wanted === `${provider.key}/${id}` || wanted === id)) return provider
  }
  return null
}

/** 凭据库里的值（只读，不回显）。 */
export function credentialValue(name) {
  if (!name) return ''
  try {
    const raw = fs.readFileSync(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8')
    const match = raw.match(new RegExp(`^\\s*${name}:\\s*(\\S+)\\s*$`, 'm'))
    if (match && match[1].length > 10) return match[1]
  } catch { /* no store */ }
  return process.env[name] ?? ''
}

function backup(file, label) {
  try {
    if (!fs.existsSync(file)) return ''
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const target = `${file}.bak-${stamp}.pre-${label}`
    fs.copyFileSync(file, target)
    return target
  } catch { return '' }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

/** 上下文窗口声明：MiniMax 真实窗口 200K，其余统一 500K（2026-12-16 用户口径）。 */
function ctxOf(id) {
  return String(id).startsWith('MiniMax') ? 204800 : 500000
}

/**
 * opencode 1.19.6 把 `limit.output` 当成模型声明的必填项：缺一个模型就会整份
 * 配置判为 invalid（`Missing key provider.router.models.<id>.limit.output`），
 * 席位连进程都起不来（2026-12-22 实测）。这里给出保守的输出上限：
 * 只是本地声明，取各家公开规格里肯定支持的值，宁小勿大（写大了会被上游拒）。
 */
function outputOf(id) {
  const name = String(id)
  if (name.startsWith('MiniMax')) return 128000
  if (/^xing/i.test(name)) return 32768
  return 65536
}

/** pi: `models.json` 的 providers 段由模型中心生成（其它键原样保留）。 */
function syncPi(hub) {
  const file = path.join(os.homedir(), '.pi', 'agent', 'models.json')
  const data = readJson(file) ?? { providers: {} }
  const providers = {}
  for (const provider of hub) {
    providers[provider.key] = {
      baseUrl: provider.key === 'teleai' ? provider.openaiBaseUrl : (provider.anthropicBaseUrl || provider.openaiBaseUrl),
      api: provider.key === 'teleai' ? 'openai-completions' : 'anthropic-messages',
      apiKey: `$${provider.apiKeyEnv}`,
      models: provider.models.map((id) => ({ id, name: id, reasoning: true, input: ['text'], contextWindow: ctxOf(id) })),
    }
  }
  data.providers = providers
  const saved = backup(file, 'modelhub')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  return { file, backup: saved }
}

/** openclaw: `models.providers`（网关启动时读，需要重启网关）。 */
function syncOpenclaw(hub) {
  const file = path.join(os.homedir(), '.openclaw', 'openclaw.json')
  const data = readJson(file) ?? {}
  data.models = data.models ?? {}
  data.models.mode = data.models.mode ?? 'merge'
  data.models.providers = Object.fromEntries(hub.map((provider) => [provider.key, {
    baseUrl: provider.openaiBaseUrl,
    api: 'openai-completions',
    // ★ openclaw 2026.12.x 的 apiKey 用 `${ENV}` 插值（官方 docs/custom-providers.md）。
    // 旧写法 { source:'env', provider:'default', id } 在新版会被当成「找不到的
    // secret 引用」，整轮直接报 `SECRET_SURFACE_UNAVAILABLE`（2026-12-08 实测，
    // 升级到 2026.12.4 后才暴露）。
    apiKey: `\${${provider.apiKeyEnv}}`,
    models: provider.models.map((id) => ({ id, name: id, api: 'openai-completions', reasoning: true, contextWindow: ctxOf(id) })),
  }]))
  const saved = backup(file, 'modelhub')
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  return { file, backup: saved }
}

/** opencode: `provider` 段（JSONC，这里是纯 JSON 写法）。 */
function syncOpencode(hub) {
  const file = path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc')
  const data = readJson(file) ?? { $schema: 'https://opencode.ai/config.json' }
  data.provider = Object.fromEntries(hub.map((provider) => [provider.key, {
    npm: '@ai-sdk/openai-compatible',
    name: provider.label,
    options: { baseURL: provider.openaiBaseUrl, apiKey: `{env:${provider.apiKeyEnv}}` },
    models: Object.fromEntries(provider.models.map((id) => [id, { name: id, limit: { context: ctxOf(id), output: outputOf(id) } }])),
  }]))
  const saved = backup(file, 'modelhub')
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  return { file, backup: saved }
}

/**
 * hermes: `providers:` 段。★ 它的 `key_env` 对自定义 provider 不生效（实测 401，
 * 内联 api_key 才行），所以这里写内联 key —— 面板每次同步都从凭据库取值，
 * 换 key 仍然只改凭据库那一个文件，再同步一次即可。
 */
function syncHermes(hub) {
  const root = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'hermes')
  const file = path.join(root, 'config.yaml')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { return { file, backup: '', skipped: 'no-config' } }
  const lines = text.split('\n')
  const start = lines.findIndex((line) => /^providers:\s*$/.test(line))
  if (start < 0) return { file, backup: '', skipped: 'no-providers-block' }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i])) { end = i; break }
  }
  const block = ['providers:']
  for (const provider of hub) {
    const key = credentialValue(provider.apiKeyEnv)
    // MiniMax 的 anthropic 端点走 anthropic 协议；vectide / teleai 走 openai 兼容。
    const anthropic = provider.key === 'minimax-cn' && provider.anthropicBaseUrl
    block.push(`  ${provider.key}:`)
    block.push(`    base_url: ${anthropic ? provider.anthropicBaseUrl : provider.openaiBaseUrl}`)
    block.push(`    default_model: ${provider.models[0]}`)
    if (key) block.push(`    api_key: ${key}`)
    else block.push(`    key_env: ${provider.apiKeyEnv}`)
    block.push('    models:')
    for (const id of provider.models) {
      block.push(`      ${id}:`)
      block.push('        context_length: 262144')
    }
    block.push(`    name: ${provider.label}`)
    block.push(`    transport: ${anthropic ? 'anthropic_messages' : 'chat_completions'}`)
  }
  const saved = backup(file, 'modelhub')
  let next = [...lines.slice(0, start), ...block, ...lines.slice(end)]
  // 顶层 `model:` 段的默认值也跟着改成模型中心的第一条 —— 否则它自己记着的
  // 默认模型（如 minimax-cn/MiniMax-M3.1-Flash-Preview）可能已经不在 provider 的
  // 模型表里，用户不选模型直接发就会失败。
  const first = hub[0]
  if (first) {
    const modelStart = next.findIndex((line) => /^model:\s*$/.test(line))
    if (modelStart >= 0) {
      let modelEnd = next.length
      for (let i = modelStart + 1; i < next.length; i += 1) {
        if (/^\S/.test(next[i])) { modelEnd = i; break }
      }
      next = [
        ...next.slice(0, modelStart),
        'model:',
        `  base_url: ${first.openaiBaseUrl}`,
        `  default: ${first.models[0]}`,
        `  provider: ${first.key}`,
        ...next.slice(modelEnd),
      ]
    }
  }
  fs.writeFileSync(file, next.join('\n'), 'utf8')
  return { file, backup: saved }
}

/**
 * codex: `[model_providers.<key>]` 段（只维护这三段，其它内容原样）。
 * 面板在 `codexHome()` 里会挑「config.toml 里带 model= 的那份」——本机上那是
 * 与可执行文件同级的 `codex-home`，不是 `~/.codex`。所以这里把**所有存在的候选
 * 配置**都写一遍，免得写了一份、跑的是另一份（实测：写 ~/.codex 后报
 * `Model provider 'minimax-cn' not found`）。
 */
function syncCodex(hub, config) {
  const candidates = []
  if (process.env.CODEX_HOME) candidates.push(process.env.CODEX_HOME)
  // 与本机找到的 codex 可执行文件同级的那份 home（不写死任何机器路径）
  const exe = String(config?.codexPath ?? '').trim()
  if (exe) candidates.push(path.join(path.dirname(exe), '..', 'codex-home'))
  candidates.push(path.join(os.homedir(), '.codex'))
  const files = [...new Set(candidates)]
    .map((dir) => path.join(dir, 'config.toml'))
    .filter((file) => { try { return fs.existsSync(file) } catch { return false } })
  if (files.length === 0) files.push(path.join(os.homedir(), '.codex', 'config.toml'))

  const report = []
  for (const file of files) {
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch { text = '' }
    let body = text
    {
      const kept = []
      let skipping = false
      for (const line of body.split('\n')) {
        if (/^\[/.test(line)) skipping = /^\[model_providers\./.test(line)
        if (!skipping) kept.push(line)
      }
      body = kept.join('\n')
    }
    body = body.split('\n')
      .filter((line) => !/^(name|base_url|env_key|wire_api)\s*=/.test(line))
      .join('\n')
    // 顶层的 `model_provider` 指向的是我们刚删掉的那张表（本机原来是 `minimax`），
    // 不改它 codex 连启动都过不去：`Error loading configuration: Model provider
    // `minimax` not found`。
    //
    // ★ 2026-12-16：这里原来一律按「模型中心第一条通道」对齐 —— 于是用户在 vectide
    //   上选的 deepseek 被静默改回 MiniMax-M4，表现就是「设了 deepseek 一直用 minimax」。
    //   现在改成：**先看当前模型属于哪条通道，再让 provider 跟着模型走**；只有模型
    //   完全不在清单里时才回落到第一条通道。
    const currentModel = /^model\s*=\s*"([^"]*)"/m.exec(body)?.[1] ?? ''
    const owner = hub.find((item) => item.models.includes(currentModel)) ?? hub[0]
    if (owner) {
      body = body.replace(/^(model_provider\s*=\s*")([^"]*)(")/m, (whole, head, name, tail) => (
        name === owner.key ? whole : `${head}${owner.key}${tail}`
      ))
      const nextModel = owner.models.includes(currentModel) ? currentModel : owner.models[0]
      body = body.replace(/^(model\s*=\s*")([^"]*)(")/m, (whole, head, name, tail) => (
        name === nextModel ? whole : `${head}${nextModel}${tail}`
      ))
    }
    for (const provider of hub) {
      body = `${body.trimEnd()}\n\n[model_providers."${provider.key}"]\nname = "${provider.label}"\nbase_url = "${provider.openaiBaseUrl}"\nenv_key = "${provider.apiKeyEnv}"\nwire_api = "responses"\n`
    }
    const saved = backup(file, 'modelhub')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${body.trimEnd()}\n`, 'utf8')
    report.push({ file, backup: saved })
  }
  return { files: report }
}

/**
 * claude：它的通道写死在 `settings.json` 的 `env` 里，运行时给环境变量也盖不过去
 * （实测），所以这里把它单独写成一份配置 —— 只能选**一条**通道（`claudeChannel`，
 * 默认国内 MiniMax），写用户级那份；如果面板配了 claudeCwd 且该目录已有
 * `.claude/settings.json`，项目级那份也一起写，否则项目级会盖过用户级。
 */
function syncClaude(hub, config) {
  const channelKey = String(config?.claudeChannel ?? 'minimax-cn').trim()
  const provider = hub.find((item) => item.key === channelKey) ?? hub[0]
  if (!provider) return { skipped: 'no-provider' }
  const model = String(config?.claudeModel ?? '').trim() || provider.models[0]
  return applyClaude(hub, config, provider.key, model)
}

/** Kimi Code 的 config.toml（默认 ~/.kimi-code；KIMI_CODE_HOME 或 config.kimiHome 可覆盖）。 */
function kimiConfigFile(config) {
  const home = String(config?.kimiHome ?? '').trim() || process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code')
  return path.join(home, 'config.toml')
}

/**
 * Kimi Code（枢纽第七席）：它的模型目录写在它自己的 config.toml 里 ——
 *   [providers.apihub]  type = "openai" / base_url / api_key_env（路由在 Kimi 侧固定叫 apihub）
 *   [models."apihub/<id>"]  provider / model / max_context_size
 * 这里只重写 [models.*] 表与受管的 [providers.<pname>] 段，其余内容（注释、[thinking]、
 * 别家 provider）原样保留；写前备份。options.defaultModel 是裸模型 id（如
 * deepseek-v4.1-flash-1214），给了就写成顶层 default_model；没给且现有默认仍有效就保留。
 * 别名表与 default_model 都放在第一个表头之前，避免落进上一个表里。
 */
export function writeKimiConfig(hub, config, options = {}) {
  const file = kimiConfigFile(config)
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { /* 首次写入由同步创建 */ }
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const providers = (Array.isArray(hub) ? hub : []).filter((p) => p && Array.isArray(p.models) && p.models.length > 0)
  if (!providers.length) throw new Error('没有可写的 Kimi 模型目录（枢纽模型清单为空）')
  const pnameOf = (provider) => (provider.key === 'router' ? 'apihub' : String(provider.key))
  const managed = [...new Set(providers.map(pnameOf))]
  // 1) 去掉旧的 [models.*] 与受管 [providers.<pname>] 段，其余原样留下
  const kept = []
  let skipping = false
  for (const line of text.split(/\r?\n/)) {
    const single = /^\s*\[([^\[\]]+)\]\s*(?:#.*)?$/.exec(line)
    const arrayTable = /^\s*\[\[/.test(line)
    if (single) {
      const name = single[1].trim()
      skipping = /^models\./.test(name) || managed.some((p) => name === `providers.${p}` || name === `providers."${p}"`)
    } else if (arrayTable) skipping = false
    if (!skipping) kept.push(line)
  }
  const headLines = kept.join(eol).replace(/^[ \t]*default_model[ \t]*=[ \t]*"[^"]*"[ \t]*$/m, '').split(eol)
  while (headLines.length && headLines[headLines.length - 1].trim() === '') headLines.pop()
  // 2) 新别名表
  const blocks = []
  const aliases = []
  for (const provider of providers) {
    const pname = pnameOf(provider)
    const baseUrl = String(provider.openaiBaseUrl ?? provider.anthropicBaseUrl ?? '').trim()
    const apiKeyEnv = String(provider.apiKeyEnv ?? '').trim() || 'LLM_ROUTER_KEY'
    blocks.push(`[providers.${pname}]`, 'type = "openai"', `base_url = "${baseUrl}"`, `api_key_env = "${apiKeyEnv}"`, '')
    for (const id of provider.models) {
      const alias = `${pname}/${id}`
      aliases.push(alias)
      blocks.push(`[models."${alias}"]`, `provider = "${pname}"`, `model = "${id}"`, `max_context_size = ${ctxOf(id)}`, '')
    }
  }
  // 3) default_model：指定了就用指定的；否则保留现有（仍有效时），失效才回落第一个别名
  const current = /^[ \t]*default_model[ \t]*=[ \t]*"([^"]*)"/m.exec(text)?.[1] ?? ''
  let defaultAlias = ''
  if (String(options.defaultModel ?? '').trim()) {
    const wanted = String(options.defaultModel).trim()
    defaultAlias = aliases.find((a) => a === wanted || a.endsWith(`/${wanted}`)) ?? ''
    if (!defaultAlias) throw new Error(`Kimi Code：默认模型「${wanted}」不在枢纽模型清单里`)
  }
  if (!defaultAlias) defaultAlias = aliases.includes(current) ? current : aliases[0]
  // 4) 组装：default_model 放在第一个表头之前（顶层键），再接所有表
  const outLines = []
  const firstTable = headLines.findIndex((l) => /^\s*\[/.test(l))
  if (firstTable >= 0) {
    outLines.push(...headLines.slice(0, firstTable))
    while (outLines.length && outLines[outLines.length - 1].trim() === '') outLines.pop()
    if (outLines.length) outLines.push('')
    outLines.push(`default_model = "${defaultAlias}"`, '')
    outLines.push(...headLines.slice(firstTable))
  } else {
    outLines.push(...headLines)
    if (outLines.length) outLines.push('')
    outLines.push(`default_model = "${defaultAlias}"`, '')
  }
  if (outLines.length && outLines[outLines.length - 1].trim() !== '') outLines.push('')
  outLines.push(...blocks)
  while (outLines.length && outLines[outLines.length - 1].trim() === '') outLines.pop()
  const out = outLines.join(eol) + eol
  if (out === text) return { file, changed: false, defaultModel: defaultAlias, models: aliases.length }
  const saved = backup(file, 'modelhub')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, out, 'utf8')
  return { file, changed: true, backup: saved, defaultModel: defaultAlias, models: aliases.length }
}

/**
 * claude 每次换模型都得落到它自己的 settings.json 里（运行时环境变量盖不过去），
 * 所以面板在发一轮之前调用这里，把通道 + 模型写进去，再起进程。
 */
export function applyClaude(hub, config, providerKey, model, options = {}) {
  const provider = hub.find((item) => item.key === providerKey)
  if (!provider) return { skipped: 'no-provider' }
  // options.token：模型枢纽模式下按席位注入各自的 apihub 令牌（明文只写进
  // Claude 自己的 settings.json，与它原本的机制一致；不在日志/响应里回显）。
  const token = String(options.token ?? '').trim() || credentialValue(provider.apiKeyEnv)
  if (!token) return { skipped: `no-key:${provider.apiKeyEnv}` }

  const files = [path.join(os.homedir(), '.claude', 'settings.json')]
  const projectCwd = String(config?.claudeCwd ?? '').trim()
  if (projectCwd) {
    const projectFile = path.join(projectCwd, '.claude', 'settings.json')
    if (fs.existsSync(projectFile)) files.push(projectFile)
  }

  const report = []
  for (const file of files) {
    const data = readJson(file) ?? {}
    data.env = data.env ?? {}
    data.env.ANTHROPIC_BASE_URL = provider.anthropicBaseUrl || provider.openaiBaseUrl
    data.env.ANTHROPIC_AUTH_TOKEN = token
    for (const key of [
      'ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL',
      'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
    ]) data.env[key] = model
    const saved = backup(file, 'modelhub')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    report.push({ file, backup: saved })
  }
  return { files: report }
}

// ★ hermes 暂不自动同步：它的运行时对 provider 段的格式很挑（把它的 providers
// 整段重写后，本地运行时起不来，报 `Gateway starting: deadline`）。面板仍然把
// 四个模型列给它，但写配置这一步留给人来做。
const SYNCERS = {
  pi: syncPi, openclaw: syncOpenclaw, opencode: syncOpencode, codex: syncCodex, claude: syncClaude,
  kimi: (hub, config, options) => writeKimiConfig(hub, config, options),
}

/** 把模型中心写进各家自己的配置（写前备份；返回每家的结果）。 */
export function syncModelHub(config, clis = Object.keys(SYNCERS), options = {}) {
  const hub = hubProviders(config)
  const report = []
  for (const cli of clis) {
    const syncer = SYNCERS[cli]
    if (!syncer) { report.push({ cli, skipped: 'unsupported' }); continue }
    try {
      report.push({ cli, ok: true, ...syncer(hub, config, options) })
    } catch (error) {
      report.push({ cli, ok: false, error: String(error?.message ?? error) })
    }
  }
  return report
}
