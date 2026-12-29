/**
 * AI panel: left-sidebar entries that drive the local Claude Code / Codex CLIs.
 *
 * Streaming, multi-turn, and tool activity:
 *   POST /dsh-ai-panel/chat  { cli, prompt, sessionId?, history?, cwd? }
 *   -> text/event-stream of  data: {"kind":"session"|"text"|"tool"|"result"|"error"|"done", ...}
 *
 * The CLIs stay independent programs: claude runs with --output-format
 * stream-json and resumes with --resume; codex runs with --json and gets the
 * conversation replayed into its prompt (its resume subcommand is not used here).
 *
 * @module ai-panel
 */

import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { Readable, Writable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { AGENTS, probe as probeAgents, resolveShim, effectiveCwd } from './discover.js'
import { registerArtifactRoutes, classifyArtifact, isDeniedName, isDeniedSegment, isNoiseArtifactDir, isNoiseArtifactFile } from './artifacts.js'
import { createUpdateChecker, probeInstalledVersions } from './updates.js'
import { createFeishuIm, FEISHU_SEATS } from './feishu-im.js'
import {
  HUB_CLIS, applyClaude, credentialValue, hubOptions, hubProviderOf, hubProviders, refreshRouterCatalog, syncModelHub, syncRouterModels,
} from './model-hub.js'
import {
  HUB_SEATS, HUB_SEAT_KEYS, MCODE_DIRECT, PROTOCOLS, hubSnapshot, saveChannel, deleteChannel,
  saveModel, deleteModel, saveSeatAssignment, ensureHubSeats, hubSeatToken, routerTokenEnv,
  readHubState, forgetSeatToken, hubBase,
} from './hub-admin.js'
import { createReplyGuard, reviewReplyText } from './reply-guard.js'
import { onClientDisconnect } from './turn-lifecycle.js'

// node-pty is a native addon installed into this package's own node_modules; it
// is optional so a missing build degrades to "terminal tab unavailable" instead
// of taking the whole panel down.
const requireFromPanel = createRequire(import.meta.url)
let nodePty = null
try { nodePty = requireFromPanel('node-pty') } catch { /* not installed */ }

/** Live PTY sessions: id -> { pty, res } (one per terminal tab). */
const PTY_SESSIONS = new Map()

export const name = 'ai-panel'
// `connection` is the Host's authenticated transport (DSH >= 0.4.0-rc.1). Keep
// it as a hard dependency: browser/capability routes are admitted by the Host,
// and even the deliberate anonymous MCP callback must pass Connection's
// Host/Origin fence before reaching our own loopback + per-turn UUID checks.
export const inject = ['webServer', 'connection']

const DEFAULTS = {
  /**
   * ★ 发布包里**不写任何一台机器的路径**：留空 = 自动发现（PATH / npm 全局目录 /
   * 常见安装位置）。要固定某一家，用 `ai_panel_setup` 写进面板自己的配置，或写进
   * 面板的本机配置文件 `~/.dsh/ai-panel-config.json`（见 readLocalConfig）。
   */
  claudePath: '',
  /** Our own deny list, merged into the CLI's settings (never instead of them). */
  claudeGuardrails: '',
  codexPath: '',
  /** Default working directory for a task; the CLI inherits nothing else. */
  cwd: '',
  /**
   * 判定「卡住」的唯一依据是**进程还在不在**，不是它多久没说话。
   * 一个长任务在一条命令里待上半小时是正常的工作状态（pi 跑 OCR、codex 跑构建
   * 都是这样），静默≠卡住，所以默认**不按静默杀**（0 = 关）。真要上限就显式
   * 配一个毫秒数；进程自己退出、用户点停止、插件卸载这三条路都不受影响。
   */
  idleTimeoutMs: 0,
  /** Legacy name for the same knob; still read when idleTimeoutMs is absent. */
  timeoutMs: 0,
  /**
   * 没人看了（浏览器断开）时，这一轮最多再让它跑多久。默认 2 小时：够跑完一个
   * 长任务，又不至于留下永久的僵尸进程。
   */
  orphanCapMs: 2 * 60 * 60_000,
  /** Per-CLI working directories; when they exist they win over the shared cwd. */
  codexCwd: '',
  claudeCwd: '',
  /** Hermes Agent: one-shot chat CLI with its own session ids. */
  hermesPath: '',
  hermesCwd: '',
  /** Pi coding agent (npm @earendil-works/pi-coding-agent): JSON event stream. */
  piPath: '',
  piCwd: '',
  /** OpenClaw gateway CLI: one JSON result per agent turn. Installed under a
   *  dedicated prefix so a later global `npm i -g` cannot prune it. */
  openclawEntry: '',
  openclawCwd: '',
  /** OpenCode (sst/opencode): one real exe, `run --format json` streams events. */
  opencodePath: '',
  opencodeCwd: '',
  /**
   * MiniMax Code CLI (npm @minimax-ai/code, command `mcode`): `mcode exec
   * --output-format stream-json` prints one JSON object per line. Its entry is
   * the package's own cli.js, so the discovered install is an npm `.cmd` shim.
   */
  mcodePath: '',
  mcodeCwd: '',
  /**
   * mcode's data root (`MINIMAX_DATA_DIR`). Empty = let it use its default
   * (`~/.minimax`), which the desktop app also reads — so a panel-driven
   * version bump can migrate the config the desktop app depends on. Pointing
   * this at a private directory keeps the two installs fully separate.
   */
  mcodeDataDir: '',
  /**
   * Hermes discovers free channels and hashed custom-provider keys on its own,
   * so its catalogue is noisy. This shortlist (patterns, `*` allowed) narrows
   * the dropdown to the channels this installation is meant to use.
   */
  hermesModels: [],
  /** Safety caps for one mcode run (`--timeout` / `--max-steps`); '' / 0 = off. */
  mcodeTimeout: '30m',
  mcodeMaxSteps: 100,
  /**
   * Kimi Code CLI（npm @moonshot-ai/kimi-code，命令 `kimi`）：无头模式固定
   * `kimi -p --stdin --output-format stream-json`，一行一个 JSON 事件；入口是
   * 包里的 dist/main.mjs，npm 装出来的是 .cmd shim。它自己的 config.toml
   * （~/.kimi-code，KIMI_CODE_HOME 可覆盖）由用户 / Kimi 自己管理，面板只读模型
   * 别名，不写它，也不读它的凭证字段。
   */
  kimiPath: '',
  kimiCwd: '',
  /** Extra directories to search (binaries) / treat as npm prefixes (packages). */
  extraSearchDirs: [],
  /** Root of the panel's private openclaw snapshots (`<root>\<version>\node_modules\...`). */
  openclawSnapshotsRoot: '',
  /** OpenClaw is a gateway product: one daemon owns the state, every turn goes
   *  through it. Cold-starting a process per message cost ~50s and fought over
   *  the state database, so the panel keeps the gateway up instead. */
  openclawGatewayPort: 18_789,
  maxHistoryChars: 12_000,
  mmxConfigPath: '',
}

/**
 * 面板的**本机配置**：`~/.dsh/ai-panel-config.json`。
 *
 * 发布包里不能带任何一台机器的路径，所以「这台机器把各家装在哪」写在这里 ——
 * 它是面板自己的文件（和 `ai-panel-personas.json` / `ai-panel-bots.json` 一起放），
 * 不进包、不进 git、也不碰任何一家的内部配置。
 * 优先级：面板配置页（rawConfig）> 本机配置 > 内置默认（空）。
 */
const LOCAL_CONFIG_FILE = () => path.join(os.homedir(), '.dsh', 'ai-panel-config.json')

function readLocalConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_CONFIG_FILE(), 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Which directory a CLI should work in: an explicit request wins, then the
 * per-CLI setting, then the shared default, then this process's own cwd.
 * The two CLIs do not have to share a directory.
 */
function resolveCwd(config, cli, raw) {
  const explicit = raw && fs.existsSync(String(raw)) ? String(raw) : undefined
  if (explicit) return explicit
  return effectiveCwd(config, cli).cwd
}

/**
 * Where OpenClaw lives.
 *
 * Its npm package directory keeps getting emptied on this machine — three times
 * within one evening, with no antivirus record and no npm run in between — which
 * took the whole panel down each time ("openclaw CLI not found"). So the panel
 * runs a private snapshot it copied itself, and the npm directories are only
 * fallbacks.
 */
function resolveOpenclawEntry(config) {
  const candidates = [
    config.openclawEntry,
    ...openclawSnapshots(config),
    process.env.APPDATA ? path.join(process.env.APPDATA, 'npm', 'node_modules', 'openclaw', 'openclaw.mjs') : '',
  ].filter(Boolean)
  // Existence of openclaw.mjs alone proves nothing: a half-copied snapshot had
  // the entry but lacked the scoped dependencies, and the gateway died with
  // ERR_MODULE_NOT_FOUND for @openclaw/fs-safe. Require the sibling package dir.
  const usable = (file) => fs.existsSync(file)
    && fs.existsSync(path.join(path.dirname(path.dirname(file)), '@openclaw', 'fs-safe', 'package.json'))
  return candidates.find(usable) ?? candidates.find((file) => fs.existsSync(file)) ?? candidates[0]
}

/**
 * Newest private snapshot first, e.g.
 * `<openclawSnapshotsRoot>\<version>\node_modules\openclaw\openclaw.mjs`
 * (a prefix-shaped copy, so the scoped dependencies resolve).
 * The root comes from configuration — the published package names no machine.
 */
function openclawSnapshots(config) {
  const root = String(config?.openclawSnapshotsRoot ?? '').trim()
  if (!root) return []
  try {
    return fs.readdirSync(root)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((version) => path.join(root, version, 'node_modules', 'openclaw', 'openclaw.mjs'))
  } catch {
    return []
  }
}

/** How each CLI is launched as its own interactive TUI inside a PTY. */
/**
 * A pty that runs JavaScript needs a REAL node.exe, not Electron's bundled one.
 * Verified 2026-12-01: Electron-as-node (`DeepSeek Harness.exe` with
 * ELECTRON_RUN_AS_NODE=1) writes NOTHING to a ConPTY — a bare `console.log`
 * probe produced 0 bytes and exit 0 — while the same script under
 * `C:\Program Files\nodejs\node.exe` printed normally. That is why pi's
 * terminal tab "connected" and then instantly exited while claude/codex
 * (own binaries) worked. Pipes are unaffected, which is why turns were fine.
 */
function nodeForPty() {
  const fromPath = String(process.env.PATH ?? '')
    .split(';')
    .map((dir) => dir.trim())
    .filter(Boolean)
    .map((dir) => path.join(dir, 'node.exe'))
    .find((file) => { try { return fs.existsSync(file) } catch { return false } })
  if (fromPath) return fromPath
  for (const file of [
    'C:\\Program Files\\nodejs\\node.exe',
    'C:\\Program Files (x86)\\nodejs\\node.exe',
  ]) {
    try { if (fs.existsSync(file)) return file } catch { /* keep looking */ }
  }
  return process.execPath
}

function ptySpecRaw(cli, config, session) {
  const base = { ...process.env }
  const vt = vectideKey()
  if (vt) base.VECTIDE_API_KEY = vt
  // 模型中心：三条通道的 key 终端也要带上。各家的 provider 段写的是 `env_key`
  // （codex: MINIMAX_GO_API_KEY / VECTIDE_API_KEY / TELEAI_API_KEY），只给对话
  // 路径注入、不给 pty 注入时，终端能起来但一发消息就报
  // `ERROR: Missing environment variable: MINIMAX_GO_API_KEY` —— 用户看到的就是
  // 「模型有问题、没法对话」。值只在 DSH 凭据库里，这里按名字取。
  if (HUB_CLIS.includes(cli)) {
    for (const provider of hubProviders(config)) {
      const value = credentialValue(provider.apiKeyEnv)
      if (value) base[provider.apiKeyEnv] = value
    }
    // 模型枢纽模式：每席用自己的 apihub 令牌（覆盖共享 LLM_ROUTER_KEY）。
    const seatTok = hubSeatToken(cli)
    if (seatTok) base[routerTokenEnv(config)] = seatTok
  }
  // Carrying the panel's session id into the TUI is what makes the terminal
  // pick up where the chat left off instead of starting a blank conversation.
  const resume = typeof session === 'string' && session.trim() ? session.trim() : ''
  if (cli === 'claude') {
    // Claude reads its provider from its own settings.json; no extra env needed.
    return { file: config.claudePath, args: resume ? ['--resume', resume] : [], env: base }
  }
  if (cli === 'pi') {
    const entry = path.join(path.dirname(config.piPath), 'node_modules', '@earendil-works',
      'pi-coding-agent', 'dist', 'bundle', 'cli.js')
    const env = { ...base, ELECTRON_RUN_AS_NODE: '1' }
    delete env.MINIMAX_API_KEY
    return { file: nodeForPty(), args: resume ? [entry, '--session-id', resume] : [entry], env }
  }
  if (cli === 'codex') {
    const env = { ...base }
    const home = codexHome(config.codexPath)
    if (home) env.CODEX_HOME = home
    const key = minimaxKey(config)
    if (key && !env.MINIMAX_API_KEY) env.MINIMAX_API_KEY = key
    // `codex resume <id>` is the TUI's own way back into a session.
    // ★ 2026-12-20：不要走 Codex 0.177 的共享 managed daemon。daemon 在 TUI
    //   退出后还会把线程保留 ~74 秒（日志实测），这期间聊天 resume 同一线程
    //   会撞 "already has an active writer"；--no-daemon 让终端进程自己持有
    //   写锁、退出即释放。终端与对话仍然指向同一个线程。
    return { file: config.codexPath, args: ['--no-daemon', ...(resume ? ['resume', resume] : [])], env }
  }
  if (cli === 'hermes') {
    return {
      file: config.hermesPath,
      args: resume ? ['--resume', resume] : [],
      env: { ...base, HERMES_HOME: config.hermesHome || base.HERMES_HOME },
    }
  }
  if (cli === 'openclaw') {
    const entry = resolveOpenclawEntry(config)
    if (!entry) return null
    return {
      file: nodeForPty(),
      args: resume ? [entry, 'tui', '--session', resume] : [entry, 'tui'],
      env: { ...base, ELECTRON_RUN_AS_NODE: '1' },
    }
  }
  if (cli === 'opencode') {
    // Its own TUI; `-s <id>` opens an existing session instead of a new one.
    return {
      file: config.opencodePath,
      args: resume ? ['-s', resume] : [],
      env: { ...base },
    }
  }
  if (cli === 'mcode') {
    // Its own TUI; `--session <id>` opens an existing session instead of a new
    // one (same id the chat turns carry, so the terminal picks the thread up).
    const env = { ...base }
    // The terminal must live in the same data root as the chat turns; otherwise
    // it would sign in / read config from the shared default directory.
    const dataDir = typeof config.mcodeDataDir === 'string' ? config.mcodeDataDir.trim() : ''
    if (dataDir) {
      env.MINIMAX_DATA_DIR = dataDir
      env.MAVIS_DATA_DIR = dataDir
    }
    const resumeArgs = resume ? ['--session', resume] : []
    // A configured entry may be the package's cli.js itself (private prefix
    // install). ConPTY cannot host a script, and resolveShim finds no `.cmd`
    // there, so hand it to the real node.exe — exactly like pi / openclaw.
    if (/\.(c|m)?js$/i.test(String(config.mcodePath ?? ''))) {
      return { file: nodeForPty(), args: [config.mcodePath, ...resumeArgs], env }
    }
    return { file: config.mcodePath, args: resumeArgs, env }
  }
  if (cli === 'kimi') {
    // 它自己的 TUI；`--session <id>` 回到对话那一轮所在的会话。模型网关的令牌
    // 按 `api_key_env`（默认 LLM_ROUTER_KEY）注入：Kimi 是枢纽第七席，优先用它自己的
    // 席位令牌（win-kimi）；还没分配席位令牌时才回落到 DSH 凭据库里的公共 router 令牌。
    const env = { ...base }
    const routerKey = hubSeatToken('kimi') || credentialValue(routerTokenEnv(config))
    if (routerKey) env[routerTokenEnv(config)] = routerKey
    const resumeArgs = resume ? ['--session', resume] : []
    if (/\.(c|m)?js$/i.test(String(config.kimiPath ?? ''))) {
      return { file: nodeForPty(), args: [config.kimiPath, ...resumeArgs], env }
    }
    return { file: config.kimiPath, args: resumeArgs, env }
  }
  return null
}

/**
 * The terminal tab must run something a ConPTY can host: a discovered install is
 * often an npm `.cmd` shim (which node-pty cannot launch), so run what the shim
 * actually runs — with a REAL node.exe, never Electron's.
 */
function ptySpec(cli, config, session) {
  const spec = ptySpecRaw(cli, config, session)
  if (!spec) return null
  const shim = resolveShim(spec.file)
  if (!shim) return spec
  if (/\.exe$/i.test(shim)) return { ...spec, file: shim }
  return { ...spec, file: nodeForPty(), args: [shim, ...spec.args] }
}

/**
 * Is the process behind a remembered child handle still there? `exitCode`
 * stays null when the child was killed from outside, so the panel would keep
 * refusing new turns with "上一轮还在跑" while nothing runs.
 */
function processAlive(pid) {
  if (!Number.isFinite(Number(pid)) || Number(pid) <= 0) return false
  try {
    process.kill(Number(pid), 0)
    return true
  } catch (error) {
    // EPERM means it exists but belongs to someone else — still alive.
    return error?.code === 'EPERM'
  }
}

/** Codex is configured against the MiniMax provider and aborts without this key. */
function minimaxKey(config) {
  if (process.env.MINIMAX_API_KEY) return process.env.MINIMAX_API_KEY
  const file = config.mmxConfigPath || path.join(os.homedir(), '.mmx', 'config.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const key = parsed.api_key ?? parsed.apiKey
    return typeof key === 'string' && key.length > 10 ? key : undefined
  } catch {
    return undefined
  }
}

/**
 * The panel's own deny list for Claude, applied with --settings so it merges
 * with (not replaces) whatever the project already configured.
 *
 * ★ Generated on this machine, never shipped: a static file full of one
 * developer's paths protects nobody else (and publishes their layout). These
 * rules are the user's own credential files under their home directory plus the
 * secret files the panel knows about inside the working directories it runs in.
 */
const GUARDRAILS_FILE = () => path.join(os.homedir(), '.dsh', 'ai-panel-guardrails.claude.json')

function guardrailRules(config) {
  const home = os.homedir()
  const rules = [
    path.join(home, '.dsh', '.credentials.yaml'),
    path.join(home, '.mmx', 'config.json'),
    path.join(home, '.openclaw', 'openclaw.json'),
    path.join(home, '.openclaw', '.env'),
  ]
  const dirs = new Set()
  for (const key of ['cwd', 'claudeCwd', 'codexCwd', 'hermesCwd', 'piCwd', 'openclawCwd', 'opencodeCwd', 'mcodeCwd', 'kimiCwd']) {
    const dir = String(config?.[key] ?? '').trim()
    if (dir && fs.existsSync(dir)) dirs.add(dir)
  }
  for (const dir of dirs) {
    rules.push(path.join(dir, 'tools', 'kb', 'kb-secret.env'))
    rules.push(path.join(dir, 'memory-db', 'db-secret.env'))
    rules.push(path.join(dir, 'memory-db', 'db-secret.env.*'))
  }
  return rules
}

export function claudeGuardrailsPath(config) {
  const explicit = String(config?.claudeGuardrails ?? '').trim()
  if (explicit) return fs.existsSync(explicit) ? explicit : ''
  const payload = {
    permissions: {
      deny: [
        ...guardrailRules(config).map((rule) => `Read(${rule})`),
        'Bash(git push:*)',
        'Bash(npm publish:*)',
      ],
    },
  }
  const text = `${JSON.stringify(payload, null, 2)}\n`
  const file = GUARDRAILS_FILE()
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return file
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text, 'utf8')
    return file
  } catch {
    return ''
  }
}

/** The vectide key lives in DSH's credential store; both CLIs need it in env. */
function vectideKey() {
  // The credential store wins on purpose: a stale VECTIDE_API_KEY left in the
  // user's environment (a DSH process started hours ago keeps its own copy)
  // answers 401 on vectide, and that is what the panel would otherwise pass on.
  try {
    const raw = fs.readFileSync(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8')
    const m = raw.match(/^\s*VECTIDE_API_KEY:\s*(\S+)\s*$/m)
    if (m && m[1].length > 10) return m[1]
  } catch { /* no store: fall through to the environment */ }
  return process.env.VECTIDE_API_KEY
}

/**
 * TeleAI (Xing4.1) key: same store, same read rule as vectide's. The four CLIs
 * that can reach it name it `TELEAI_API_KEY` in their own config (`{env:…}` in
 * opencode, `$TELEAI_API_KEY` in pi, an env reference in openclaw, `env_key` in
 * codex), so the panel only has to put it in the child's environment.
 */
function teleaiKey() {
  try {
    const raw = fs.readFileSync(path.join(os.homedir(), '.dsh', '.credentials.yaml'), 'utf8')
    const m = raw.match(/^\s*TELEAI_API_KEY:\s*(\S+)\s*$/m)
    if (m && m[1].length > 10) return m[1]
  } catch { /* no store: fall through to the environment */ }
  return process.env.TELEAI_API_KEY
}

/**
 * Which provider a codex model belongs to, from the panel's own catalogue
 * (`models.json` in CODEX_HOME). codex selects a provider globally, so a model
 * that lives on a non-default provider needs `-c model_provider=…` alongside
 * `-m`; entries may also say `web_search: "disabled"` for providers that reject
 * codex's built-in search tool. No catalogue entry ⇒ no extra flags, which is
 * exactly the old behaviour.
 */
function codexModelRoute(home, model) {
  if (!home || !model) return null
  try {
    const json = JSON.parse(fs.readFileSync(path.join(home, 'models.json'), 'utf8'))
    const entry = (json.models ?? []).find((item) => item && item.slug === model)
    if (!entry || typeof entry.provider !== 'string' || !entry.provider) return null
    return {
      provider: entry.provider,
      webSearch: typeof entry.web_search === 'string' ? entry.web_search : '',
    }
  } catch { return null }
}

/**
 * Is the OpenClaw gateway listening? `GET /healthz` answers {"ok":true} when the
 * daemon owns its state and is ready for turns.
 */
function gatewayHealthy(config) {
  const port = Number(config.openclawGatewayPort ?? 18_789)
  return new Promise((resolve) => {
    const request = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 1500 }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => {
        try { resolve(JSON.parse(body).ok === true) } catch { resolve(false) }
      })
    })
    request.on('timeout', () => { request.destroy(); resolve(false) })
    request.on('error', () => resolve(false))
  })
}

let gatewayStarting = null

/**
 * Keep the gateway up: start it detached (it must outlive this plugin and DSH
 * itself) and wait for health. Cheap when it is already running.
 */
async function ensureGateway(config, entry) {
  if (await gatewayHealthy(config)) return true
  if (!gatewayStarting) {
    gatewayStarting = (async () => {
      const port = Number(config.openclawGatewayPort ?? 18_789)
      const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      const key = minimaxKey(config)
      if (key && !env.MINIMAX_API_KEY) env.MINIMAX_API_KEY = key
      const seatTok = hubSeatToken('openclaw')
      if (seatTok) env[routerTokenEnv(config)] = seatTok
      let spawned = null
      // A detached daemon with no stdio at all behaves differently from one with a
      // pipe, so give it a log file: same thing the CLI does, and the file is how
      // a stuck start gets diagnosed later.
      const gatewayLog = path.join(os.homedir(), '.openclaw', 'tmp', 'ai-panel-gateway.log')
      try { fs.mkdirSync(path.dirname(gatewayLog), { recursive: true }) } catch { /* exists */ }
      const logFd = (() => {
        try { return fs.openSync(gatewayLog, 'a') } catch { return -1 }
      })()
      const stdio = logFd >= 0 ? ['ignore', logFd, logFd] : 'ignore'
      try {
        spawned = spawn(process.execPath, [entry, 'gateway', '--port', String(port)], {
          cwd: fs.existsSync(config.openclawCwd) ? config.openclawCwd : os.homedir(),
          env, windowsHide: true, stdio, detached: true,
        })
        spawned.unref()
      } catch { /* reported as "not ready" below */ }
      for (let attempt = 0; attempt < 45; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        if (await gatewayHealthy(config)) return true
      }
      // A gateway that never became healthy would keep fighting the state lease
      // with whatever runs next, so take it down rather than leave it half-up.
      if (spawned) killTree(spawned)
      return false
    })().finally(() => { gatewayStarting = null })
  }
  return gatewayStarting
}

function readBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) } catch (error) { reject(error) }
    })
    req.on('error', reject)
  })
}

/** Decode a `data:image/...;base64,` URL the browser sent; null when unusable. */
function parseImageData(value) {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(value ?? '').trim())
  if (!match) return null
  const mediaType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1]
  let buffer
  try { buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64') } catch { return null }
  if (!buffer.length || buffer.length > 4_000_000) return null
  return { mediaType, buffer }
}

const IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

/**
 * Kill the CLI and everything it spawned. On Windows `child.kill()` only ends
 * the wrapper; the grandchildren keep running and keep codex's thread lock
 * alive ("already has an active writer" on the next resume).
 */
function killTree(child) {
  if (!child || child.killed || !child.pid) return
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }
  } catch {
    try { child.kill('SIGKILL') } catch { /* already gone */ }
  }
}

/**
 * Every CLI run this plugin started, and which CLI is busy right now.
 *
 * Two things go wrong without these: a second run for the same CLI collides
 * with the first (codex: "already has an active writer"; openclaw: "Another
 * OpenClaw process is using your data"), and reloading the plugin used to leave
 * the old children running forever — still holding that lock — because the
 * request handler and its watchdog were torn down but the process was not.
 */
const LIVE_CHILDREN = new Set()
const BUSY_CLI = new Map()
/**
 * Which working directory each MiniMax Code session was created under.
 *
 * mcode validates a resumed session against `--cwd` and kills the whole turn
 * ("Session workspace does not match --cwd: mvs_…") when the directory changed,
 * and it refuses an archived session just as hard. The panel stores the session
 * id per thread, so it has to know where that session was born before it passes
 * `--session`. Kept in memory only: a session from before a restart simply
 * takes the "it refused, start fresh" path in the chat route.
 */
const MCODE_SESSION_CWD = new Map()
/** codex 的每条会话是用哪条通道开的；换通道时不能 resume，只能新开。 */
const CODEX_SESSION_PROVIDER = new Map()
const MCODE_STALE_SESSION = /Session workspace does not match --cwd|Session is archived|Sub-agent Sessions are internal|Session not found/i
/** mcode compares resolved paths, case-insensitively on Windows. */
function samePath(left, right) {
  const a = path.resolve(String(left ?? ''))
  const b = path.resolve(String(right ?? ''))
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}
function rememberMcodeSession(id, cwd) {
  const value = String(id ?? '').trim()
  if (!value) return
  MCODE_SESSION_CWD.delete(value)
  MCODE_SESSION_CWD.set(value, String(cwd ?? ''))
  while (MCODE_SESSION_CWD.size > 400) MCODE_SESSION_CWD.delete(MCODE_SESSION_CWD.keys().next().value)
}
/**
 * Which memory backends each agent already brings. The panel must NOT invent a
 * second memory: every CLI here ships its own (an MCP memory server, a
 * database, a knowledge graph), so the panel only reports what is there and
 * leaves the writing to the agent.
 */
function memorySources(cli, config) {
  const found = []
  const looksLikeMemory = (name, command) => {
    const text = String(`${name ?? ''} ${command ?? ''}`).toLowerCase()
    return text.includes('memory') || text.includes('记忆') || text.includes('remember') || text.includes('memory-db')
  }
  if (cli === 'claude') {
    for (const file of [path.join(os.homedir(), '.claude.json'), path.join(os.homedir(), '.claude', 'settings.json')]) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
        for (const [name, server] of Object.entries(parsed.mcpServers ?? {})) {
          if (looksLikeMemory(name, server?.command)) found.push(`MCP ${name}`)
        }
      } catch { /* missing */ }
    }
  }
  if (cli === 'codex') {
    const home = codexHome(config.codexPath)
    try {
      const toml = fs.readFileSync(path.join(home, 'config.toml'), 'utf8')
      for (const line of toml.split('\n')) {
        const hit = /^\[mcp_servers\.([^\]]+)\]/.exec(line.trim())
        if (hit && looksLikeMemory(hit[1])) found.push(`MCP ${hit[1]}`)
      }
    } catch { /* missing */ }
  }
  if (cli === 'opencode') {
    try {
      const raw = fs.readFileSync(path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      for (const name of Object.keys(JSON.parse(raw).mcp ?? {})) {
        if (looksLikeMemory(name)) found.push(`MCP ${name}`)
      }
    } catch { /* missing */ }
  }
  if (cli === 'hermes') {
    const root = config.hermesHome
      || path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'hermes')
    try {
      const yaml = fs.readFileSync(path.join(root, 'config.yaml'), 'utf8')
      const db = /memory:\s*\n[\s\S]*?database:\s*(\S+)/m.exec(yaml)?.[1]
      if (db) found.push(`内置记忆库 ${db}`)
    } catch { /* missing */ }
  }
  // File-based memory: several agents keep a memory/ folder or a MEMORY.md in
  // their working directory instead of (or besides) an MCP server.
  const cwd = resolveCwd(config, cli, '')
  for (const entry of ['memory', 'MEMORY.md', 'SOUL.md']) {
    const candidate = path.join(cwd, entry)
    try {
      if (fs.existsSync(candidate)) found.push(`目录 ${entry}`)
    } catch { /* missing */ }
  }
  // ★ pi / opencode 的记忆是「工作目录里的说明 + 一个小 CLI/技能」，直连同一个
  //   MariaDB（地址写在它们自己的配置/说明里）。这里**只读**它们的配置与说明来找
  //   「连的是哪个库」——绝不改它们的任何文件，也不替它们猜地址。
  const memoryDb = (() => {
    if (cli === 'opencode') {
      for (const rel of ['.opencode/memory/config.json', '.opencode/memory.json']) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(cwd, rel), 'utf8'))
          const host = parsed.host || parsed.hostname || ''
          const port = parsed.port || ''
          const db = parsed.database || parsed.db || parsed.databaseName
          if (!host && !db) continue
          return `${host}${port ? `:${port}` : ''}${db ? `/${db}` : ''}`
        } catch { /* try next */ }
      }
      return null
    }
    if (cli === 'pi') {
      for (const rel of ['README.md', 'AGENTS.md', '.pi/AGENTS.md', '04-脚本/memory/README.md']) {
        try {
          const text = fs.readFileSync(path.join(cwd, rel), 'utf8')
          const endpoint = /(\d+\.\d+\.\d+\.\d+):(\d+)/.exec(text)
          const db = /库\s*`?([a-z0-9_]+)`?/i.exec(text)?.[1]
          if (endpoint) return `${endpoint[1]}:${endpoint[2]}${db ? `/${db}` : ''}`
        } catch { /* try next */ }
      }
      return null
    }
    if (cli === 'codex') {
      try {
        const text = fs.readFileSync(path.join(cwd, 'memory', 'README.md'), 'utf8')
        const db = /(win_[a-z0-9_]+)/i.exec(text)?.[1]
        const endpoint = /(\d+\.\d+\.\d+\.\d+):(\d+)/.exec(text)
        if (db) return `${endpoint ? `${endpoint[1]}:${endpoint[2]}` : 'MariaDB'}/${db}`
      } catch { /* missing */ }
    }
    return null
  })()
  if (memoryDb) found.push(`记忆库 ${memoryDb}`)
  for (const rel of ['04-脚本/memory', '.opencode/skill/memory']) {
    try {
      if (fs.existsSync(path.join(cwd, rel))) found.push(`技能 ${rel.split('/').pop()}`)
    } catch { /* missing */ }
  }
  return found
}

/** cli -> running child that accepts a mid-turn message (claude stdin / pi rpc). */
const STEERABLE = new Map()

/**
 * L2「bot 能主动」: scheduled turns. A job is {id, cli, prompt, everyMinutes,
 * enabled, nextAt, lastRunAt, lastResult}. The ticker calls the panel's own
 * /chat endpoint (captured port), so a scheduled run goes through exactly the
 * same code path as a typed one — no second implementation to drift.
 */
const BOT_JOBS = new Map()
const BOT_INBOX = []          // newest first, capped
/** Deleted job ids: a merge-save would otherwise resurrect them from disk. */
const BOT_REMOVED = new Set()
/**
 * Scheduled-run tokens whose caller already gave up (5-minute cap). A late
 * spawn must check this and never occupy the seat for a job that is gone.
 */
const BOT_ABORTED = new Set()
let SELF_PORT = null          // learned from the first incoming request
let BOT_TICKER = null
let BOT_TICKS = 0             // diagnostic: how many times the ticker has fired

/**
 * L3「人格与记忆」。每个 bot 一份 persona（角色设定）与一份长期记忆，存在
 * ~/.dsh/ai-panel-personas.json 里；两者都会在**每次请求的提示词前面**注入一段
 * 紧凑的块 —— 这是唯一对所有 CLI 都成立的注入方式（claude 另有
 * --append-system-prompt，但 pi/opencode/codex 没有等价开关）。
 */
const PERSONA_FILE = () => path.join(os.homedir(), '.dsh', 'ai-panel-personas.json')
const PERSONA = new Map()      // cli -> {name, text, memory}

function loadPersonas() {
  try {
    const raw = JSON.parse(fs.readFileSync(PERSONA_FILE(), 'utf8'))
    for (const [cli, value] of Object.entries(raw ?? {})) {
      if (value && typeof value === 'object') PERSONA.set(cli, value)
    }
  } catch { /* first run */ }
}

function savePersonas() {
  try {
    fs.mkdirSync(path.dirname(PERSONA_FILE()), { recursive: true })
    fs.writeFileSync(PERSONA_FILE(), JSON.stringify(Object.fromEntries(PERSONA), null, 2), 'utf8')
  } catch { /* keep running in memory */ }
}

/**
 * The block prepended to every prompt.
 * ★ 记忆**不是面板发明的**：每个 agent 本来就有自己的记忆库（MCP 记忆服务、
 * 数据库、知识图谱）。面板只做两件：提醒它「你有记忆，该查就查、该记就记」，
 * 以及补一句用户写的角色/偏好。面板侧不再维护第二套记忆。
 */
function personaBlock(cli, config) {
  const parts = []
  const sources = memorySources(cli, config)
  if (sources.length) {
    parts.push(`【记忆】你自带长期记忆（${sources.join('、')}）：需要过往结论时先去查，学到重要结论时写回去；不要把记忆重复抄进回答。`)
  }
  const value = PERSONA.get(cli)
  if (value?.name) parts.push(`【角色】你在这个面板里叫「${value.name}」。`)
  if (value?.text) parts.push(`【设定】\n${String(value.text).slice(0, 1200)}`)
  if (value?.memory) parts.push(`【面板补充】\n${String(value.memory).slice(-1200)}`)
  if (!parts.length) return ''
  return `${parts.join('\n\n')}\n\n---\n\n`
}

function withPersona(cli, prompt, config) {
  const block = personaBlock(cli, config)
  return block ? `${block}${prompt}` : prompt
}

/**
 * OpenUI 卡片回答（2026-12-16 试点）：面板里发 `/openui 问题` 时，服务端在这条提示词
 * 前面接上**官方的 openui-lang 系统提示**（static/openui-prompt.txt = 用
 * @openuidev/lang-core 的 generateSystemPrompt 对 openuiChatLibrary 原样生成），
 * 模型据此只回 OpenUI Lang；面板前端再把 Lang 交给官方 browser-bundle 渲染成卡片。
 * ★ 提示词是照「系统提示」写的，这里只能当用户消息前缀塞进去 —— CLI 自己还有一层
 *   系统提示，实测模型仍会照做（输出纯 Lang 或包一层 ```openui 围栏，前端两种都认）。
 * ★ hermes 的 `-q 提示词` 与 openclaw 的 `-m 提示词` 把提示词放命令行参数里，Windows
 *   命令行上限 32767 字符，47KB 的官方提示放不下 ⇒ 这两家这一轮直接拒绝并说清楚。
 */
const OPENUI_ARGV_LIMIT_CLIS = new Set(['hermes', 'openclaw'])
let OPENUI_PROMPT_CACHED = null
function openuiPromptText() {
  if (OPENUI_PROMPT_CACHED !== null) return OPENUI_PROMPT_CACHED
  try {
    OPENUI_PROMPT_CACHED = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'static', 'openui-prompt.txt'), 'utf8')
  } catch { OPENUI_PROMPT_CACHED = '' }
  return OPENUI_PROMPT_CACHED
}
function withOpenUI(prompt) {
  const sys = openuiPromptText()
  const tail = '## 本次回答\n严格遵守上面 openui-lang 的全部规则：你的**最终回复必须只包含 openui-lang 代码**（不要 markdown 围栏、不要解释文字、不要附加说明）。用一张卡片回答下面的问题。\n\n用户的问题：'
  if (!sys) return `【OpenUI 卡片回答】本轮请用 OpenUI Lang（openui-lang）回答，只输出 openui-lang 代码，不要 markdown 围栏、不要解释。\n\n${tail}${prompt}`
  return `${sys}\n\n---\n\n${tail}${prompt}`
}

/** Learn the port we are served on — the bot scheduler calls our own /chat. */function learnPort(req) {
  const match = /:(\d+)$/.exec(String(req.headers?.host ?? ''))
  if (match) SELF_PORT = match[1]
  return SELF_PORT
}

function botsFile() {
  return path.join(os.homedir(), '.dsh', 'ai-panel-bots.json')
}

function loadBotJobs() {
  try {
    const raw = JSON.parse(fs.readFileSync(botsFile(), 'utf8'))
    for (const id of raw.removed ?? []) BOT_REMOVED.add(id)
    for (const job of raw.jobs ?? []) {
      if (BOT_REMOVED.has(job.id)) continue
      // ★ Never clobber an object that is live in memory: a running job keeps
      // its `running` flag and last mtime on that instance, and replacing it
      // mid-flight silently drops the result we just computed.
      if (!BOT_JOBS.has(job.id)) BOT_JOBS.set(job.id, job)
    }
    if (!BOT_INBOX.length) {
      for (const item of raw.inbox ?? []) BOT_INBOX.push(item)
    }
  } catch { /* first run */ }
}

function saveBotJobs() {
  try {
    fs.mkdirSync(path.dirname(botsFile()), { recursive: true })
    // Merge instead of overwrite: an older plugin instance whose scheduler
    // outlived a reload would otherwise write its own stale view and erase the
    // jobs the current instance just created.
    let onDisk = { jobs: [], inbox: [] }
    try { onDisk = JSON.parse(fs.readFileSync(botsFile(), 'utf8')) } catch { /* first write */ }
    const merged = new Map()
    for (const job of onDisk.jobs ?? []) {
      if (BOT_REMOVED.has(job.id)) continue
      merged.set(job.id, job)
    }
    for (const job of BOT_JOBS.values()) merged.set(job.id, job)
    const inbox = [...BOT_INBOX, ...(onDisk.inbox ?? [])]
      .filter((item, index, all) => all.findIndex((other) => other.id === item.id && other.at === item.at) === index)
      .slice(0, 20)
    fs.writeFileSync(botsFile(), JSON.stringify({
      jobs: [...merged.values()],
      inbox,
      removed: [...BOT_REMOVED].slice(-100),
    }, null, 2), 'utf8')
    for (const job of onDisk.jobs ?? []) {
      if (BOT_REMOVED.has(job.id)) continue
      if (!BOT_JOBS.has(job.id)) BOT_JOBS.set(job.id, job)
    }
  } catch { /* disk full / permissions: keep running in memory */ }
}

/** Newest mtime under a path (a file, or the top level of a directory). */
function newestMtime(target) {
  try {
    const stat = fs.statSync(target)
    if (stat.isFile()) return stat.mtimeMs
    let newest = stat.mtimeMs
    for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
      try {
        const child = fs.statSync(path.join(target, entry.name))
        if (child.mtimeMs > newest) newest = child.mtimeMs
      } catch { /* vanished between listing and stat */ }
    }
    return newest
  } catch {
    return null
  }
}

/**
 * A scheduled turn has nobody to answer approval prompts, so it must run with
 * the "full permission" equivalent of whichever CLI it is: claude spells it
 * bypassPermissions, codex/opencode/mcode take 'full', pi only has project trust.
 */
function botPermission(cli) {
  if (cli === 'claude') return 'bypassPermissions'
  if (cli === 'pi') return 'trust'
  return 'full'
}

/** Kill the child that belongs to one scheduled run (never a human turn on the same seat). */
function stopBotRun(cli, token) {
  const child = BUSY_CLI.get(cli)
  if (child && child.panelRunToken === token) {
    try { killTree(child) } catch { /* already gone */ }
  }
}

/** One scheduled turn, run through the plugin's own /chat endpoint. */
async function runBotJob(job) {
  if (!SELF_PORT) return
  const busy = BUSY_CLI.get(job.cli)
  // Never fight a human turn: postpone instead of queueing behind it.
  if (busy && busy.exitCode === null) {
    job.nextAt = Date.now() + 5 * 60_000
    return
  }
  job.running = true
  const startedAt = Date.now()
  let text = ''
  let error = ''
  // ★ 2026-12-28：到点必须真正停掉这一轮。以前只 abort 了自己的 fetch，
  //   而面板「浏览器断开不杀 CLI」——子进程继续跑还占着 BUSY_CLI，人再用这一席
  //   就被「上一轮还在跑」挡住。现在带上 runToken：服务端按令牌杀对应子进程，
  //   并且迟到的 spawn 也会看到已取消令牌而直接退出，不占席位。
  const runToken = randomUUID()
  let timedOut = false
  // A scheduled turn has nobody watching: cap it, or a wedged CLI keeps the job
  // "running" forever and the bot silently stops doing anything at all.
  const controller = new AbortController()
  const cap = setTimeout(() => {
    timedOut = true
    BOT_ABORTED.add(runToken)
    const forget = setTimeout(() => BOT_ABORTED.delete(runToken), 10 * 60_000)
    if (typeof forget.unref === 'function') forget.unref()
    controller.abort()
    stopBotRun(job.cli, runToken)
  }, 5 * 60_000)
  try {
    const response = await fetch(`http://127.0.0.1:${SELF_PORT}/dsh-ai-panel/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cli: job.cli, prompt: job.prompt, permission: botPermission(job.cli), runToken }),
      signal: controller.signal,
    })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const line = frame.split('\n').find((entry) => entry.startsWith('data: '))
        if (!line) continue
        let event
        try { event = JSON.parse(line.slice(6)) } catch { continue }
        if (event.kind === 'text') text += event.text
        if (event.kind === 'error') error = String(event.text || '').slice(0, 200)
      }
    }
  } catch (caught) {
    error = timedOut ? '定时任务超过 5 分钟，已停止这一轮' : String((caught && caught.message) || caught)
  } finally {
    clearTimeout(cap)
    job.running = false
    if (timedOut) stopBotRun(job.cli, runToken)
  }
  job.lastRunAt = Date.now()
  job.lastMs = Date.now() - startedAt
  job.lastResult = (text || error || '（没有输出）').slice(0, 600)
  job.nextAt = Date.now() + Math.max(5, Number(job.everyMinutes) || 60) * 60_000
  // A watch job must not fire again for the same change it just handled.
  if (job.watchPath) job.lastMtime = newestMtime(job.watchPath)
  BOT_INBOX.unshift({
    id: job.id,
    cli: job.cli,
    at: job.lastRunAt,
    ms: job.lastMs,
    error: error || null,
    text: job.lastResult,
  })
  BOT_INBOX.splice(40)
  saveBotJobs()
}

function startBotTicker(log) {
  if (BOT_TICKER) return
  BOT_TICKER = setInterval(() => {
    const now = Date.now()
    BOT_TICKS += 1
    for (const job of BOT_JOBS.values()) {
      if (!job.enabled || job.running) continue
      // Watch jobs fire on change (with a cooldown); timed jobs fire on schedule.
      if (job.watchPath) {
        const changed = (() => {
          const current = newestMtime(job.watchPath)
          if (current === null) return false
          if (!job.lastMtime) { job.lastMtime = current; saveBotJobs(); return false }
          return current > job.lastMtime
        })()
        // Watch jobs react quickly: a fixed 2-minute cooldown, not the scheduled
        // interval — otherwise a single edit is ignored for half an hour.
        const cooled = !job.lastRunAt || now - job.lastRunAt > 120_000
        if (changed && cooled) void runBotJob(job).catch((error) => log?.(`bot watch ${job.id} failed: ${error.message}`))
        continue
      }
      if (!job.nextAt || job.nextAt > now) continue
      void runBotJob(job).catch((error) => log?.(`bot job ${job.id} failed: ${error.message}`))
    }
  }, 30_000)
  BOT_TICKER.unref?.()
}

/**
 * Per-agent "bot" bookkeeping: how many turns today, when it last worked, and
 * how the last one ended. This is what turns six CLIs into six bots you can see
 * at a glance — a bot that has been idle for a day reads differently from one
 * that just answered.
 */
const BOT_STATS = new Map()
function botStat(cli) {
  const today = new Date().toISOString().slice(0, 10)
  let stat = BOT_STATS.get(cli)
  if (!stat || stat.day !== today) {
    stat = { day: today, turns: 0, lastAt: null, lastMs: null, lastError: null }
    BOT_STATS.set(cli, stat)
  }
  return stat
}

/**
 * Approval bridge. Claude Code asks "may I run this?" through an MCP tool
 * (`--permission-prompt-tool`), not through stdout, so the panel hosts that
 * tool itself: the tool call arrives over /dsh-ai-panel/mcp, the panel renders
 * a card, and the human's click resolves the hung tool call.
 *   APPROVAL_TURNS: turnId -> { cli, send }  (which stream to push the card to)
 *   APPROVAL_CALLS: approvalId -> { resolve, turnId } (the blocked MCP call)
 */
const APPROVAL_TURNS = new Map()
const APPROVAL_CALLS = new Map()
/**
 * 「全部允许」只放行当前这条 Claude 原生会话：sessionId -> 在本进程内免审批。
 * 不落盘、不写任何 CLI 配置；新会话是新的 id，DSH/插件重启 Set 也会清空。
 */
const AUTO_ALLOW_CLAUDE_SESSIONS = new Set()
/** Nobody watching / user away: deny rather than leave the CLI hanging forever. */
const APPROVAL_TIMEOUT_MS = 120000

function markApprovalAllowAll(turnId) {
  const turn = APPROVAL_TURNS.get(turnId)
  if (!turn) return
  turn.allowAll = true
  if (turn.sessionId) AUTO_ALLOW_CLAUDE_SESSIONS.add(turn.sessionId)
  // 同一轮可能并行挂着多个待审批调用：全部允许要连它们一起放行，不能只点开一个。
  for (const [otherId, other] of APPROVAL_CALLS) {
    if (other.turnId !== turnId) continue
    APPROVAL_CALLS.delete(otherId)
    clearTimeout(other.timer)
    other.autoApproved = true
    other.resolve(true)
  }
}

/**
 * 回答一个挂起的审批。decision: true / 'allow' 仅本次，'allow_all' 本会话后续
 * 自动允许，其余一律按拒绝。返回是否找到一个仍在等待的审批。
 */
function resolveApproval(id, decision) {
  const call = APPROVAL_CALLS.get(id)
  if (!call) return false
  const allow = decision === true || decision === 'allow' || decision === 'allow_all'
  APPROVAL_CALLS.delete(id)
  clearTimeout(call.timer)
  if (decision === 'allow_all') markApprovalAllowAll(call.turnId)
  call.resolve(allow)
  return true
}

/** What the card leads with: the actual file / command being asked about. */
function describeApproval(toolName, input) {
  const tool = String(toolName || 'tool')
  const value = input && typeof input === 'object' ? input : {}
  const file = value.file_path || value.path || value.notebook_path
  if (file) return `${tool} · ${file}`
  if (value.command) return `${tool} · ${String(value.command).slice(0, 200)}`
  if (value.url) return `${tool} · ${String(value.url).slice(0, 200)}`
  try {
    const json = JSON.stringify(value)
    return json && json !== '{}' ? `${tool} · ${json.slice(0, 200)}` : tool
  } catch {
    return tool
  }
}

/**
 * Claude Code only asks a question when there is something to ask: it routes
 * "may I?" through an MCP tool named by --permission-prompt-tool. Point that at
 * our own loopback endpoint, carrying the turn id so the answer reaches the
 * right stream. Returns null when the panel's own address is not loopback —
 * in that case the turn simply keeps the old behaviour (refuse silently).
 */
function approvalMcpSetup(turnId, req) {
  const host = String(req.headers?.host || '')
  const port = /:(\d+)$/.exec(host)?.[1]
  if (!port) return null
  const url = `http://127.0.0.1:${port}/dsh-ai-panel/mcp?turn=${encodeURIComponent(turnId)}`
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ai-panel-mcp-'))
  const file = path.join(dir, 'mcp.json')
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { dshpanel: { type: 'http', url } } }), 'utf8')
  return {
    dir,
    args: ['--mcp-config', file, '--permission-prompt-tool', 'mcp__dshpanel__approval_prompt'],
  }
}

/**
 * Some CLI refusals are really "another copy of me is running". Codex locks its
 * thread store, openclaw locks its state database; both print a raw English
 * sentence that reads like a bug in the panel. Restate them as what happened,
 * and say what to do about it.
 */
export function friendlyCliFailure(text) {
  const raw = String(text ?? '')
  if (/already has an active writer|thread-store conflict/i.test(raw)) {
    return '这个 Codex 会话正被另一个 Codex 客户端占用（多半是开着的终端页签，或外部终端里的 codex resume）。请先退出那个终端/等它这一轮结束再重试；对话记录都还在同一个会话里，不会另开新会话。'
  }
  if (/Another OpenClaw process is using your data/i.test(raw)) {
    return 'openclaw 的数据目录正被另一个 openclaw 进程占着——它的状态库同一时间只允许一个进程用。多半是上一轮还没真正退出：等它结束再发，或到任务管理器里结束残留的 openclaw（DeepSeek Harness.exe）进程。'
  }
  if (MCODE_STALE_SESSION.test(raw)) {
    return 'MiniMax Code 这条会话已经接不上了（会话不存在、工作目录换过，或它把这条会话归档了）。面板已清掉这条会话的记录，再发一次就会新开一条——面板里的历史都在。'
  }
  const kimiMissingModel = /Model "([^"]+)" is not configured in config\.toml/i.exec(raw)
  if (kimiMissingModel) {
    return `Kimi Code 找不到模型「${kimiMissingModel[1]}」：它只认自己 config.toml 里声明过的模型别名。请在面板换一个模型，或在 ~/.kimi-code/config.toml 的 [models."…"] 里先声明它。`
  }
  if (/Session "[^"]+" not found/i.test(raw)) {
    return 'Kimi Code 这条会话已经接不上了（会话不存在，可能被清理或换了数据目录）。面板已清掉这条记录，再发一次就会新开一条——面板里的历史都在。'
  }
  return ''
}

function killAllChildren() {
  for (const child of LIVE_CHILDREN) killTree(child)
  LIVE_CHILDREN.clear()
  BUSY_CLI.clear()
}

/** Cap a payload so one huge edit cannot blow up the stream. */
function clipText(value, limit = 12000) {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断 ${text.length - limit} 字符）` : text
}

/**
 * mcode's `exec --output-format stream-json`: one JSON object per line, every
 * line carrying schemaVersion / sequence / runId / sessionId / turnId / type.
 *
 * Measured shape (0.8.2): exec.started → session.started | session.resumed →
 * turn.started → item.started / item.updated / item.completed (item.type is
 * agent_message, reasoning, tool_call, …) → turn.completed (usage) →
 * exec.completed (result, same shape as `--output-format json`).
 *
 * ★ Everything is dispatched on `type` / `item.type` only: an unknown type is
 *   ignored, never thrown on.
 * ★ The answer comes from `item.completed`'s `item.content`. The
 *   `contentDelta` of `item.started` / `item.updated` is only kept as a
 *   fallback for a message that never completed — emitting both would print
 *   the same sentence twice in the bubble.
 * ★ `exec.completed` is the end of the run; the caller treats it as "the CLI
 *   reported a result" (the exit code is still checked separately).
 *
 * @param send       panel event sink (`{kind, ...}`), same contract as the chat route
 * @param sendSession called with the session id (`mvs_…`) the run belongs to
 */
function failureDetail(value) {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  return String(value.message ?? value.kind ?? value.type ?? value.reason ?? '').trim()
}

/**
 * ★ 2026-12-27: `openclaw agent --json` 的故障可能仍带 payloads 文本。
 * 退出码通常非 0，但不能只靠它：同时认顶层 ok:false/error、meta.error、
 * meta.aborted 和明确的失败 stopReason，避免把失败轮最后一段文字铺成正常答复。
 * 返回空串表示没有发现失败标记。
 */
export function openclawTurnFailure(payload) {
  if (!payload || typeof payload !== 'object') return ''
  const turn = payload.result && typeof payload.result === 'object' ? payload.result : payload
  const meta = turn.meta && typeof turn.meta === 'object' ? turn.meta : {}
  const badState = (value) => typeof value === 'string'
    && ['error', 'failed', 'failure', 'timeout', 'timed_out', 'aborted', 'cancelled', 'in_flight'].includes(value.toLowerCase())
  if (payload.ok === false || payload.error) {
    const detail = failureDetail(payload.error)
    return `OpenClaw 这一轮没有成功${detail ? `：${detail}` : ''}`
  }
  if (badState(payload.status)) return `OpenClaw 本轮状态为 ${payload.status}，没有正常完成`
  if (badState(turn.status)) return `OpenClaw 本轮状态为 ${turn.status}，没有正常完成`
  if (meta.aborted === true) return 'OpenClaw 这一轮在中途被中止，没有给出完整答复'
  if (meta.error) {
    const detail = failureDetail(meta.error)
    return `OpenClaw 报告本轮未成功${detail ? `：${detail}` : ''}`
  }
  const stop = meta.stopReason ?? meta.agentMeta?.stopReason
  if (typeof stop === 'string' && ['error', 'aborted', 'length', 'timeout', 'cancelled'].includes(stop.toLowerCase())) {
    return `OpenClaw 本轮没有正常结束（stopReason: ${stop}）`
  }
  return ''
}

/**
 * ★ 2026-12-27: 一次运行收尾时，共用保护层是否应把已展示的正文判为半成品。
 * Claude/Codex/Pi/mcode/Kimi 有明确的正常终结信号，不能只看退出码；另外三席
 * 以 EOF 为完成，失败由非零退出、解析错误或载荷错误标记。Kimi 的
 * `session.resume_hint`（或 kimiParser.succeeded）才算正常收尾。纯函数便于回归。
 */
export function shouldQuarantineReply({ cli, code, sawResult = false, completedNormally = false, payloadFailure = '' }) {
  if (payloadFailure) return true
  if (code !== 0 && !sawResult) return true
  return ['claude', 'codex', 'pi', 'mcode', 'kimi'].includes(cli) && !completedNormally
}

/** ★ 2026-12-27: Pi message_end 的错误判定（errorMessage 或异常 stopReason）。 */
export function piMessageFailure(message) {
  const stopReason = String(message?.stopReason ?? '')
  const rawError = message?.errorMessage
  if (rawError !== undefined && rawError !== null && String(rawError).trim()) return String(rawError).slice(0, 400)
  if (stopReason === 'length') return 'Pi 达到输出长度上限，回复被截断'
  if (stopReason === 'error' || stopReason === 'aborted') return `Pi 这一轮未正常结束（stopReason: ${stopReason}）`
  return ''
}

export function createMcodeParser(send, sendSession = () => {}) {
  /** item id -> { type, body }: streamed deltas, used only when nothing completed. */
  const streamed = new Map()
  /** Tool cards already emitted (a tool item reports started *and* completed). */
  const toolsSent = new Set()
  let sentText = false
  let finished = false
  let succeeded = false

  const emitText = (value) => {
    const body = String(value ?? '')
    if (!body) return
    sentText = true
    send({ kind: 'text', text: body })
  }
  const emitThinking = (value) => {
    const body = String(value ?? '')
    if (body) send({ kind: 'thinking', text: body.slice(0, 4000) })
  }
  /** What a tool card leads with: the command / file / description it was given. */
  const detailOf = (input) => {
    if (!input || typeof input !== 'object') return ''
    const pick = input.command ?? input.filePath ?? input.file_path ?? input.path
      ?? input.pattern ?? input.url ?? input.description ?? input.code
    return String(pick ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  }
  const emitTool = (item) => {
    const id = String(item.id ?? '')
    if (id && toolsSent.has(id)) return
    if (id) toolsSent.add(id)
    const call = item.toolCall && typeof item.toolCall === 'object' ? item.toolCall : {}
    const input = call.input ?? item.input
    let args = ''
    try { args = JSON.stringify(input ?? {}).slice(0, 6000) } catch { args = '' }
    send({
      kind: 'tool',
      name: String(call.name ?? item.name ?? item.type ?? 'tool').slice(0, 80),
      detail: detailOf(input),
      args,
    })
  }

  /**
   * One stream-json line. Returns true once `exec.completed` has been seen.
   * A line that is not JSON (or not an object) is ignored.
   */
  const line = (raw) => {
    const text = String(raw ?? '').trim()
    if (!text.startsWith('{')) return finished
    let event
    try { event = JSON.parse(text) } catch { return finished }
    if (!event || typeof event !== 'object') return finished
    if (typeof event.sessionId === 'string' && event.sessionId) sendSession(event.sessionId)
    const type = String(event.type ?? '')

    if (type === 'item.started' || type === 'item.updated' || type === 'item.completed') {
      const item = event.item && typeof event.item === 'object' ? event.item : {}
      const id = String(item.id ?? '')
      const itemType = String(item.type ?? '')
      const delta = typeof item.contentDelta === 'string' ? item.contentDelta : ''
      if (delta && id && (itemType === 'agent_message' || itemType === 'reasoning')) {
        const previous = streamed.get(id)
        streamed.set(id, { type: itemType, body: `${previous?.body ?? ''}${delta}` })
      }
      if (itemType === 'tool_call') {
        // The card waits for the arguments: mcode reports a tool as `started`
        // before its input exists (run_code arrives with an empty input and
        // fills it in on a later `item.updated`), and a card without arguments
        // says nothing. `item.completed` is the last chance, so a tool whose
        // input never showed up still gets its card.
        const id = String(item.id ?? '')
        const call = item.toolCall && typeof item.toolCall === 'object' ? item.toolCall : {}
        const input = call.input ?? item.input
        const hasInput = Boolean(input && typeof input === 'object' && Object.keys(input).length > 0)
        if (!id || !toolsSent.has(id)) {
          if (hasInput || type === 'item.completed') emitTool(item)
        }
        return finished
      }
      if (type !== 'item.completed') return finished
      const content = typeof item.content === 'string' ? item.content : ''
      const fallback = id ? streamed.get(id)?.body ?? '' : ''
      if (id) streamed.delete(id)
      if (itemType === 'agent_message') emitText(content || fallback)
      else if (itemType === 'reasoning') emitThinking(content || fallback)
      // Any other item.type (patches, todos, …) has a shape we do not know:
      // leave it out rather than guess — and never fail the turn over it.
      return finished
    }

    if (type === 'turn.completed') {
      const usage = event.usage && typeof event.usage === 'object' ? event.usage : {}
      send({
        kind: 'usage',
        usage: {
          input: usage.inputTokens ?? null,
          output: usage.outputTokens ?? null,
          cacheRead: usage.cacheReadTokens ?? null,
          cacheWrite: null,
          durationMs: event.durationMs ?? null,
        },
      })
      return finished
    }

    if (type === 'exec.completed') {
      finished = true
      const result = event.result && typeof event.result === 'object' ? event.result : {}
      succeeded = result.status === 'succeeded'
      const usage = result.usage && typeof result.usage === 'object' ? result.usage : {}
      // Verdict: an `output` body plus status === 'succeeded' (the route still
      // checks the exit code). Only fall back to `output` when no message item
      // carried the text, so a normal run never prints it twice.
      if (!sentText && typeof result.output === 'string') emitText(result.output)
      if (result.status && result.status !== 'succeeded') {
        const detail = typeof result.error === 'string' ? `：${result.error.slice(0, 300)}` : ''
        send({ kind: 'error', text: `mcode 这一轮没有成功（status: ${String(result.status)}）${detail}` })
      }
      send({
        kind: 'result',
        ok: succeeded,
        cost: null,
        turns: null,
        usage: {
          input: usage.inputTokens ?? null,
          output: usage.outputTokens ?? null,
          cacheRead: usage.cacheReadTokens ?? null,
          cacheWrite: null,
          durationMs: result.durationMs ?? null,
        },
      })
      return true
    }
    return finished
  }

  /** End of the run: a message that only ever streamed deltas still gets shown. */
  const flush = () => {
    for (const entry of streamed.values()) {
      if (entry?.type === 'agent_message') emitText(entry.body)
      else if (entry?.type === 'reasoning') emitThinking(entry.body)
    }
    streamed.clear()
  }

  return { line, flush, get finished() { return finished }, get succeeded() { return succeeded } }
}

/**
 * Kimi Code CLI（2.11.1 实测）`-p --stdin --output-format stream-json`：stdout
 * 每行一个完整 JSON 对象，不是增量 delta：
 *   {"role":"meta","type":"system.version","version":"2.11.1"}
 *   {"role":"assistant","tool_calls":[{"type":"function","id":"call_…","function":{"name":"Read","arguments":"{\"path\":\"a\"}"}}]}
 *   {"role":"tool","tool_call_id":"call_…","content":"…"}
 *   {"role":"assistant","content":"最终答复"}
 *   {"role":"meta","type":"session.resume_hint","session_id":"session_<uuid>","command":"kimi -r …"}
 * 思考过程与工具进度只写 stderr，不混进 stdout。未知 role / type 一律忽略；
 * `session.resume_hint` 是这次运行自己的「本轮结束」信号（成功才有）。
 */
export function createKimiParser(send, sendSession = () => {}) {
  let finished = false
  let succeeded = false
  const emitText = (value) => {
    const body = String(value ?? '')
    if (body) send({ kind: 'text', text: body })
  }
  const emitThinking = (value) => {
    const body = String(value ?? '')
    if (body) send({ kind: 'thinking', text: body.slice(0, 4000) })
  }
  const emitTool = (call) => {
    const fn = call?.function && typeof call.function === 'object' ? call.function : {}
    const name = String(fn.name ?? call?.name ?? 'tool').slice(0, 80)
    const rawArgs = fn.arguments ?? call?.arguments ?? ''
    let input = rawArgs
    if (typeof rawArgs === 'string') {
      const text = rawArgs.trim()
      if (text.startsWith('{') || text.startsWith('[')) { try { input = JSON.parse(text) } catch { input = rawArgs } }
    }
    let args = ''
    if (typeof input === 'string') args = input
    else { try { args = JSON.stringify(input ?? {}) } catch { args = '' } }
    const pick = input && typeof input === 'object'
      ? (input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.description ?? input.code)
      : ''
    send({
      kind: 'tool',
      name,
      detail: String(pick ?? (typeof input === 'string' ? input : '')).replace(/\s+/g, ' ').trim().slice(0, 200),
      args: args.slice(0, 6000),
    })
  }
  /** One stream-json line. Returns true once `session.resume_hint` has been seen. */
  const line = (raw) => {
    const text = String(raw ?? '').trim()
    if (!text.startsWith('{')) return finished
    let event
    try { event = JSON.parse(text) } catch { return finished }
    if (!event || typeof event !== 'object' || Array.isArray(event)) return finished
    const role = String(event.role ?? '')
    if (role === 'meta') {
      if (event.type === 'session.resume_hint') {
        if (event.session_id) sendSession(String(event.session_id))
        finished = true
        succeeded = true
        return true
      }
      return finished
    }
    if (role === 'assistant') {
      if (typeof event.content === 'string') emitText(event.content)
      else if (Array.isArray(event.content)) {
        for (const block of event.content) {
          if (!block || typeof block !== 'object') continue
          if ((block.type === 'text' || block.type === 'output_text') && typeof block.text === 'string') emitText(block.text)
          else if ((block.type === 'thinking' || block.type === 'reasoning') && (block.thinking || block.text || block.reasoning)) {
            emitThinking(block.thinking ?? block.text ?? block.reasoning)
          }
        }
      }
      // 有些 OpenAI 兼容通道把推理正文放在 reasoning_content / reasoning 字段里；
      // 它只进可折叠的「思考」，绝不当成答复正文。
      const think = event.reasoning_content ?? event.reasoning
      if (typeof think === 'string' && think.trim()) emitThinking(think)
      else if (Array.isArray(think)) emitThinking(think.map((part) => (typeof part === 'string' ? part : (part?.text ?? part?.thinking ?? ''))).join('\n'))
      if (Array.isArray(event.tool_calls)) for (const call of event.tool_calls) emitTool(call)
      return finished
    }
    // role === 'tool'（工具返回值）与其它未知 role 不进对话气泡。
    return finished
  }
  return { line, flush() {}, get finished() { return finished }, get succeeded() { return succeeded } }
}

/**
 * What this round actually changed on disk.
 *
 * Codex edits files by running shell commands (Set-Content, >, etc.), so it
 * never reports a structured patch. Asking git afterwards is the only reliable
 * way to show the user a real diff.
 */
export function collectWorkspaceChanges(cwd, sinceMs, limit = 12) {
  const git = (args) => execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 8 << 20, timeout: 8000,
  })
  let status = ''
  try { status = git(['status', '--porcelain', '--untracked-files=all']) } catch { return [] }
  const changes = []
  for (const line of status.split('\n')) {
    if (!line.trim() || changes.length >= limit) continue
    const flags = line.slice(0, 2)
    const rel = line.slice(3).trim().replace(/^"|"$/g, '')
    if (!rel) continue
    const full = path.resolve(cwd, rel)
    let stat
    try { stat = fs.statSync(full) } catch { continue }
    if (!stat.isFile() || stat.mtimeMs < sinceMs - 2000) continue
    const untracked = flags.includes('?')
    try {
      if (untracked) {
        const text = fs.readFileSync(full, 'utf8')
        changes.push({ path: full, patch: text.split('\n').slice(0, 400).map((l) => `+${l}`).join('\n') })
      } else {
        const patch = git(['diff', '--unified=3', '--', rel])
        if (patch.trim()) changes.push({ path: full, patch: clipText(patch) })
      }
    } catch { /* unreadable or binary: skip it rather than fail the round */ }
  }
  return changes
}

/**
 * 本轮产物：这一轮里 agent 在工作目录里**新写或改过**的文件（按修改时间筛）。
 * 给面板的「本轮产物」卡片用 —— agent 不必在回答里写出绝对路径，用户也能像
 * 点交付物卡片那样点开就看到。只挑白名单里的普通文件（artifacts.js 的扩展名表 /
 * 敏感名同样受管）；跳过依赖、版本库等目录；超过该类大小上限的不要。
 * 2026-12-16 用户「最想要的就是这种交付物，我可以直接点击就能看到」。
 */
// 2026-12-17 用户「怎么不相关的给了产物列表了」：只按 mtime 筛时，codex 在小说项目里跑一轮
// （18:28–18:40）把追踪底账、角色状态卡、写手提示词等内部工作文件全当成「本轮产物」发了出去
// （实测 10 条里 9 条是这类），把对话淹了。噪音口径（隐藏目录 / 状态账本 / 提示词 / 备份临时）
// 与产物抽屉的列表共用 artifacts.js 的 isNoiseArtifactDir / isNoiseArtifactFile。
export function collectTurnArtifacts(cwd, sinceMs, limit = 10) {
  const out = []
  if (!cwd || !sinceMs) return out
  const started = sinceMs - 1500
  let visited = 0
  const stack = [{ dir: cwd, depth: 0 }]
  while (stack.length && visited < 6000) {
    const { dir, depth } = stack.pop()
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      visited += 1
      if (visited > 6000) break
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < 5 && !isNoiseArtifactDir(entry.name) && !isDeniedSegment(entry.name)) {
          stack.push({ dir: full, depth: depth + 1 })
        }
        continue
      }
      if (!entry.isFile()) continue
      if (isNoiseArtifactFile(entry.name)) continue
      let stat
      try { stat = fs.statSync(full) } catch { continue }
      if (stat.mtimeMs < started) continue
      if (isDeniedName(entry.name)) continue
      const info = classifyArtifact(full)
      if (!info || stat.size > info.maxBytes || stat.size === 0) continue
      out.push({ path: full, kind: info.kind, size: stat.size, mtime: Math.round(stat.mtimeMs) })
    }
  }
  out.sort((a, b) => b.mtime - a.mtime)
  return out.slice(0, limit)
}

/** Replay past turns into one prompt (codex fallback when there is no thread to resume). */
function withHistory(prompt, history, maxChars) {
  if (!Array.isArray(history) || history.length === 0) return prompt
  const lines = []
  for (const turn of history) {
    const role = turn?.role === 'assistant' ? 'Assistant' : 'User'
    const text = String(turn?.text ?? '').trim()
    if (text) lines.push(`${role}: ${text}`)
  }
  let replay = lines.join('\n\n')
  if (replay.length > maxChars) replay = replay.slice(-maxChars)
  return `${replay}\n\nUser: ${prompt}`
}

/**
 * Directory name Claude Code uses for one project path.
 *
 * Every character that is not a letter or digit becomes '-', including CJK
 * characters: `…\work\我的项目` is stored as `--work-----`.
 * Replacing only `:` and separators silently breaks any non-ASCII path.
 */
export function claudeProjectSlug(cwd) {
  return String(cwd).replace(/[^A-Za-z0-9]/g, '-')
}

/** Read at most `bytes` from the head of a file (history titles need no more). */
function readHead(file, bytes = 64 * 1024) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(bytes)
    const read = fs.readSync(fd, buffer, 0, bytes, 0)
    return buffer.slice(0, read).toString('utf8')
  } catch {
    return ''
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* already closed */ }
  }
}

/** Turn one Claude Code transcript into panel messages. */
export function parseClaudeTranscript(text, limit = 600) {
  const messages = []
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue
    let entry
    try { entry = JSON.parse(line) } catch { continue }
    if (entry.type !== 'user' && entry.type !== 'assistant') continue
    const content = entry.message?.content
    const blocks = typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : Array.isArray(content) ? content : []
    const texts = []
    const tools = []
    for (const block of blocks) {
      if (block.type === 'text' && block.text) texts.push(block.text)
      else if (block.type === 'tool_use') {
        const detail = block.input?.command ?? block.input?.file_path ?? block.input?.pattern ?? ''
        tools.push(`${block.name ?? 'tool'}: ${String(detail).slice(0, 200)}`)
      }
    }
    const body = texts.join('\n\n').trim()
    // A user entry that only carries tool_result has nothing to show.
    if (!body && tools.length === 0) continue
    const role = entry.type === 'user' ? 'user' : 'assistant'
    const issue = role === 'assistant' && body
      ? reviewReplyText(body, { failed: entry.isApiErrorMessage === true })
      : null
    messages.push({
      role,
      text: issue ? '' : body,
      tools,
      done: true,
      ...(issue ? { replyIssue: issue } : {}),
    })
    if (messages.length >= limit) break
  }
  return messages
}

/**
 * The directory codex actually reads: it honours CODEX_HOME, and a portable
 * install keeps its config beside the executable (`<exe>/../codex-home`).
 * `~/.codex` is only a fallback — on this machine it holds no model line.
 */
export function codexHome(codexPath) {
  const candidates = []
  if (process.env.CODEX_HOME) candidates.push(process.env.CODEX_HOME)
  if (codexPath) candidates.push(path.join(path.dirname(codexPath), '..', 'codex-home'))
  candidates.push(path.join(os.homedir(), '.codex'))
  let fallback = null
  for (const dir of candidates) {
    const file = path.join(dir, 'config.toml')
    if (!fs.existsSync(file)) continue
    if (fallback === null) fallback = dir
    try {
      if (/^\s*model\s*=/m.test(fs.readFileSync(file, 'utf8'))) return dir
    } catch { /* unreadable config: keep looking */ }
  }
  return fallback ?? candidates[candidates.length - 1]
}

/**
 * 这条 codex 会话当初是开在哪条通道上的（`minimax-cn` / `vectide` / `teleai`）。
 *
 * ★ 2026-12-16 实测报错：`thread/resume failed: Cannot change this thread's model
 *   provider from "minimax-cn" to "vectide" on resume`。面板原来的 `CODEX_SESSION_PROVIDER`
 *   只是**内存里**的 Map —— DSH 一重启就空了，于是它以为「不知道通道」就直接 resume，
 *   codex 拒绝，整轮 exit 1。codex 自己的会话文件首行 `session_meta` 里就写着
 *   `model_provider`，所以这里以它为准（读不到才返回空串，退回旧行为）。
 */
const CODEX_ROLLOUT_PROVIDER = new Map()
export function codexSessionProvider(home, sessionId) {
  const id = String(sessionId ?? '').trim()
  if (!id || !home) return ''
  const cached = CODEX_ROLLOUT_PROVIDER.get(id)
  if (cached !== undefined) return cached
  let found = ''
  const file = findCodexRollout(home, id)
  if (file) {
    try {
      const head = fs.readFileSync(file, 'utf8').split('\n', 1)[0]
      const provider = JSON.parse(head)?.payload?.model_provider
      if (typeof provider === 'string') found = provider
    } catch { /* unreadable rollout */ }
  }
  CODEX_ROLLOUT_PROVIDER.set(id, found)
  return found
}

/** Locate one Codex rollout file (`sessions/YYYY/MM/DD/rollout-…-<id>.jsonl`). */
export function findCodexRollout(home, sessionId) {
  const id = String(sessionId ?? '').trim()
  if (!id || !home) return ''
  let found = ''
  let newest = -1
  const walk = (dir) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!entry.name.startsWith('rollout-') || !entry.name.endsWith('.jsonl') || !entry.name.includes(id)) continue
      try {
        const stamp = fs.statSync(full).mtimeMs
        if (stamp > newest) { newest = stamp; found = full }
      } catch { /* raced with cleanup: ignore */ }
    }
  }
  walk(path.join(home, 'sessions'))
  return found
}

/**
 * A brand-new interactive Codex terminal creates its own thread id. When the
 * panel thread had no session yet (chat never sent), adopt the rollout that
 * appeared after the PTY spawned, so the UI can follow the terminal from its
 * very first turn. Match both spawn time and cwd so an unrelated session is
 * never adopted.
 */
export function findNewCodexRollout(home, cwd, sinceMs) {
  if (!home) return ''
  const wanted = path.resolve(String(cwd ?? ''))
  const same = (value) => {
    try { return path.resolve(String(value ?? '')).toLowerCase() === wanted.toLowerCase() } catch { return false }
  }
  let found = ''
  let newest = 0
  const walk = (dir) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!entry.name.startsWith('rollout-') || !entry.name.endsWith('.jsonl')) continue
      try {
        const stat = fs.statSync(full)
        if (stat.mtimeMs < sinceMs - 1500 || stat.mtimeMs <= newest) continue
        // session_meta carries base_instructions (tens of KB), so a small
        // head would truncate the JSON and make a real rollout look invalid.
        const head = readHead(full, 512 * 1024).split('\n', 1)[0]
        const meta = JSON.parse(head)?.payload ?? {}
        if (meta.cwd && !same(meta.cwd)) continue
        const id = String(meta.session_id ?? meta.id ?? '').trim()
        const fallback = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(entry.name)?.[1] ?? ''
        if (id || fallback) { newest = stat.mtimeMs; found = id || fallback }
      } catch { /* file still being written: try next tick */ }
    }
  }
  walk(path.join(home, 'sessions'))
  return found
}

/**
 * Turn a Codex rollout into panel-shaped messages (user / assistant pairs).
 *
 * Codex writes one JSON object per line. The durable conversation is in
 * `event_msg/item_completed`: `UserMessage` carries the prompt and `AgentMessage`
 * carries each assistant text segment of that turn (several segments in one turn
 * are shown as one bubble, joined by a blank line — exactly how the live stream
 * appends them). Tool calls, reasoning, developer context and token counts are
 * deliberately skipped. Only turns with a completed assistant message surface;
 * an in-flight turn appears after its `task_complete`.
 *
 * Older panel turns replayed the whole transcript into the prompt (withHistory),
 * so their UserMessage starts with history and ends with `\n\nUser: <prompt>`.
 * We normalise that to the real prompt so it matches the bubble the UI already
 * shows and does not get duplicated on sync.
 */
export function parseCodexTranscript(text, limit = 600) {
  const messages = []
  let pendingUser = null
  let assistantText = ''
  const flush = (completed, failed = false) => {
    if (completed && assistantText.trim()) {
      if (pendingUser) messages.push(pendingUser)
      const body = assistantText.trim()
      const issue = reviewReplyText(body, { failed })
      if (issue) {
        messages.push({ role: 'assistant', text: '', done: true, replyIssue: issue })
      } else {
        messages.push({ role: 'assistant', text: body, done: true })
      }
    }
    pendingUser = null
    assistantText = ''
  }
  const partsText = (parts) => (Array.isArray(parts) ? parts : [])
    .map((part) => (typeof part === 'string' ? part : (part?.text ?? part?.Text ?? '')))
    .join('')
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let entry
    try { entry = JSON.parse(trimmed) } catch { continue }
    if (entry?.type !== 'event_msg') continue
    const payload = entry.payload ?? {}
    if (payload.type === 'task_started') { flush(false); continue }
    if (payload.type === 'task_complete') {
      // ★ task_complete 带 error 或 last_agent_message:null 时，本轮没有正常
      // 完成。即使 CLI 已经落了一条 AgentMessage，也只能作为失败提示回放，
      // 不能重新变回一条普通长回答（Codex max_output_tokens 事故的根因之一）。
      const failed = Boolean(payload.error) || payload.last_agent_message === null
      flush(true, failed)
      continue
    }
    if (payload.type !== 'item_completed') continue
    const item = payload.item ?? {}
    const raw = partsText(item.content).trim()
    if (!raw) continue
    if (item.type === 'UserMessage') {
      let body = raw
      const marker = '\n\nUser: '
      const at = body.lastIndexOf(marker)
      if (at >= 0) body = body.slice(at + marker.length).trim()
      // The panel prepends its persona / memory reminder to every outgoing
      // prompt (withPersona → `【记忆】…\n\n---\n\n<prompt>`). The chat bubble
      // shows only the user's own text, so strip that wrapper when reading the
      // rollout back; otherwise sync would think every turn is new.
      if (/^(?:【记忆】|【角色】|【设定】|【面板补充】)/.test(body)) {
        const sep = body.indexOf('\n\n---\n\n')
        if (sep >= 0) body = body.slice(sep + '\n\n---\n\n'.length).trim()
      }
      if (!body) continue
      // 一轮的正文只有在 task_complete 后才进入结果；半截回复不往 UI 里塞，
      // 否则下次轮询文本变长，会被当成另一条 assistant 消息重复追加。
      flush(false)
      pendingUser = { role: 'user', text: body, done: true }
    } else if (item.type === 'AgentMessage') {
      assistantText = assistantText ? `${assistantText}\n\n${raw}` : raw
    }
  }
  return messages.slice(-limit)
}

/** codex 现在的默认通道（`config.toml` 顶层 `model_provider`）。 */
function codexConfigProvider(home) {
  if (!home) return ''
  try {
    const text = fs.readFileSync(path.join(home, 'config.toml'), 'utf8')
    return /^\s*model_provider\s*=\s*"([^"]*)"/m.exec(text)?.[1] ?? ''
  } catch { return '' }
}

/** codex 用户级 `config.toml` 顶层的当前模型（`model=`）。 */
function codexConfigModel(home) {
  if (!home) return ''
  try {
    const text = fs.readFileSync(path.join(home, 'config.toml'), 'utf8')
    return /^\s*model\s*=\s*"([^"]*)"/m.exec(text)?.[1] ?? ''
  } catch { return '' }
}

/** Settings files Claude Code reads, highest priority first (project beats user). */
function claudeSettingsFiles(cwd) {
  const files = []
  const add = (file) => { if (file && !files.includes(file)) files.push(file) }
  if (cwd) {
    add(path.join(cwd, '.claude', 'settings.json'))
    add(path.join(cwd, '.claude', 'settings.local.json'))
  }
  add(path.join(os.homedir(), '.claude', 'settings.json'))
  return files
}

/** Every model name the CLI config mentions, in file-priority order. */
const CLAUDE_MODEL_KEYS = [
  'ANTHROPIC_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
]

/** Which model each CLI is actually configured to use, and what it could be set to. */
export function cliModels(cli, options = {}) {
  // 模型中心：除 mcode 外的六家，下拉只有同一份清单（见 model-hub.js）。
  // 各家自己的探测结果不再出现在下拉里 —— 那些免费通道 / 哈希命名正是「乱」的来源。
  if (HUB_CLIS.includes(cli)) {
    const config = options.config ?? {}
    const hub = hubOptions(config, cli)
    if (hub.length > 0) {
      const base = cliModelsLocal(cli, options)
      // 这一家自己记着的默认模型可能不在模型中心里（比如 hermes 还停在
      // `minimax-cn/MiniMax-M3.1-Flash-Preview`）。这时默认选清单第一项 ——
      // 面板会因此总是把 `--model` 传下去，避免「不选模型」时那家自己的默认
      // 已经失效（hermes 实测会报 Gateway starting: deadline）。
      const current = base.current && hub.includes(base.current) ? base.current : hub[0]
      return { ...base, current, options: hub, hub: true }
    }
  }
  return cliModelsLocal(cli, options)
}

function cliModelsLocal(cli, options = {}) {
  if (cli === 'claude') {
    // Claude Code loads the project's .claude/settings.json on top of the user
    // one, so the project file is the truth. Reading only ~/.claude/settings.json
    // showed the old provider's model and hid the one actually in use.
    const layers = []
    for (const file of claudeSettingsFiles(options.cwd)) {
      try { layers.push({ file, env: JSON.parse(fs.readFileSync(file, 'utf8')).env ?? {} }) }
      catch { /* missing or unreadable: skip this layer */ }
    }
    const winner = layers.find((layer) => layer.env.ANTHROPIC_MODEL || layer.env.ANTHROPIC_DEFAULT_SONNET_MODEL)
    const current = winner ? (winner.env.ANTHROPIC_MODEL || winner.env.ANTHROPIC_DEFAULT_SONNET_MODEL) : null
    const names = []
    for (const layer of layers) {
      for (const key of CLAUDE_MODEL_KEYS) if (layer.env[key]) names.push(layer.env[key])
    }
    return {
      cli,
      current,
      source: winner ? winner.file : '（CLI 自身默认）',
      options: [...new Set(names)],
    }
  }
  const home = codexHome(options.codexPath)
  // pi / openclaw / hermes each keep their own model catalogue, in a different
  // shape. Reading them (instead of returning an empty picker) is what lets the
  // composer offer the models that actually exist on this machine.
  if (cli === 'pi') return piModels(options.config)
  if (cli === 'openclaw') return openclawModels(options.config)
  if (cli === 'hermes') return hermesModels(options.config)
  if (cli === 'opencode') return opencodeModels(options.config)
  if (cli === 'mcode') return mcodeModels()
  if (cli === 'kimi') return kimiModels(options.config)
  const file = path.join(home, 'config.toml')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { /* defaults */ }
  const match = text.match(/^\s*model\s*=\s*"([^"]+)"/m)
  const current = match ? match[1] : null
  let catalog = []
  try {
    const json = JSON.parse(fs.readFileSync(path.join(home, 'models.json'), 'utf8'))
    catalog = (json.models ?? []).map((entry) => entry?.slug).filter(Boolean)
  } catch { /* no catalogue: fall back to the configured model */ }
  return {
    cli,
    current,
    source: file,
    options: [...new Set(catalog.length > 0 ? catalog : (current ? [current] : []))],
  }
}

/** `provider/model` patterns: exact (case-insensitive) or with `*` wildcards. */
function globMatch(pattern, name) {
  const wanted = String(pattern ?? '').trim()
  if (!wanted) return false
  if (!wanted.includes('*')) return wanted.toLowerCase() === String(name).toLowerCase()
  const rx = new RegExp(`^${wanted.split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i')
  return rx.test(String(name))
}

/**
 * pi: the catalogue lives in the agent dir (`models.json` for custom providers,
 * `models-store.json` for the providers it discovered itself), and the chosen
 * default is `defaultModel` in `settings.json`. Every entry is reported as
 * `provider/id`, the form `--model` accepts.
 */
function piModels(config) {
  // pi keeps everything under its agent directory, which defaults to
  // `~/.pi/agent` regardless of where the launcher (`pi.cmd`) lives.
  const agentDir = config?.piHome
    || path.join(os.homedir(), '.pi', 'agent')
  const names = []
  const read = (file) => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
  }
  const custom = read(path.join(agentDir, 'models.json'))
  for (const [provider, def] of Object.entries(custom?.providers ?? {})) {
    for (const model of def?.models ?? []) {
      if (model?.id) names.push(`${provider}/${model.id}`)
    }
  }
  const store = read(path.join(agentDir, 'models-store.json'))
  for (const [provider, def] of Object.entries(store ?? {})) {
    for (const model of def?.models ?? []) {
      if (model?.id) names.push(`${provider}/${model.id}`)
    }
  }
  const settings = read(path.join(agentDir, 'settings.json'))
  const current = settings?.defaultModel ?? null
  // `enabledModels` is pi's own shortlist (the `--models` scope it cycles
  // through). When it is set, that is the list the user asked for — offering
  // every provider the machine happens to know buries those three under a dozen
  // near-duplicates. Patterns may contain `*`, exactly as pi accepts them.
  const wanted = Array.isArray(settings?.enabledModels)
    ? settings.enabledModels.filter((item) => typeof item === 'string' && item.trim())
    : []
  let options = [...new Set(names)]
  if (wanted.length > 0) {
    const matches = (name) => wanted.some((pattern) => globMatch(pattern, name))
    options = options.filter(matches)
  }
  return {
    cli: 'pi',
    current,
    source: path.join(agentDir, 'settings.json'),
    options,
  }
}

/**
 * openclaw: `models.providers` in openclaw.json (plus the built-ins the CLI
 * knows) and `agents.defaults.model` as the current one. Models are `provider/id`.
 */
function openclawModels(config) {
  const file = path.join(os.homedir(), '.openclaw', 'openclaw.json')
  let parsed = null
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* defaults */ }
  const names = []
  for (const [provider, def] of Object.entries(parsed?.models?.providers ?? {})) {
    for (const model of def?.models ?? []) {
      if (model?.id) names.push(`${provider}/${model.id}`)
    }
  }
  const current = parsed?.agents?.defaults?.model ?? null
  return { cli: 'openclaw', current, source: file, options: [...new Set(names)] }
}

/**
 * hermes: `model.default` / `model.provider` in its config.yaml, and the models
 * it has cached per provider in provider_models_cache.json.
 */
/**
 * opencode keeps everything in one config file (JSONC), with custom providers
 * declaring their own model list. The active model is the `model` field.
 */
function opencodeModels(config) {
  const root = config?.opencodeHome
    || path.join(os.homedir(), '.config', 'opencode')
  const candidates = ['opencode.jsonc', 'opencode.json', 'config.json']
    .map((name) => path.join(root, name))
  let source = candidates.find((file) => { try { return fs.existsSync(file) } catch { return false } }) ?? candidates[0]
  let data = {}
  try {
    // JSONC: strip // and /* */ comments (but not inside strings) before parsing.
    const raw = fs.readFileSync(source, 'utf8')
    data = JSON.parse(raw
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/("(?:[^"\\]|\\.)*")\s*\/\/.*$/gm, '$1'))
  } catch { /* no config yet */ }
  const names = []
  for (const [providerId, provider] of Object.entries(data?.provider ?? {})) {
    for (const id of Object.keys(provider?.models ?? {})) names.push(`${providerId}/${id}`)
  }
  return {
    cli: 'opencode',
    current: typeof data?.model === 'string' ? data.model : null,
    source,
    options: [...new Set(names)],
  }
}

function hermesModels(config) {
  const root = config?.hermesHome
    || path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'hermes')
  const yamlFile = path.join(root, 'config.yaml')
  let model = null
  let provider = null
  try {
    const lines = fs.readFileSync(yamlFile, 'utf8').split('\n')
    // Only the top-level `model:` block carries the active default — other
    // blocks (providers, compaction, …) have their own `default:` / `provider:`
    // keys, and picking the first match anywhere in the file reported a model
    // from a completely different section.
    const start = lines.findIndex((line) => /^model:\s*$/.test(line))
    if (start >= 0) {
      for (let i = start + 1; i < lines.length; i += 1) {
        const line = lines[i]
        if (/^\S/.test(line)) break
        if (!model) model = line.match(/^\s+default:\s*(\S+)/)?.[1] ?? null
        if (!provider) provider = line.match(/^\s+provider:\s*(\S+)/)?.[1] ?? null
      }
    }
  } catch { /* no config */ }
  const names = []
  // Hermes' cache keys its custom providers as `custom:<base_url>#<config hash>`,
  // but the CLI itself addresses them by the name under `providers:` in
  // config.yaml — feeding it the cache key makes it resolve a provider called
  // "custom" and fail with "resolved without credentials". Map url → name.
  const urlToName = new Map()
  try {
    const lines = fs.readFileSync(yamlFile, 'utf8').split('\n')
    const start = lines.findIndex((line) => /^providers:\s*$/.test(line))
    if (start >= 0) {
      let current = null
      for (let i = start + 1; i < lines.length; i += 1) {
        const line = lines[i]
        if (/^\S/.test(line)) break
        const name = line.match(/^ {2}([^\s:#]+):\s*$/)?.[1]
        if (name) { current = name; continue }
        const url = line.match(/^ {4}base_url:\s*(\S+)/)?.[1]
        if (url && current) urlToName.set(url.replace(/\/+$/, ''), current)
      }
    }
  } catch { /* no config */ }
  const realProvider = (key) => {
    const match = /^custom:(https?:\/\/[^#]+)(?:#.*)?$/.exec(key)
    if (!match) return key
    const name = urlToName.get(match[1].replace(/\/+$/, ''))
    return name ?? key
  }
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(root, 'provider_models_cache.json'), 'utf8'))
    for (const [name, def] of Object.entries(cache ?? {})) {
      const provider = realProvider(name)
      for (const id of def?.models ?? []) if (typeof id === 'string') names.push(`${provider}/${id}`)
    }
  } catch { /* no cache */ }
  // Hermes discovers a lot on its own (free channels included), and its cache
  // keys for custom providers carry a URL and a config hash. `hermesModels`
  // narrows the list to the channels this installation is actually supposed to
  // use; patterns may contain `*`, so `*/deepseek-v4.1-flash-1017` matches the
  // hashed custom-provider key without hard-coding the hash.
  const wanted = Array.isArray(config?.hermesModels)
    ? config.hermesModels.filter((item) => typeof item === 'string' && item.trim())
    : []
  let options = [...new Set(names)]
  if (wanted.length > 0) {
    const matches = (name) => wanted.some((pattern) => globMatch(pattern, name))
    options = options.filter(matches)
  }
  return {
    cli: 'hermes',
    current: model ? `${provider ?? ''}/${model}`.replace(/^\//, '') : null,
    source: yamlFile,
    options,
  }
}

/**
 * mcode: the panel reads **nothing** of mcode's own — its default model lives in
 * its own config file under its data directory, which the panel must neither
 * read nor write. So there is no `current` (the "默认" entry means "let mcode
 * decide", i.e. the panel passes no `--model`), and the list below is only a
 * convenience of per-run overrides: whatever is picked here reaches the CLI as
 * `--model minimax/<id>` for that one run and is never persisted anywhere.
 */
function mcodeModels() {
  return {
    cli: 'mcode',
    current: null,
    source: '默认用 mcode 自己的默认模型（面板不读也不写它的配置）；这里选的只对本次运行生效',
    options: ['minimax/MiniMax-M4', 'minimax/MiniMax-M3.1-Flash', 'minimax/MiniMax-M3'],
  }
}

/** Kimi Code 的 config.toml（默认 ~/.kimi-code，KIMI_CODE_HOME 或 config.kimiHome 可覆盖）。 */
function kimiConfigPath(config) {
  const home = String(config?.kimiHome ?? '').trim() || process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code')
  return path.join(home, 'config.toml')
}

/**
 * Kimi Code：模型下拉来自它自己的 `config.toml`（见 kimiConfigPath）—— `default_model`
 * 是当前默认，`[models."别名"]` 的每个表名是一个可传给 `--model` 的别名。
 * 这里只读这两类行，不碰 providers / 凭证字段；这个文件只由 setKimiThinking()
 * 在用户从面板选思维档位时改动 `[thinking] effort` 这一处（写前备份）。
 */
function kimiModels(config) {
  const file = kimiConfigPath(config)
  const names = []
  let current = null
  try {
    let section = ''
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const head = /^\[(.+)\]$/.exec(line)
      if (head) {
        section = head[1].trim()
        const m = /^models\.(.+)$/.exec(section)
        if (m) {
          let name = m[1].trim()
          if ((name.startsWith('"') && name.endsWith('"')) || (name.startsWith("'") && name.endsWith("'"))) name = name.slice(1, -1)
          if (name) names.push(name)
        }
        continue
      }
      if (!section) {
        const m = /^default_model\s*=\s*(.+?)\s*(?:#.*)?$/.exec(line)
        if (m) current = m[1].trim().replace(/^["']|["']$/g, '') || null
      }
    }
  } catch { /* 还没配置：让 CLI 自己的默认生效 */ }
  const options = [...new Set(names)]
  return { cli: 'kimi', current, source: file, options: options.length ? options : (current ? [current] : []) }
}

/**
 * Kimi Code 的思考档位（Thinking 强度）：`kimi -p` 没有逐轮旗标，只能由它自己的
 * config.toml `[thinking] effort` 决定。取值与官方文档一致：low / medium / high /
 * xhigh / max。面板选中档位后就写这一个键（已一致时不落盘）；选「跟随 CLI」时
 * 把第一次改之前原来的值还原（原来没有就删掉 effort 行，原来是面板新建的空表也删掉）。
 */
export const KIMI_THINKING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

function kimiThinkingStatePath(stateFile) {
  return stateFile || path.join(os.homedir(), '.dsh', 'ai-panel-kimi-thinking.json')
}

/** 在 TOML 行数组里找到某个顶层表头所在区间（[name] 到下一个表头之前）。 */
function findTomlTable(lines, name) {
  const header = new RegExp(`^\\s*\\[\\s*${name}\\s*\\]\\s*(?:#.*)?$`)
  let start = -1
  for (let i = 0; i < lines.length; i++) if (header.test(lines[i])) { start = i; break }
  if (start < 0) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) if (/^\s*\[/.test(lines[i])) { end = i; break }
  return { start, end }
}

function unquoteToml(raw) {
  const v = String(raw ?? '').trim()
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1)
  return v
}

/** 读 Kimi 当前配置里的 [thinking] effort（只读；文件缺失/没写都返回 ''）。 */
export function readKimiThinking(config) {
  const file = kimiConfigPath(config)
  let text = ''
  let exists = false
  try { text = fs.readFileSync(file, 'utf8'); exists = true } catch { /* 还没配置 */ }
  const lines = text.split(/\r?\n/)
  const table = findTomlTable(lines, 'thinking')
  let effort = ''
  if (table) {
    for (let i = table.start + 1; i < table.end; i++) {
      const m = /^\s*effort\s*=\s*((?:"(?:[^"\\]|\\.)*")|(?:'[^']*')|(?:[^\s#]+))/.exec(lines[i])
      if (m) { effort = unquoteToml(m[1]); break }
    }
  }
  return { file, exists, hasTable: Boolean(table), effort }
}

function applyKimiEffortText(text, value, { cleanupTable = false } = {}) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  let table = findTomlTable(lines, 'thinking')
  if (value !== null) {
    if (!table) {
      while (lines.length && lines[lines.length - 1] === '') lines.pop()
      lines.push('', '[thinking]', `effort = "${value}"`, '')
    } else {
      let replaced = false
      for (let i = table.start + 1; i < table.end; i++) {
        if (!/^\s*effort\s*=/.test(lines[i])) continue
        const m = /^(\s*)effort\s*=\s*(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s#]+)(.*)$/.exec(lines[i])
        if (!m) continue
        const tail = m[2].trim()
        lines[i] = `${m[1]}effort = "${value}"${tail.startsWith('#') ? `  ${tail}` : ''}`
        replaced = true
        break
      }
      if (!replaced) lines.splice(table.start + 1, 0, `effort = "${value}"`)
    }
  } else {
    if (table) {
      for (let i = table.end - 1; i > table.start; i--) {
        if (/^\s*effort\s*=/.test(lines[i])) lines.splice(i, 1)
      }
    }
    if (cleanupTable) {
      table = findTomlTable(lines, 'thinking')
      if (table) {
        let hasContent = false
        for (let i = table.start + 1; i < table.end; i++) {
          const t = lines[i].trim()
          if (t && !t.startsWith('#')) { hasContent = true; break }
        }
        if (!hasContent) {
          lines.splice(table.start, table.end - table.start)
          while (lines.length && lines[lines.length - 1] === '') lines.pop()
          lines.push('')
        }
      }
    }
  }
  let next = lines.join(eol)
  if (text.endsWith('\n') && !next.endsWith('\n')) next += eol
  return next
}

/**
 * 把 Kimi 的思考档位写进它的 config.toml `[thinking] effort`（全局设置，Kimi 的
 * 对话、终端都会跟着变）。value 为 '' 表示「跟随 CLI」：还原面板第一次改动之前的
 * effort（原来没有就删掉这一行）。写前备份为 `config.toml.bak-ai-panel-<时间>`；
 * 面板自己记一份状态（默认 ~/.dsh/ai-panel-kimi-thinking.json）用来知道原值是什么。
 * options: { stateFile } 可指定状态文件位置（测试用）。
 */
export function setKimiThinking(config, effort, options = {}) {
  const wanted = String(effort ?? '').trim().toLowerCase()
  if (wanted && !KIMI_THINKING_EFFORTS.includes(wanted)) {
    throw new Error(`Kimi 思维档位只支持 ${KIMI_THINKING_EFFORTS.join(' / ')}，或留空跟随 CLI`)
  }
  const before = readKimiThinking(config)
  if (!before.exists) {
    if (!wanted) return { ok: true, changed: false, ...before, following: true }
    throw new Error(`找不到 Kimi 的配置文件：${before.file}`)
  }
  const stateFile = kimiThinkingStatePath(options.stateFile)
  let saved = null
  try { saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { saved = null }
  const usable = saved && saved.file === before.file ? saved : null
  const text = fs.readFileSync(before.file, 'utf8')
  let next = text
  let newState = usable
  if (!wanted) {
    if (!usable) return { ok: true, changed: false, ...before, following: true }
    if (usable.originalEffort) next = applyKimiEffortText(text, usable.originalEffort)
    else next = applyKimiEffortText(text, null, { cleanupTable: usable.originalHadTable === false })
    newState = { ...usable, applied: '' }
  } else {
    if (!usable) newState = { file: before.file, originalEffort: before.effort || null, originalHadTable: before.hasTable, applied: '' }
    next = applyKimiEffortText(text, wanted)
    newState = { ...(newState || {}), file: before.file, applied: wanted }
  }
  const changed = next !== text
  if (changed) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.copyFileSync(before.file, `${before.file}.bak-ai-panel-${stamp}`)
    fs.writeFileSync(before.file, next, 'utf8')
  }
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true })
    fs.writeFileSync(stateFile, `${JSON.stringify(newState, null, 2)}\n`, 'utf8')
  } catch (error) {
    throw new Error(`Kimi 配置已更新，但面板状态记录写入失败：${error.message}`)
  }
  const after = readKimiThinking(config)
  return { ok: true, changed, ...after, applied: wanted, following: !wanted }
}

export function setCliModel(cli, model, options = {}) {
  // Only these two keep a single "default model" line the panel may safely
  // touch. The other five store their catalogue somewhere else (pi models.json,
  // opencode jsonc, openclaw.json, hermes yaml, mcode's own config): falling
  // through to codex's config.toml for them — or letting the route coerce an
  // unknown cli to claude — would edit a DIFFERENT CLI's file and then report
  // success.
  if (cli !== 'claude' && cli !== 'codex') {
    throw new Error(`${cli} 的默认模型不能由面板写入（面板不改这一家的配置文件）。请按 pi-tower 技能里这一家的做法改：openclaw 用 openclaw config set，opencode 改 opencode.jsonc 的 model，pi 改 models.json，hermes 用 hermes model，mcode 改它自己配置里的 defaultModel，kimi 改 ~/.kimi-code/config.toml 的 default_model`)
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  if (cli === 'claude') {
    // Write into the file Claude Code actually reads first: the project's
    // settings.json when it exists, otherwise the user-level one.
    //
    // ★ 只写 ANTHROPIC_MODEL 会留下「地址是 A 家、模型名是 B 家」的组合（2026-12-16
    //   实测：项目级那份 base=TeleAI 而 model=deepseek-v4.1-flash-1017，claude 对不上）。
    //   模型登记在模型中心里时，连地址与凭据一起换成它所属那家 —— 走 applyClaude，
    //   与发每一轮之前的那次写入是同一段代码，不会再出现两份口径。
    const hubChoice = hubProviderOf(options.config ?? {}, model)
    if (hubChoice) {
      const applied = applyClaude(hubProviders(options.config ?? {}), options.config ?? {}, hubChoice.key, model, { token: hubSeatToken('claude') })
      if (applied?.files?.length) {
        return {
          file: applied.files.map((item) => item.file).join('; '),
          key: 'env.ANTHROPIC_BASE_URL + env.ANTHROPIC_MODEL',
          provider: hubChoice.key,
        }
      }
    }
    const files = claudeSettingsFiles(options.cwd)
    const file = files.find((candidate) => fs.existsSync(candidate)) ?? files[files.length - 1]
    let parsed = {}
    try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { parsed = {} }
    const env = { ...(parsed.env ?? {}) }
    env.ANTHROPIC_MODEL = model
    // Keep the aliases pointing at the same model instead of splitting the
    // main model and its subagents across two providers.
    for (const key of CLAUDE_MODEL_KEYS.slice(1)) if (key in env) env[key] = model
    if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak-${stamp}`)
    fs.writeFileSync(file, `${JSON.stringify({ ...parsed, env }, null, 2)}\n`, 'utf8')
    return { file, key: 'env.ANTHROPIC_MODEL' }
  }
  const file = path.join(codexHome(options.codexPath), 'config.toml')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { text = '' }
  const escaped = String(model).replace(/"/g, '\\"')
  let next = /^\s*model\s*=\s*".*"\s*$/m.test(text)
    ? text.replace(/^\s*model\s*=\s*".*"\s*$/m, `model = "${escaped}"`)
    : `model = "${escaped}"\n${text}`
  // ★ 只写 model 是不够的（2026-12-16 用户报「codex 设了 deepseek 却一直用 minimax」）：
  //   codex 连哪家由顶层 `model_provider` 决定，`model` 只是模型名。两者不一致时
  //   它会把 DeepSeek 的模型名发到 MiniMax 的端点上 —— 看着像「设置没生效」。
  //   所以凡模型登记在模型中心里，就把它所属通道一并写进去。
  const provider = hubProviderOf(options.config ?? {}, model)
  if (provider) {
    const providerLine = `model_provider = "${provider.key}"`
    next = /^\s*model_provider\s*=\s*".*"\s*$/m.test(next)
      ? next.replace(/^\s*model_provider\s*=\s*".*"\s*$/m, providerLine)
      : `${providerLine}\n${next}`
    // TeleAI 认不出 codex 自带的 web_search 工具，整轮 400；落到配置里才和对话路径一致。
    if (provider.key === 'teleai' && !/^\s*web_search\s*=/m.test(next)) {
      next = next.replace(/^model_provider\s*=.*$/m, (line) => `${line}\nweb_search = "disabled"`)
    }
  }
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak-${stamp}`)
  fs.writeFileSync(file, next, 'utf8')
  return { file, key: provider ? 'model + model_provider' : 'model', provider: provider?.key ?? null }
}

/** List stored Claude Code sessions for one working directory, newest first. */
export function listClaudeSessions(cwd, limit = 30) {
  const dir = path.join(os.homedir(), '.claude', 'projects', claudeProjectSlug(cwd))
  let names
  try { names = fs.readdirSync(dir) } catch { return [] }
  const entries = []
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue
    const file = path.join(dir, name)
    let stat
    try { stat = fs.statSync(file) } catch { continue }
    if (!stat.isFile()) continue
    const head = readHead(file)
    let title = ''
    for (const line of head.split('\n')) {
      let entry
      try { entry = JSON.parse(line) } catch { continue }
      if (entry.type !== 'user') continue
      const content = entry.message?.content
      const raw = typeof content === 'string'
        ? content
        : Array.isArray(content) ? content.find((block) => block?.type === 'text')?.text ?? '' : ''
      const clean = String(raw).replace(/\s+/g, ' ').trim()
      if (clean) { title = clean.slice(0, 80); break }
    }
    if (!title) continue
    entries.push({
      id: name.slice(0, -'.jsonl'.length),
      title,
      updatedAt: stat.mtimeMs,
      bytes: stat.size,
    })
  }
  entries.sort((a, b) => b.updatedAt - a.updatedAt)
  return entries.slice(0, limit)
}

const textOutput = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
}

const SETUP_PARAMETERS = {
  type: 'object',
  properties: {
    mode: {
      type: 'string',
      enum: ['check', 'apply'],
      description: 'check = 只检测并报告（默认）；apply = 把 paths / cwds / hubBaseUrl / hubAdminTokenFile 写进派塔台自己的配置（会重启面板）。',
    },
    paths: {
      type: 'object',
      description: 'apply 用：agent → 可执行文件绝对路径，例如 {"claude": "C:\\\\Program Files\\\\nodejs\\\\claude.cmd"}；给空字符串表示清掉这一项，交给自动发现。',
      additionalProperties: { type: 'string' },
    },
    cwds: {
      type: 'object',
      description: 'apply 用：agent → 工作目录绝对路径；给空字符串表示用默认目录。',
      additionalProperties: { type: 'string' },
    },
    hubBaseUrl: {
      type: 'string',
      description: 'apply 用：模型枢纽 apihub 网关地址，例如 http://127.0.0.1:3111（只写地址，不是密钥）；给空字符串清除 router.baseUrl。',
    },
    hubAdminTokenFile: {
      type: 'string',
      description: 'apply 用：apihub 管理令牌文件的绝对路径（例如用户主目录下 .apihub/hub.tok），只写路径、绝不读取或回显文件内容；给空字符串清除。',
    },
  },
  additionalProperties: false,
}

/** 随插件分发的三份技能：装机主手册，以及模型枢纽 / 内置飞书的专项操作手册。 */
const BUNDLED_SKILLS = ['pi-tower', 'pi-tower-model-hub', 'pi-tower-feishu']

/**
 * 安装随插件分发的全部技能到 `~/.dsh/skills/<name>/SKILL.md`，让用户的 DSH
 * 知道怎么装、怎么统一接模型、怎么接飞书。升级时逐个覆盖有变化的文件；
 * 停用插件时只删仍与我们写入内容一致的文件（用户改过就留着），且只清理空目录。
 */
function installSkill() {
  const sourceRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills')
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const installed = []
  for (const name of BUNDLED_SKILLS) {
    const source = path.join(sourceRoot, name, 'SKILL.md')
    let content = ''
    try { content = fs.readFileSync(source, 'utf8') } catch { continue }
    const dir = path.join(home, 'skills', name)
    const target = path.join(dir, 'SKILL.md')
    try {
      const previous = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null
      if (previous !== content) {
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(target, content, 'utf8')
      }
      installed.push({ dir, target, content })
    } catch { /* 这一份失败不影响其它技能 */ }
  }
  return () => {
    for (const { dir, target, content } of installed.reverse()) {
      try {
        if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content) fs.unlinkSync(target)
        // 只在目录已空时移除；用户自己放进来的文件绝不碰。
        if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
      } catch { /* 留着也无害 */ }
    }
  }
}

const CWD_SOURCE_TEXT = {
  agent: '按该 agent 的配置',
  shared: '按共享配置',
  process: '面板进程所在目录（默认）',
  home: '用户主目录（默认）',
}

/**
 * Reasoning levels `mcode exec --effort` accepts. The panel only ever passes one
 * of these (it never forwards an arbitrary string as a flag value), and the CLI
 * itself rejects a level the selected model does not support.
 */
const MCODE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** 给 DSH 看的一份人话自检：各家各自能不能用、实际跑哪个文件、目录是哪来的。 */
function renderSetupReport(discovery, config) {
  const lines = ['派塔台自检（只读探测：没有改动任何配置，也没有安装任何东西）', '']
  const fromText = { config: '按配置', discovered: '自动发现', default: '按内置默认路径', none: '没找到' }
  const resolved = (agent) => (agent.cli === 'openclaw' ? resolveOpenclawEntry(config) : agent.path)
  for (const agent of discovery.agents) {
    const file = resolved(agent)
    const ok = Boolean(file) && fs.existsSync(file)
    lines.push(`${ok ? '✔' : '✘'} ${agent.label}（${agent.cli}）`)
    lines.push(`  可执行文件：${file || '（无）'}　来源：${fromText[agent.source] ?? agent.source}`)
    if (agent.source === 'discovered' && agent.configured) {
      lines.push(`  配置里写的是 ${agent.configured}（这台机器上没有，已改用自动发现）`)
    }
    if (agent.shim) lines.push(`  它是 .cmd shim，实际运行：${agent.shim}`)
    lines.push(`  工作目录：${agent.cwd}（${CWD_SOURCE_TEXT[agent.cwdSource] ?? agent.cwdSource}）`)
    if (!ok) lines.push(`  安装：${agent.install}${agent.node ? `（需要 Node ${agent.node}）` : ''}`)
  }
  const missing = discovery.agents.filter((agent) => {
    const file = resolved(agent)
    return !(file && fs.existsSync(file))
  })
  lines.push('')
  lines.push(missing.length
    ? `还缺 ${missing.length} 个：${missing.map((agent) => agent.label).join('、')}。CLI 本体由用户自己装（用上面的安装命令），装完再跑一次 check。`
    : `${discovery.agents.length} 个 agent 都能用。`)
  lines.push('各家都是 CLI，不需要各自的账号：它们用用户自己的 API key（面板把 DSH 凭据 / 环境变量里的 key 传给 CLI），面板不写任何一家的内部配置。')
  lines.push(`搜索过的目录：${discovery.dirs.length} 个（PATH、npm 全局目录、常见安装位置）。`)
  return lines.join('\n')
}

/** `ai_panel_setup` 的实现：check 只报告；apply 走官方 configEditor 写面板自己的配置。 */
export async function runSetup(ctx, config, args) {
  const report = (cfg) => renderSetupReport(probeAgents(cfg, { raw: cfg.rawConfig ?? {} }), cfg)
  if (args.mode !== 'apply') return report(config)

  const updates = {}
  const unknown = []
  for (const [cli, value] of Object.entries(args.paths ?? {})) {
    const agent = AGENTS.find((item) => item.cli === cli)
    if (!agent) { unknown.push(cli); continue }
    const file = String(value ?? '').trim()
    if (file && !fs.existsSync(file)) throw new Error(`${agent.label}：路径不存在，没有写入：${file}`)
    updates[agent.pathKey] = file
  }
  for (const [cli, value] of Object.entries(args.cwds ?? {})) {
    const agent = AGENTS.find((item) => item.cli === cli)
    if (!agent) { unknown.push(cli); continue }
    const dir = String(value ?? '').trim()
    if (dir && !fs.existsSync(dir)) throw new Error(`${agent.label}：工作目录不存在，没有写入：${dir}`)
    updates[agent.cwdKey] = dir
  }
  if (unknown.length) throw new Error(`unknown agent: ${unknown.join(', ')}（可用：${AGENTS.map((agent) => agent.cli).join(' / ')}）`)
  // 模型枢纽的非密钥接线：网关地址与管理令牌文件路径。密钥内容永远不进这个工具的参数或回执。
  const hubNotes = []
  if (Object.prototype.hasOwnProperty.call(args, 'hubBaseUrl')) {
    const raw = String(args.hubBaseUrl ?? '').trim().replace(/\/+$/, '')
    if (raw) {
      let parsed
      try { parsed = new URL(raw) } catch { throw new Error(`hubBaseUrl 不是合法的 http(s) 地址：${raw}`) }
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('hubBaseUrl 只接受 http:// 或 https:// 地址')
      if (parsed.username || parsed.password) throw new Error('hubBaseUrl 不能内嵌用户名或密码；管理令牌请放在单独的本机令牌文件里')
    }
    updates.router = { baseUrl: raw }
    hubNotes.push(`- router.baseUrl = ${raw || '（已清空，模型枢纽不启用）'}`)
  }
  if (Object.prototype.hasOwnProperty.call(args, 'hubAdminTokenFile')) {
    const file = String(args.hubAdminTokenFile ?? '').trim()
    if (file) {
      let stat
      try { stat = fs.statSync(file) } catch {
        // 只报“这个路径不存在”，绝不带出任何可能的文件内容。
        throw new Error(`hubAdminTokenFile 指定的管理令牌文件不存在：${file}（这里要填文件路径，不是令牌内容）`)
      }
      if (!stat.isFile()) throw new Error(`hubAdminTokenFile 不是文件：${file}`)
    }
    updates.hubAdminTokenFile = file
    hubNotes.push(`- hubAdminTokenFile = ${file || '（已清空，改用 HUB_ADMIN_TOKEN 凭据）'}`)
  }
  if (!Object.keys(updates).length) throw new Error('apply 需要 paths、cwds、hubBaseUrl 或 hubAdminTokenFile；只想看现状请用 mode=check')

  const busy = [...BUSY_CLI.entries()]
    .filter(([, child]) => child && child.exitCode === null && processAlive(child.pid))
    .map(([cli]) => cli)
  if (busy.length) {
    throw new Error(`有 agent 正在跑（${busy.join(', ')}）：写配置会重启面板并打断它，等它答完或先点「停止」`)
  }

  const entry = ctx.fiber?.entry
  const editor = ctx.get('configEditor')
  const written = [
    ...Object.entries(updates).filter(([key]) => key !== 'router').map(([key, value]) => `- ${key} = ${value || '（清空，交给自动发现）'}`),
    ...hubNotes,
  ].join('\n')
  if (!entry || !editor) {
    // 这个 profile 存不了插件配置：退而写面板自己的本机配置文件（不进包、不进 git）。
    const file = LOCAL_CONFIG_FILE()
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const local = readLocalConfig()
      const next = { ...local, ...updates }
      if (updates.router) next.router = { ...(local.router ?? {}), ...updates.router }
      fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    } catch (error) {
      throw new Error(`这个 profile 不能保存插件配置，写 ${file} 也失败：${error?.message ?? error}`)
    }
    return `已写入派塔台本机配置（${file}）：\n${written}\n\n`
      + '面板**下次启动**时生效（重启 DSH，或在「插件」页把派塔台关一次再开）。\n\n'
      + `按新配置的自检预览：\n\n${report({ ...config, ...updates })}`
  }
  await editor.edit(entry, (current) => {
    const { router, ...flat } = updates
    const next = { ...current, ...flat }
    if (router) next.router = { ...(current.router ?? {}), ...router }
    return next
  })
  return `已写入派塔台配置：\n${written}\n\n面板已按新配置重启，最新自检：\n\n${report({ ...config, ...updates })}`
}

/**
 * 模型枢纽：把派塔台 state 里的「六席分配」落到各家 CLI 配置。
 * 只写 router 相关段（写前备份），mcode 直连、不在这里处理。
 */
function hubBackup(file) {
  try {
    if (!fs.existsSync(file)) return ''
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const target = `${file}.bak-${stamp}.pre-hub`
    fs.copyFileSync(file, target)
    return target
  } catch { return '' }
}

function syncHermesSeat(config, defaultModel, token) {
  const file = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'hermes', 'config.yaml')
  const text = fs.readFileSync(file, 'utf8')
  const lines = text.split('\n')
  const baseUrl = `${String(config?.router?.baseUrl ?? '').trim().replace(/\/+$/, '')}/v1`
  const setKV = (block, indent, key, value) => {
    const re = new RegExp(`^${indent}${key}:`)
    const idx = block.findIndex((l) => re.test(l))
    if (idx >= 0) block[idx] = `${indent}${key}: ${value}`
    else block.push(`${indent}${key}: ${value}`)
  }
  const findBlock = (arr, startRe, endRe) => {
    const start = arr.findIndex((l) => startRe.test(l))
    if (start < 0) return null
    let end = arr.length
    for (let i = start + 1; i < arr.length; i += 1) if (endRe.test(arr[i])) { end = i; break }
    return { start, end }
  }
  // 顶层 model: 段
  const top = findBlock(lines, /^model:\s*$/, /^\S/)
  if (top) {
    const block = lines.slice(top.start, top.end)
    setKV(block, '  ', 'base_url', baseUrl)
    setKV(block, '  ', 'default', defaultModel)
    setKV(block, '  ', 'provider', 'router')
    lines.splice(top.start, top.end - top.start, ...block)
  }
  // providers: 下的 router: 段
  const prov = findBlock(lines, /^providers:\s*$/, /^\S/)
  if (!prov) throw new Error('Hermes 配置缺少 providers 段')
  const pblock = lines.slice(prov.start, prov.end)
  const rIdx = pblock.findIndex((l) => /^  router:\s*$/.test(l))
  if (rIdx < 0) throw new Error('Hermes 配置缺少 providers.router 段')
  let rEnd = pblock.length
  for (let i = rIdx + 1; i < pblock.length; i += 1) if (/^  \S/.test(pblock[i]) || /^\S/.test(pblock[i])) { rEnd = i; break }
  const rblock = pblock.slice(rIdx, rEnd)
  setKV(rblock, '    ', 'base_url', baseUrl)
  setKV(rblock, '    ', 'default_model', defaultModel)
  setKV(rblock, '    ', 'api_key', token)
  const mi = rblock.findIndex((l) => /^    models:\s*$/.test(l))
  if (mi >= 0) {
    let me = rblock.length
    for (let i = mi + 1; i < rblock.length; i += 1) if (/^    \S/.test(rblock[i])) { me = i; break }
    const has = rblock.slice(mi + 1, me).some((l) => l.trim() === `${defaultModel}:`)
    if (!has) {
      const ctxLen = String(defaultModel).startsWith('MiniMax') ? 204800 : 500000
      rblock.splice(me, 0, `      ${defaultModel}:`, `        context_length: ${ctxLen}`)
    }
  }
  pblock.splice(rIdx, rEnd - rIdx, ...rblock)
  lines.splice(prov.start, prov.end - prov.start, ...pblock)
  const backup = hubBackup(file)
  fs.writeFileSync(file, lines.join('\n'), 'utf8')
  return { ok: true, file, backup }
}

/**
 * openclaw 的网关是自己那份后台服务（开机自启 / `openclaw gateway`），不是派塔台
 * 每次聊天现起的子进程：它在启动时读 `~/.openclaw/.env`，把里面的 LLM_ROUTER_KEY
 * 当成 router 的 apiKey。只改子进程环境变量对它无效 —— 2026-12-22 实测网关仍拿着
 * 旧 new-api 的 sk- 令牌，报 invalid_api_key。所以席位令牌也要写进这个 .env
 * （保留原编码/BOM/换行，写前备份），网关重启后才生效。
 */
function syncOpenclawEnvToken(token) {
  const file = path.join(os.homedir(), '.openclaw', '.env')
  if (!token) return { changed: false, skipped: 'no-token' }
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return { changed: false, skipped: 'no-env-file' } }
  const line = `LLM_ROUTER_KEY=${token}`
  const re = /^[ \t]*LLM_ROUTER_KEY[ \t]*=.*$/m
  let next
  if (re.test(text)) next = text.replace(re, line)
  else next = `${text}${text.endsWith('\n') || !text ? '' : '\n'}${line}\n`
  if (next === text) return { changed: false, file }
  const backup = hubBackup(file)
  fs.writeFileSync(file, next, 'utf8')
  return { changed: true, file, backup }
}

/** 让 openclaw 自己的网关服务重启（它会重新读 .env）；用系统 node，见 E25。 */
function restartOpenclawGateway(config) {
  try {
    const entry = resolveOpenclawEntry(config)
    if (!fs.existsSync(entry)) return false
    const sysNode = ['C:\\Program Files\\nodejs\\node.exe', 'C:\\Program Files (x86)\\nodejs\\node.exe']
      .find((file) => { try { return fs.existsSync(file) } catch { return false } }) ?? nodeForPty()
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    const child = spawn(sysNode, [entry, 'gateway', 'restart'], { detached: true, stdio: 'ignore', env, windowsHide: true })
    child.unref()
    return true
  } catch { return false }
}

export async function syncHubSeatConfigs(config, log = () => {}) {
  const st = readHubState()
  await refreshRouterCatalog(config)
  const hub = hubProviders(config)
  const report = []
  for (const seat of HUB_SEATS) {
    const want = st.seats?.[seat.key]
    if (!want || !want.defaultModel) continue
    const token = String(want.token ?? '')
    try {
      if (seat.key === 'claude') {
        const r = applyClaude(hub, config, 'router', want.defaultModel, { token })
        report.push({ seat: 'claude', ok: Boolean(r?.files?.length), files: r?.files?.map((f) => f.file) ?? [], skipped: r?.skipped })
      } else if (seat.key === 'codex') {
        const synced = syncModelHub(config, ['codex'])
        const r = setCliModel('codex', want.defaultModel, { codexPath: config.codexPath, config })
        report.push({ seat: 'codex', ok: true, file: r?.file, synced })
      } else if (seat.key === 'pi' || seat.key === 'openclaw' || seat.key === 'opencode') {
        const synced = syncModelHub(config, [seat.key])
        let file = ''
        let envToken = null
        if (seat.key === 'opencode') {
          file = path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc')
          const data = JSON.parse(fs.readFileSync(file, 'utf8'))
          data.model = `router/${want.defaultModel}`
          hubBackup(file)
          fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
        } else if (seat.key === 'openclaw') {
          file = path.join(os.homedir(), '.openclaw', 'openclaw.json')
          const data = JSON.parse(fs.readFileSync(file, 'utf8'))
          data.agents = data.agents ?? {}
          data.agents.defaults = data.agents.defaults ?? {}
          data.agents.defaults.model = `router/${want.defaultModel}`
          hubBackup(file)
          fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
          envToken = syncOpenclawEnvToken(token)
          // 网关是独立常驻服务，改完 .env 要重启它才会用新令牌；正在跑 openclaw 轮次时不动。
          const busy = BUSY_CLI.get('openclaw')
          if (envToken.changed && !(busy && busy.exitCode === null)) {
            envToken.restarted = restartOpenclawGateway(config)
          }
        }
        report.push({ seat: seat.key, ok: true, file, synced, ...(envToken ? { envToken } : {}) })
      } else if (seat.key === 'hermes') {
        const r = syncHermesSeat(config, want.defaultModel, token)
        report.push({ seat: 'hermes', ...r })
      } else if (seat.key === 'kimi') {
        // Kimi 的模型别名表与默认模型都写在它自己的 config.toml（写前备份）；令牌走子进程环境注入。
        const synced = syncModelHub(config, ['kimi'], { defaultModel: want.defaultModel })
        const r = synced.find((x) => x.cli === 'kimi') ?? {}
        report.push({ seat: 'kimi', ok: r.ok !== false, file: r.file, defaultModel: r.defaultModel, models: r.models, synced })
      }
    } catch (error) {
      log(`模型枢纽同步 ${seat.key} 失败：${String(error?.message ?? error)}`)
      report.push({ seat: seat.key, ok: false, error: String(error?.message ?? error) })
    }
  }
  return report
}

export function apply(ctx, rawConfig = {}) {
  // 内置默认（空）< 本机配置 ~/.dsh/ai-panel-config.json < 面板配置页（rawConfig）。
  const localConfig = readLocalConfig()
  const config = { ...DEFAULTS, ...localConfig, ...(rawConfig ?? {}) }
  // 统一路由：拉目录 + 目录变化时同步四家静态模型表（D14）。
  async function refreshRouter(cfg) {
    await refreshRouterCatalog(cfg)
    try {
      const synced = syncRouterModels(cfg)
      // openclaw 网关启动时才读配置：模型表真变了就后台重启一次。
      // ★ 用系统安装的 node（E25：DSH runtime node 跑 gateway restart 会挂起）。
      if (synced?.changed && synced.report?.some((x) => x.cli === 'openclaw' && x.ok)) {
        const sysNode = ['C:\\Program Files\\nodejs\\node.exe', 'C:\\Program Files (x86)\\nodejs\\node.exe']
          .find((file) => { try { return fs.existsSync(file) } catch { return false } }) ?? nodeForPty()
        const child = spawn(sysNode, [resolveOpenclawEntry(cfg), 'gateway', 'restart'], { detached: true, stdio: 'ignore' })
        child.unref()
      }
    } catch (error) { log(`路由模型表同步失败：${String(error?.message ?? error)}`) }
  }
  // 启动即拉一次（router 未配置时是空操作）。
  refreshRouter(config)
  // An older patch file still says `timeoutMs: 180000`: read it as the idle
  // window, never as a cap on the run (that is what showed a false timeout).
  if (rawConfig?.idleTimeoutMs == null && Number(rawConfig?.timeoutMs) > 0) {
    config.idleTimeoutMs = Number(rawConfig.timeoutMs)
  }
  const log = (message) => ctx.logger?.info?.(`ai-panel: ${message}`)

  // 模型枢纽管理面：派塔台「模型枢纽」页 → apihub 管理 API + 六席同步。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/hub',
    auth: 'required',
    handler: async (req, res) => {
      const reply = (payload, code = 200) => {
        res.statusCode = code
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify(payload))
      }
      try {
        const url = new URL(req.url, 'http://localhost')
        const action = url.searchParams.get('action') || (req.method === 'GET' ? 'state' : '')
        if (req.method === 'GET' || action === 'state') { reply(await hubSnapshot({ ...config, codexHome: codexHome(config.codexPath) })); return }
        if (req.method !== 'POST') { reply({ ok: false, error: 'GET/POST only' }, 405); return }
        const body = await readBody(req, 1 << 20)
        switch (action) {
          case 'channel': reply({ ok: true, channel: await saveChannel(config, body) }); break
          case 'channel-delete': await deleteChannel(config, body.id); reply({ ok: true }); break
          case 'model': reply({ ok: true, model: await saveModel(config, body) }); break
          case 'model-delete': await deleteModel(config, body.id); reply({ ok: true }); break
          case 'assign': reply({ ok: true, seat: saveSeatAssignment(body) }); break
          case 'forget': reply({ ok: true, seat: forgetSeatToken(String(body.seat ?? '')) }); break
          case 'apply': {
            const seats = await ensureHubSeats(config)
            const sync = await syncHubSeatConfigs(config, log)
            reply({ ok: true, seats, sync })
            break
          }
          default: reply({ ok: false, error: `unknown action: ${action}` }, 400)
        }
      } catch (error) {
        reply({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    },
  }), 'ai-panel: model hub admin')

  // ★ 自发现：配置里写的路径在这台机器上不存在时，自己去 PATH / npm 全局目录 /
  // 常见安装位置找。这里只改本进程内的 config —— 写进用户的配置文件是
  // `ai_panel_setup` 工具的事（走官方 configEditor），面板自己绝不碰。
  const raw = { ...localConfig, ...(rawConfig ?? {}) }
  const discovery = probeAgents(config, { raw })
  if (config.autoDiscover !== false) {
    for (const agent of discovery.agents) {
      // openclaw keeps its own resolver (it needs the scoped dependencies beside
      // the entry, and it already falls back to the npm global directory).
      if (agent.cli === 'openclaw') continue
      if (agent.source !== 'none') config[agent.pathKey] = agent.path
    }
  }
  config.discovery = discovery
  config.rawConfig = raw
  config.localConfig = localConfig
  const found = discovery.agents.filter((agent) => agent.source === 'discovered').map((agent) => agent.cli)
  if (found.length) log(`auto-discovered: ${found.join(', ')}`)

  // 八席升级提示（只读）：定期问上游最新版，和本机已装版本比一比；从不自动升级。
  // 左栏每个坐席行尾的小 ↑、面板「体检」列表里的 ↑ 都来自这里。
  const updateEntries = discovery.agents.map((item) => ({
    cli: item.cli,
    file: item.cli === 'openclaw' ? resolveOpenclawEntry(config) : item.path,
  }))
  const updateChecker = createUpdateChecker({
    getInstalled: () => probeInstalledVersions(updateEntries, { resolveShim, killTree, timeoutMs: 8000 }),
  })
  // ★ 2026-12-28：启动时只读地查一次（不阻塞启动、失败静默）；之后服务端缓存 2 小时，
  //   前端每 2 小时才拉一次，不再像以前那样开着面板就每 5 分钟打一轮上游。
  void updateChecker.get().catch(() => {})

  // What the bundle managed to give the user's DSH: a skill file on disk, a
  // setup tool, and a profile that can persist configuration. /health reports it.
  const setup = { tool: false, editor: Boolean(ctx.get('configEditor')), skill: false }

  // 随插件发三份技能：装机主手册 + 模型枢纽 + 内置飞书。
  ctx.effect(() => {
    const dispose = installSkill()
    const skillsRoot = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'skills')
    setup.skill = BUNDLED_SKILLS.every((name) => fs.existsSync(path.join(skillsRoot, name, 'SKILL.md')))
    return dispose
  }, 'ai-panel: skill')

  // 给 DSH 一个配置工具：它自己就能把派塔台配好，不用用户去翻配置文件。
  ctx.effect(() => {
    const tools = ctx.get('tools')
    if (!tools?.register) {
      log('setup tool unavailable: no ctx.tools in this profile')
      return () => {}
    }
    const dispose = tools.register({
      name: 'ai_panel_setup',
      description: 'Check or configure the PI TOWER (派塔台) panel\'s eight CLI agents (Claude Code / Codex / Hermes / Pi / OpenClaw / OpenCode / MiniMax Code / Kimi Code). '
        + 'mode=check (default) reports, per agent, whether it is usable, which executable and working directory the panel will actually use, where that value came from (configured or auto-discovered), and the install command when it is missing. '
        + 'mode=apply writes paths / cwds / hubBaseUrl / hubAdminTokenFile into the panel\'s own configuration through the profile config editor. hubBaseUrl is the apihub gateway URL and hubAdminTokenFile is only the path to its admin-token file (never the token itself or any upstream API key). '
        + 'It never touches any CLI\'s own configuration files and never installs anything. '
        + 'Applying configuration restarts the panel, so it is refused while an agent turn is running.',
      parameters: SETUP_PARAMETERS,
      output: textOutput,
      execute: (args) => runSetup(ctx, config, args ?? {}),
    })
    setup.tool = true
    log('ai_panel_setup registered')
    return () => { try { dispose?.() } catch { /* already gone */ } }
  }, 'ai-panel: setup tool')
  config.setup = setup

  // Reloading or disabling this plugin tears down the routes, so nothing would
  // ever kill their children again: an openclaw turn from before the reload kept
  // running for 20 minutes holding its state database. Take the children down
  // with the plugin.
  ctx.effect(() => () => {
    if (LIVE_CHILDREN.size) log(`unload: killing ${LIVE_CHILDREN.size} in-flight CLI process(es)`)
    killAllChildren()
    AUTO_ALLOW_CLAUDE_SESSIONS.clear()
    APPROVAL_TURNS.clear()
  }, 'ai-panel: in-flight CLI processes')

  // OpenClaw is meant to stand by: one daemon owns the state database and every
  // turn goes through it. Bringing it up here means the first message is a turn
  // rather than a ~50s cold start — and nothing else has to fight for the lock.
  ctx.effect(() => {
    const entry = resolveOpenclawEntry(config)
    if (!fs.existsSync(entry)) return () => {}
    void ensureGateway(config, entry).then((ready) => {
      log(ready ? 'openclaw gateway standing by' : 'openclaw gateway did not come up; turns will fall back to --local')
    })
    return () => { /* the daemon is meant to outlive this plugin */ }
  }, 'ai-panel: openclaw gateway')

  // 同一个执行链同时服务：浏览器 POST（SSE）与飞书入站（无头调用，见下方 feishuIm）。
  const handleChat = async (req, res) => {
      // Remember the port we are served on: the bot scheduler calls this very
      // endpoint for its own scheduled turns.
      learnPort(req)
      // The browser may abort mid-stream (the panel's Stop button): writing to a
      // closed socket must never surface as an unhandled stream error.
      let replyGuard = null
      const writeEvent = (payload) => {
        if (res.writableEnded || res.destroyed) return
        try { res.write(`data: ${JSON.stringify(payload)}\n\n`) } catch { /* client gone */ }
      }
      const emitGuardIssue = (issue) => {
        if (!issue) return
        replyGuard.reported = true
        writeEvent({ kind: 'output-guard', issue })
      }
      // ★ 2026-12-27：七席的正文都从这里经过同一个长任务保护层。
      // 重复退化/超长正文不铺给浏览器；失败轮已经流出的半成品用一条
      // output-guard 事件收回，前端清空该气泡并显示警告卡。错误、工具、
      // 产物事件照常传递，所以用户仍能看见真实完成的工作和原始报错。
      const send = (payload) => {
        if (!payload || typeof payload !== 'object' || !replyGuard) { writeEvent(payload); return }
        if (payload.kind === 'text') {
          const verdict = replyGuard.push(payload.text)
          if (verdict.action === 'drop') return
          if (verdict.action !== 'trip') writeEvent(payload)
          if (verdict.newIssue) emitGuardIssue(verdict.issue)
          return
        }
        if (payload.kind === 'error') replyGuard.markFailure(payload.text)
        if (payload.kind === 'result' && payload.ok === false) {
          replyGuard.markFailure(payload.error || 'the CLI reported an unsuccessful result')
        }
        writeEvent(payload)
      }
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      let body
      try {
        // Images arrive as data URLs; a 4-image turn can pass the one-megabyte default.
        body = await readBody(req, 8 << 20)
      } catch (error) {
        res.statusCode = 400
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: false, error: `bad body: ${error.message}` }))
        return
      }
      const cli = String(body.cli ?? '').trim()
      const prompt = String(body.prompt ?? '').trim()
      // Only the built-in scheduler sends this; used to stop the exact child it started.
      const botRunToken = typeof body.runToken === 'string' ? body.runToken.trim().slice(0, 80) : ''
      // `/openui 问题` ⇒ 带官方 openui-lang 系统提示，要求模型只回 OpenUI Lang（试点）。
      const openuiMode = body.openui === true
      // L3: every outgoing prompt carries this bot's role and its long-term memory.
      const outgoing = withPersona(cli, openuiMode ? withOpenUI(prompt) : prompt, config)
      if (cli !== 'claude' && cli !== 'codex' && cli !== 'hermes' && cli !== 'pi' && cli !== 'openclaw' && cli !== 'opencode' && cli !== 'mcode' && cli !== 'kimi') {
        res.statusCode = 400
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: false, error: 'cli must be claude, codex, hermes, pi, openclaw, opencode, mcode or kimi' }))
        return
      }
      replyGuard = createReplyGuard(cli)
      replyGuard.reported = false
      if (!prompt) {
        res.statusCode = 400
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: false, error: 'prompt is required' }))
        return
      }
      if (openuiMode && OPENUI_ARGV_LIMIT_CLIS.has(cli)) {
        res.statusCode = 400
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: false, error: `${cli} 把提示词放命令行参数里，Windows 命令行装不下 OpenUI 的 47KB 系统提示；/openui 试点暂只支持 claude / codex / pi / opencode / mcode` }))
        return
      }
      // 统一路由：发车前现拉模型目录 —— 后台加删模型，这一轮就看得见。
      await refreshRouter(config)
      const exe = cli === 'claude' ? config.claudePath
        : cli === 'hermes' ? config.hermesPath
          : cli === 'pi' ? config.piPath
            : cli === 'openclaw' ? resolveOpenclawEntry(config)
              : cli === 'opencode' ? config.opencodePath
                : cli === 'mcode' ? config.mcodePath
                  : cli === 'kimi' ? config.kimiPath
                    : config.codexPath
      if (!fs.existsSync(exe)) {
        // A global package can lose its files (npm prune, AV quarantine); say how to fix it.
        const fix = cli === 'openclaw'
          ? '；重装：npm i -g openclaw@latest'
          : cli === 'pi'
            ? '；重装：npm i -g --ignore-scripts @earendil-works/pi-coding-agent'
            : cli === 'mcode'
              ? `；重装：npm i -g ${AGENTS.find((item) => item.cli === 'mcode')?.npm ?? '@minimax-ai/code'}@latest`
              : cli === 'kimi'
                ? '；重装：npm i -g @moonshot-ai/kimi-code@latest，或用 ai_panel_setup 检查/写入它的路径'
                : ''
        res.statusCode = 500
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: false, error: `${cli} CLI not found at ${exe}${fix}` }))
        return
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      // A dropped connection must not raise an unhandled 'error' on the response.
      res.on('error', () => { /* the client went away */ })
      // Node only flushes headers with the first body write, and openclaw's turn
      // can take a minute: without this the browser sees no headers at all until
      // the answer arrives, and aborts the request first.
      res.write(': open\n\n')
      // ★ 长任务期间是「静默」的：CLI 可能在一个工具调用里待上十几分钟。
      // 实测（2026-12-08）一条 SSE 连续 305 秒没有数据就被切断（客户端报
      // `network error` / `TypeError: terminated`），长任务因此必错。所以每 15 秒
      // 补一个注释帧（`:` 开头，客户端会跳过），连接永远不会「闲」到被掐。
      const ping = setInterval(() => {
        try { res.write(': ping\n\n') } catch { /* client gone */ }
      }, 15000)
      const stopPing = () => clearInterval(ping)
      res.on('close', stopPing)

      // One run per CLI at a time: a second process collides with the first
      // (codex locks its thread store, openclaw locks its state database) and
      // the user reads that as "it hung, then it errored" rather than "it is
      // still working". Say so plainly and let the client's 停止 do the rest.
      const previous = BUSY_CLI.get(cli)
      // A killed child (taskkill, a crash, an unload that lost the handle) can
      // leave exitCode === null behind and would then block this CLI forever
      // ("上一轮还在跑" with nothing running). Ask the OS instead of trusting the
      // in-memory handle.
      const stillAlive = Boolean(previous) && previous.exitCode === null && !previous.killed && processAlive(previous.pid)
      if (previous && !stillAlive) BUSY_CLI.delete(cli)
      if (stillAlive) {
        const seconds = Math.round((previous.panelStartedAt ? Date.now() - previous.panelStartedAt : 0) / 1000)
        send({ kind: 'error', text: `${cli} 上一轮还在跑${seconds > 0 ? `（已 ${seconds} 秒）` : ''}——同一时间只能跑一个，先等它答完，或点「停止」再来。` })
        send({ kind: 'done', code: 0 })
        res.end()
        return
      }
      // The scheduler gave up on this run before we got to spawn it: do not start it.
      if (botRunToken && BOT_ABORTED.has(botRunToken)) {
        send({ kind: 'error', text: '定时任务已超时取消，这一轮没有启动' })
        send({ kind: 'done', code: 0 })
        res.end()
        return
      }
      // Codex 只允许一个线程写者：面板里的「终端」页签跑的是同一线程的
      // `codex resume`，只要它还开着，聊天再发就会撞 "active writer"。
      // 这里先拦下并说清楚（对话记录原样保留，不会清 sessionId / 另开新会话）。
      if (cli === 'codex') {
        const activeTerminal = [...PTY_SESSIONS.values()].find((entry) => entry && entry.cli === 'codex')
        if (activeTerminal) {
          send({ kind: 'error', text: 'Codex 终端还开着同一个会话，正在占用它。请先点「返回对话」或退出那个终端，等终端进程退出后再发；记录都还在同一个会话里。' })
          send({ kind: 'done', code: 0 })
          res.end()
          return
        }
      }

      const cwd = resolveCwd(config, cli, body.cwd)
      // Approval bridge: claude asks through an MCP tool, so this turn needs an
      // id the tool call can be routed back to, and a teardown that never
      // leaves a tool call hanging if the browser goes away.
      const turnId = randomUUID()
      const requestedPermission = typeof body.permission === 'string' ? body.permission.trim() : ''
      APPROVAL_TURNS.set(turnId, { cli, send })
      // ★ bypassPermissions（电脑端手动选「全部放行」）时不能再带
      // --permission-prompt-tool：Claude 2.1.358 在完全放行档下不挂这个 MCP
      // 工具，会直接报 "MCP tool mcp__dshpanel__approval_prompt not found" 并以
      // exit 1 结束（2026-12-26 实测）。其它档位仍走审批 MCP。
      const approval = cli === 'claude' && requestedPermission !== 'bypassPermissions' ? approvalMcpSetup(turnId, req) : null
      const releaseTurn = () => {
        APPROVAL_TURNS.delete(turnId)
        for (const [id, call] of APPROVAL_CALLS) {
          if (call.turnId !== turnId) continue
          APPROVAL_CALLS.delete(id)
          clearTimeout(call.timer)
          call.resolve(false)
        }
        if (approval) {
          try { fs.rmSync(approval.dir, { recursive: true, force: true }) } catch { /* best effort */ }
        }
      }
      res.on('close', releaseTurn)
      const requestedSession = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined
      const approvalTurn = APPROVAL_TURNS.get(turnId)
      if (approvalTurn && requestedSession) approvalTurn.sessionId = requestedSession
      // OpenClaw has a default shared session that every plain run lands in; once
      // that conversation has history the model starts doing work (tools, images)
      // instead of answering, and a "hi" takes minutes. A fresh session id per
      // panel thread keeps turns cheap and threads independent.
      const sessionId = requestedSession ?? (cli === 'openclaw' ? randomUUID() : undefined)
      // ★ pi：会话 id 由面板保证。pi 的 `--mode rpc` 事件流**不报 session id**
      // （官方 docs/json.md 的事件表里没有 session），而 `--session-id` 的语义是
      // 「有就续、没有就建」。所以这里没有 id 就自己生成一个并**立刻告诉前端**，
      // 前端把它存进线程 ⇒ 之后的对话轮次和终端页签都指向同一个 pi 会话（在此之前
      // 每一轮都是新会话，终端还另开一个空会话，两边各说各话）。
      let piSession = sessionId
      if (cli === 'pi' && !piSession) {
        piSession = randomUUID()
        send({ kind: 'session', id: piSession })
      }
      // mcode refuses to resume a session under a different `--cwd` and refuses
      // an archived one; both fail the turn at invocation, before any work. The
      // panel knows which directory each mcode session was born in, so when that
      // directory changed it starts a fresh session instead of dying.
      let mcodeSession = sessionId
      let mcodeFreshNote = ''
      if (cli === 'mcode' && sessionId) {
        const born = MCODE_SESSION_CWD.get(sessionId)
        if (born && !samePath(born, cwd)) {
          mcodeSession = undefined
          mcodeFreshNote = '工作目录换过了，MiniMax Code 那边接不上这条旧会话——已新开一条会话继续，并把这段对话带过去（之前的内容都还在面板里）。'
        }
      }
      // Optional per-send model override; empty keeps the CLI's own default.
      // claude documents only the long flag, codex documents -m/--model.
      let model = typeof body.model === 'string' ? body.model.trim().slice(0, 120) : ''
      // ★ codex 特例（2026-12-16 实测「exit 1 / recorded with deepseek but resuming with
      //   MiniMax-M3.1-Flash」）：codex 工作目录里可能有一份**项目级** `.codex/config.toml`
      //   钉着旧 `model`（如 MiniMax-M3.1-Flash），而 `model_provider` 只能在用户级设。
      //   若本轮不显式传 `-m`，codex 就用「项目 model + 用户 provider」——两者不同家
      //   （MiniMax 模型发到 vectide）直接 exit 1。所以 codex 没选模型时，回落到用户级
      //   config.toml 的当前 model，保证 `-m` 与 `-c model_provider` 始终同家、且压过项目级旧值。
      if (cli === 'codex' && !model) model = codexConfigModel(codexHome(config.codexPath))
      // pi only documents the long flag: `-m` makes it exit 1 with no output
      // (verified 2026-11-28), so it must not share codex's short form.
      const modelFlag = (cli === 'claude' || cli === 'openclaw' || cli === 'pi' || cli === 'mcode' || cli === 'kimi') ? '--model' : '-m'
      // mcode addresses a model as `<provider>/<id>`, so a bare id typed into the
      // panel's custom box means the built-in MiniMax provider. This only shapes
      // the flag of THIS run — the panel never writes mcode's own config.
      const modelValue = cli === 'mcode' && model && !model.includes('/') ? `minimax/${model}` : model
      const modelArgs = model ? [modelFlag, modelValue] : []
      // codex refuses to resume a thread under a different provider
      // ("Cannot change this thread's model provider from X to Y on resume"), so
      // remember which provider each codex thread was started with: when the user
      // picks a model from another channel, start a fresh thread instead of dying.
      //
      // ★ 2026-12-16：内存里那份 Map 一重启就空 ⇒ 之前只能「不知道就 resume」，
      //   于是重启后第一次发消息必然撞上面那句报错。现在内存里没有时，去 codex
      //   自己的 rollout 里读（`codexSessionProvider`），并把结果补写回 Map。
      let codexSession = sessionId
      let codexFreshNote = ''
      if (cli === 'codex' && codexSession) {
        const home = codexHome(config.codexPath)
        // 这一轮要用哪条通道：选了模型就跟模型走，没选就看 config.toml 现在写着谁。
        const wanted = model ? (hubProviderOf(config, model)?.key ?? '') : codexConfigProvider(home)
        const known = CODEX_SESSION_PROVIDER.get(codexSession)
          || codexSessionProvider(home, codexSession)
        if (known) CODEX_SESSION_PROVIDER.set(codexSession, known)
        if (known && wanted && known !== wanted) {
          CODEX_SESSION_PROVIDER.delete(codexSession)
          codexSession = undefined
          codexFreshNote = `这个对话原来走的是 ${known}，这轮要换到 ${wanted}；codex 不让在中途换通道，已新开一条会话继续（面板里的记录都在）。`
          send({ kind: 'session', id: '' })
        }
      }
      // ★ 2026-12-16：这里曾硬编码 `--model vectide/deepseek-v4.1-flash-1017`（当年 pi 同时
      //   配了国内外两家 MiniMax，怕它先挑到国际站的 key）。现在 pi 走统一路由、只启用
      //   `router/*`，它自己的 settings.json 里 defaultModel 就是唯一真源（D12）——
      //   没选模型时不传 --model，让 pi 用它自己的默认；硬编码只会把已作废的 1017 又带回来。
      // codex picks its provider globally in config.toml, so a model that lives
      // on another provider needs the provider named on the command line; the
      // catalogue says which, and whether that provider chokes on the built-in
      // web_search tool (TeleAI rejects the whole request when it is offered).
      if (cli === 'codex' && model) {
        // 模型中心优先：它知道每个模型属于哪条通道，也记得 TeleAI 不认 codex
        // 自带的 web_search 工具（整轮 400）；没有登记时才回落到面板自己的目录。
        const hubProvider = hubProviderOf(config, model)
        if (hubProvider) {
          modelArgs.push('-c', `model_provider="${hubProvider.key}"`)
          if (hubProvider.key === 'teleai') modelArgs.push('-c', 'web_search="disabled"')
        } else {
          const route = codexModelRoute(codexHome(config.codexPath), model)
          if (route) {
            modelArgs.push('-c', `model_provider="${route.provider}"`)
            if (route.webSearch) modelArgs.push('-c', `web_search="${route.webSearch}"`)
          }
        }
      }
      // How much the CLI may do without asking. For claude the default mode now
      // reaches the panel's approval card (see approvalMcpSetup): it asks, the
      // human clicks, the parked tool call resumes. The deny list still wins
      // outright — those paths are never offered to the human at all.
      const permission = requestedPermission
      // Guardrails instead of approvals: the user grants full permission and does
      // not want to be asked, so what keeps the secrets safe is a deny list that
      // Claude honours even under --permission-mode bypassPermissions (verified:
      // a blocked Read is refused, not prompted). --settings merges our file with
      // the project's own settings rather than replacing them.
      const guardrails = cli === 'claude' ? claudeGuardrailsPath(config) : ''
      const guardrailArgs = guardrails ? ['--settings', guardrails] : []
      const permissionArgs = cli === 'claude'
        ? [...(permission ? ['--permission-mode', permission] : []), ...guardrailArgs, ...(approval?.args ?? [])]
        : cli === 'hermes'
          ? (permission === 'full' ? ['--yolo'] : [])
          : cli === 'pi'
            // Pi has no per-call approval gate at all: every tool runs with the
            // OS permissions of the process, so there is nothing to "open".
            // Its one gate is project trust (does cwd/.pi load?), which a -p run
            // cannot answer interactively — -a answers it for us.
            ? (permission === 'trust' ? ['-a'] : [])
            : cli === 'opencode'
              // opencode asks before it edits/runs; --auto approves everything
              // that is not explicitly denied, which matches the panel's
              // "完全放行" setting.
              ? (permission === 'full' ? ['--auto'] : [])
              : cli === 'mcode'
                // mcode's own policy names: smart (its default, and what an
                // unattended run gets when the panel passes nothing), full =
                // the panel's "完全放行". `ask` needs a TUI/ACP host and `off` is
                // deliberately not offered: the panel never maps a permission
                // level it has not verified.
                ? (permission === 'full' ? ['--permission', 'full'] : [])
                : cli === 'kimi'
                  // Kimi 的 -p（非交互）固定走自己的 auto 权限并按配置里的 deny
                  // 规则拦截；官方明确它不能与 --yolo/--auto/--plan 同用，也没有
                  // 逐次运行的权限档位开关，所以这里什么都不传（传了反而整轮被拒）。
                  ? []
                  : (permission === 'full' ? ['--dangerously-bypass-approvals-and-sandbox'] : [])
      // Thinking depth, per CLI — each one spells it differently:
      // claude `--effort <low…max>`, pi `--thinking <off…max>`,
      // openclaw `--thinking <off…high>`, hermes `--reasoning <none…ultra>`,
      // codex `-c model_reasoning_effort="<…>"`, opencode `--variant <…>`,
      // mcode `--effort <low…max>`；Kimi 无头模式没有逐轮思考档位参数（实测 --help
      // 无此旗标），它的档位由自己的 config.toml `[thinking] effort` 决定：面板不传
      // thinking 旗标，而是在起进程前把 UI 选中的档位写进那个文件（见下方 kimi 块）。
      // 对话页没单独指定档位时，沿用「模型枢纽 → 席位分配」里保存的该席默认档位。
      // （只对六个枢纽席位生效；mcode 直连、不进枢纽 state。）
      let thinking = typeof body.thinking === 'string' ? body.thinking.trim().slice(0, 12) : ''
      if ((!thinking || thinking === 'default') && cli !== 'mcode' && cli !== 'kimi') {
        const seatEffort = String(readHubState().seats?.[cli]?.effort ?? '').trim().slice(0, 12)
        if (seatEffort) thinking = seatEffort
      }
      const thinkingArgs = !thinking || thinking === 'default'
        ? []
        : cli === 'claude' ? ['--effort', thinking]
          : cli === 'pi' || cli === 'openclaw' ? ['--thinking', thinking]
            : cli === 'hermes' ? ['--reasoning', thinking]
              : cli === 'opencode' ? ['--variant', thinking]
                : cli === 'codex' ? ['-c', `model_reasoning_effort="${thinking}"`]
                  : cli === 'mcode' && MCODE_EFFORTS.includes(thinking) ? ['--effort', thinking]
                    : cli === 'kimi' ? []
                      : []
      // Kimi Code：`-p` 没有逐轮思考旗标，唯一生效的通道是它自己的 config.toml
      // `[thinking] effort`。UI 选了档位就把它落进文件再起进程（已一致时不写盘）；
      // 留空/跟随 CLI 时不动文件（UI 选「跟随 CLI」的瞬间已由 /kimi-thinking 还原）。
      if (cli === 'kimi') {
        if (thinking === 'default') thinking = ''
        if (thinking) {
          try {
            setKimiThinking(config, thinking)
          } catch (error) {
            log(`kimi thinking 写入失败：${String(error?.message ?? error)}`)
            send({ kind: 'error', text: `Kimi 的思维档位没能写进它的 config.toml：${String(error?.message ?? error)}` })
            send({ kind: 'done', code: 0 })
            res.end()
            return
          }
        }
      }
      const images = (Array.isArray(body.images) ? body.images.slice(0, 4) : [])
        .map(parseImageData)
      let imageDir
      let imageFiles = []
      if (images.length) {
        imageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ai-panel-'))
        imageFiles = images.map((image, index) => {
          const file = path.join(imageDir, `image-${index}.${IMAGE_EXT[image.mediaType] ?? 'png'}`)
          fs.writeFileSync(file, image.buffer)
          return file
        })
      }
      const cleanupImages = () => {
        if (!imageDir) return
        try { fs.rmSync(imageDir, { recursive: true, force: true }) } catch { /* best effort */ }
      }
      // `-i` takes a variadic list, so it would swallow the prompt; the attached
      // `--image=<file>` form binds exactly one value.
      const imageArgs = cli === 'codex' && imageFiles.length
        ? imageFiles.map((file) => `--image=${file}`)
        : []
      // Claude always reads stream-json on stdin: that is what makes a mid-turn
      // message possible (verified: a second user record lands after the current
      // assistant turn finishes). Images ride along in the same record.
      const claudeInput = cli === 'claude'

      // Both CLIs resume natively by id; replaying the transcript into a fresh
      // prompt is only the fallback when a panel thread has no id yet.
      // Hermes is a third shape: one-shot chat on stdout, session id on stderr.
      const hermesImageArgs = cli === 'hermes' && imageFiles.length ? ['--image', imageFiles[0]] : []
      // mcode attaches files with a repeatable `--file <path>` (0.8.2: up to 20
      // files, 100 MB in total; the extension picks the mime, so the panel's
      // png/jpg/webp/gif arrive as `type: "image"`). Without it the pictures were
      // written to a temp dir and then silently dropped while the bubble still
      // showed them.
      const mcodeFileArgs = cli === 'mcode' && imageFiles.length
        ? imageFiles.flatMap((file) => ['--file', file])
        : []
      // Pi: print mode with a JSON event stream; it resumes by its own session id.
      const piEntry = cli === 'pi'
        ? path.join(path.dirname(config.piPath), 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'cli.js')
        : ''
      // rpc mode, not json: it reads JSONL commands from stdin, which is the only
      // shape that accepts a "steer" while a turn is running. The event stream on
      // stdout is the same session-event format the json parser already handles.
      const piArgs = ['--mode', 'rpc', ...modelArgs, ...thinkingArgs, ...permissionArgs, ...(piSession ? ['--session-id', piSession] : [])]
      // OpenClaw: one agent turn through the standing gateway (it owns the
      // state database, answers in seconds); --local is only the fallback when
      // the daemon is not up.
      // A cold gateway takes ~40s before it answers anything, and the turn is not
      // streaming, so without a line here the panel looks dead the whole time.
      if (cli === 'openclaw') send({ kind: 'tool', name: '网关', detail: '检查中…（没起来的话首次要等 40 秒左右）' })
      const openclawReady = cli === 'openclaw' ? await ensureGateway(config, exe) : false
      if (cli === 'openclaw') {
        send({
          kind: 'tool',
          name: '网关',
          detail: openclawReady ? '已就绪，开始这一轮' : '没起来，退回单进程（慢且可能撞锁）',
        })
      }
      const openclawArgs = ['agent', ...(openclawReady ? [] : ['--local']), '--json', '-m', outgoing, ...modelArgs, ...thinkingArgs, ...(sessionId ? ['--session-id', sessionId] : [])]
      // mcode exec: one JSON object per line on stdout (`--output-format
      // stream-json`), `--cwd` is the panel's working directory, and `--session
      // <id>` runs inside an existing active session (its own `mvs_…` id, which
      // the panel stores per thread). The prompt goes in on STDIN (`--input -`,
      // UTF-8) for the same reason as codex/opencode: argv reaches a Windows
      // child through the ANSI code page and mangles Chinese.
      // ★ Only `--input -` makes mcode read stdin; without it an unattended run
      //   never waits for input at all.
      // ★ Safety caps: `--timeout` / `--max-steps` come from the panel config
      //   (empty / 0 disables them) and are shape-checked here so a typo can
      //   never turn into another argv word.
      // ★ The unit set must match mcode's own parser (0.8.2): `^(\d+)(ms|s|m|h)?$`,
      //   where a missing unit counts as *milliseconds*. `1d` is rejected outright
      //   ("--timeout must be a positive duration such as 500ms, 30s, or 2m") and
      //   used to kill the whole turn, while `500ms` was dropped silently. A unit
      //   is required here so `30` can never become a 30 ms timeout.
      const mcodeTimeout = /^\d+(ms|[smh])$/i.test(String(config.mcodeTimeout ?? '').trim())
        ? String(config.mcodeTimeout).trim()
        : ''
      const mcodeMaxSteps = Number(config.mcodeMaxSteps ?? 0) > 0 ? String(Math.floor(Number(config.mcodeMaxSteps))) : ''
      const mcodeArgs = [
        'exec',
        '--output-format', 'stream-json',
        '--cwd', cwd,
        ...(mcodeSession ? ['--session', mcodeSession] : []),
        ...modelArgs,
        ...thinkingArgs,
        ...permissionArgs,
        ...(mcodeTimeout ? ['--timeout', mcodeTimeout] : []),
        ...(mcodeMaxSteps ? ['--max-steps', mcodeMaxSteps] : []),
        ...mcodeFileArgs,
        '--input', '-',
      ]
      // Kimi Code：无头单轮，prompt 走 stdin（UTF-8，绝不放 argv）；`-S` 续原生会话，
      // `--model` 传它 config.toml 里的模型别名。权限与思考都不走命令行（见上；
      // 思考档位已由 setKimiThinking 写进 config.toml `[thinking] effort`）。
      const kimiArgs = ['-p', '--stdin', '--output-format', 'stream-json', ...modelArgs, ...(sessionId ? ['-S', sessionId] : [])]
      const args = cli === 'openclaw'
        ? openclawArgs
        : cli === 'hermes'
        ? ['chat', '-q', outgoing, '--oneshot', '-Q', ...modelArgs, ...thinkingArgs, ...permissionArgs, ...(sessionId ? ['--resume', sessionId] : []), ...hermesImageArgs]
        : cli === 'pi'
          ? piArgs
          : cli === 'opencode'
          // opencode run + JSON events; the message goes on stdin (argv is handed
          // to a native exe through the ANSI code page, which mangles Chinese).
          ? ['run', '--format', 'json', '--thinking', ...modelArgs, ...thinkingArgs, ...permissionArgs, ...(sessionId ? ['--session', sessionId] : [])]
          : cli === 'mcode'
            ? mcodeArgs
            : cli === 'kimi'
              ? kimiArgs
              : cli === 'claude'
          ? ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...modelArgs, ...thinkingArgs, ...permissionArgs, ...(sessionId ? ['--resume', sessionId] : [])]
          : codexSession
            ? ['--no-daemon', 'exec', 'resume', '--skip-git-repo-check', '--json', ...modelArgs, ...thinkingArgs, ...permissionArgs, ...imageArgs, '--trust', codexSession, '-']
            // `--trust` is needed: without it codex refuses the project's own
            // config and every shell/MCP tool is blocked ("Untrusted project-local
            // configuration is disabled").
            // ★ The prompt goes in on STDIN (`-`), never as an argv word: Windows
            // hands argv to a native exe through the ANSI code page, so the child
            // received `??????????` instead of the Chinese text. Stdin is read as
            // UTF-8 and survives intact (verified with a round-trip echo).
            // ★ Do NOT put `--` before that `-`: with option parsing already
            // terminated, codex treats the lone `-` as a literal prompt word and
            // reads nothing from stdin (`exit null`, no output). `-` must be seen
            // as a value so the CLI turns it into "read stdin".
            : ['--no-daemon', 'exec', '--skip-git-repo-check', '--json', ...modelArgs, ...thinkingArgs, ...permissionArgs, ...imageArgs, '--trust', '-']
      const env = { ...process.env }
      if (cli === 'claude' && approval) {
        // Claude Code 的 MCP 工具调用默认约 60 秒超时，而审批提示走的正是这个
        // MCP 调用：把额度提到 135 秒，与上面 120 秒的审批等待对齐，远端的飞书
        // 审批卡才有时间被人点到（2026-12-26 加的飞书审批）。
        env.MCP_TOOL_TIMEOUT = '135000'
        env.MCP_TIMEOUT = '135000'
      }
      // codex reads its config from CODEX_HOME. The old launcher was a shim exe
      // that set it internally; now that the real binary is spawned directly, the
      // panel must pass it or codex falls back to ~/.codex and calls OpenAI
      // itself (403 "Country, region, or territory not supported").
      if (cli === 'codex') {
        const home = codexHome(config.codexPath)
        if (home) env.CODEX_HOME = home
      }
      if ((cli === 'codex' || cli === 'openclaw' || cli === 'mcode') && !env.MINIMAX_API_KEY) {
        const key = minimaxKey(config)
        if (key) env.MINIMAX_API_KEY = key
      }
      // Pi picks its provider by credential: the CN key selects minimax-cn.
      if (cli === 'pi' && !env.MINIMAX_CN_API_KEY) {
        const key = minimaxKey(config)
        if (key) env.MINIMAX_CN_API_KEY = key
      }
      const vtKey = vectideKey()
      if (vtKey) {
        // Unconditionally, not "only when unset": this host's environment still
        // carries an older VECTIDE_API_KEY that vectide answers 401 to, and
        // "inherit unless present" silently kept passing that dead key on.
        // pi reads its provider key from the environment (`$VECTIDE_API_KEY`
        // interpolation in ~/.pi/agent/models.json); codex needs it for the
        // vectide provider block. Claude Code gets its key from settings.json.
        if (cli === 'codex' || cli === 'pi' || cli === 'opencode' || cli === 'hermes') env.VECTIDE_API_KEY = vtKey
      }
      // Same idea for TeleAI: four CLIs reference TELEAI_API_KEY by name in their
      // own config, so the panel only supplies the value.
      const tlKey = teleaiKey()
      if (tlKey
        && (cli === 'codex' || cli === 'pi' || cli === 'opencode' || cli === 'openclaw')) {
        env.TELEAI_API_KEY = tlKey
      }
      // 模型中心：三条通道的 key 统一注入（值只存在 DSH 凭据库一处，这里只按
      // 配置里的名字去取），六家一视同仁 —— 换 key 只改凭据库，不必逐家动配置。
      if (HUB_CLIS.includes(cli)) {
        for (const provider of hubProviders(config)) {
          const value = credentialValue(provider.apiKeyEnv)
          if (value) env[provider.apiKeyEnv] = value
        }
        // 模型枢纽：每席独立 apihub 令牌覆盖共享的 router 令牌（Claude 还走自己的 settings.json）。
        const seatTok = hubSeatToken(cli)
        if (seatTok) env[routerTokenEnv(config)] = seatTok
      }
      // Kimi Code：它自己的 config.toml 用 `api_key_env = "LLM_ROUTER_KEY"` 指到环境变量；
      // 面板只在启动子进程时把这个值放进环境（不落盘、不回显）。Kimi 是枢纽第七席，
      // 优先注入它自己的席位令牌；还没分配席位令牌时回落到 DSH 凭据库里的公共 router 令牌。
      if (cli === 'kimi') {
        const routerKey = hubSeatToken('kimi') || credentialValue(routerTokenEnv(config))
        if (routerKey) env[routerTokenEnv(config)] = routerKey
      }
      // claude 只能有一个通道在生效，而且它的 settings.json 会盖过环境变量，
      // 所以这里**把选中的通道 + 模型写进它自己的配置**再起进程 —— 换模型等于
      // 让它自己的配置跟着变（写前备份，其它键原样保留）。
      if (cli === 'claude') {
        const picked = hubProviderOf(config, model)
        if (picked) {
          const bare = model.includes('/') ? model.split('/').pop() : model
          try {
            applyClaude(hubProviders(config), config, picked.key, bare || picked.models[0], { token: hubSeatToken('claude') })
          } catch (error) {
            log(`claude 模型写入失败：${String(error?.message ?? error)}`)
          }
        }
      }

      // mcode's private data root. Unset = its default (`~/.minimax`), which the
      // desktop app shares; when the user wants the two kept apart they point
      // this at a directory of their own and every panel run stays inside it.
      if (cli === 'mcode') {
        const dataDir = typeof config.mcodeDataDir === 'string' ? config.mcodeDataDir.trim() : ''
        if (dataDir) {
          env.MINIMAX_DATA_DIR = dataDir
          env.MAVIS_DATA_DIR = dataDir
        }
      }

      log(`chat ${cli}${sessionId ? ' (resume)' : ''} in ${cwd}${cli === 'openclaw' ? ` via ${exe}` : ''}`)
      const startedAt = Date.now()
      // .cmd shims need cmd.exe, so run pi/openclaw's real entry with the host's Node.
      const piRunnable = cli === 'pi' && Boolean(piEntry) && fs.existsSync(piEntry)
      const openclawRunnable = cli === 'openclaw' && fs.existsSync(exe)
      // A discovered install is usually an npm `.cmd` shim, which modern Node
      // refuses to spawn; run whatever the shim itself runs (its .exe, or its
      // JavaScript entry under the host's Node — pipes are fine there).
      const shimTarget = piRunnable || openclawRunnable ? null : resolveShim(exe)
      const shimIsScript = Boolean(shimTarget) && !/\.exe$/i.test(shimTarget)
      const nodeRunnable = piRunnable || openclawRunnable || shimIsScript
      // ★ mcode is the one case where the host's Node is NOT enough: its package
      // carries a native module built against the Node that installed it, and
      // Electron-as-node refuses to load it ("compiled against a different
      // Node.js version … NODE_MODULE_VERSION"). Verified 2026-12-05: the same
      // `mcode exec` fails under Electron-as-node and succeeds under a real
      // node.exe. So its JavaScript entry runs under the real node.exe the
      // terminal tab already uses (PATH first, never a hard-coded machine path).
      // A configured `mcodePath` may point straight at the package's cli.js
      // instead of the npm shim — that is the only sensible value once the CLI
      // is installed into a private npm prefix, and there is no `.cmd` for
      // discover.js to unpack. Spawning a .js path directly makes Windows throw
      // and kills the SSE connection, so treat it exactly like a shim-unpacked
      // script: run it with the real node.exe.
      const directScript = cli === 'mcode' && /\.(c|m)?js$/i.test(exe) && fs.existsSync(exe)
      const mcodeEntry = cli === 'mcode'
        ? (shimIsScript ? shimTarget : (directScript ? exe : ''))
        : ''
      const mcodeRunnable = Boolean(mcodeEntry)
      // Kimi 的入口也是纯 .mjs，且要求 Node >= 24.15：与 mcode 一样用真实的 node.exe
      // （不是 Electron-as-node）启动 shim 解析出来的脚本 / 直接配置的 main.mjs。
      const kimiDirectScript = cli === 'kimi' && /\.(c|m)?js$/i.test(exe) && fs.existsSync(exe)
      const kimiEntry = cli === 'kimi' ? (shimIsScript ? shimTarget : (kimiDirectScript ? exe : '')) : ''
      const kimiRunnable = Boolean(kimiEntry)
      const spawnExe = mcodeRunnable || kimiRunnable ? nodeForPty() : nodeRunnable ? process.execPath : (shimTarget || exe)
      const spawnArgs = piRunnable ? [piEntry, ...args]
        // `exe` is the *resolved* entry (it may have fallen back to the npm
        // global dir when the dedicated prefix was emptied again); spawning the
        // configured path here instead was a module-not-found waiting to happen.
        : openclawRunnable ? [exe, ...args]
          : mcodeRunnable ? [mcodeEntry, ...args]
            : kimiRunnable ? [kimiEntry, ...args]
              : shimIsScript ? [shimTarget, ...args]
                : args
      // ELECTRON_RUN_AS_NODE only means something to the Electron binary itself;
      // a real node.exe gets the environment untouched.
      const spawnEnv = nodeRunnable && !mcodeRunnable && !kimiRunnable ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env
      // Pi must not see a global MiniMax key: it would win over the CN provider.
      if (cli === 'pi' && spawnEnv.MINIMAX_API_KEY) delete spawnEnv.MINIMAX_API_KEY
      const codexStdin = args.includes('-') && args[args.length - 1] === '-'
      const opencodeStdin = cli === 'opencode'
      const mcodeStdin = cli === 'mcode'
      const kimiStdin = cli === 'kimi'
      if (mcodeFreshNote) send({ kind: 'notice', text: mcodeFreshNote })
      // ★ 这条提示以前只赋值从未发送（2026-12-16 发现的存量 bug）：换通道自动新开
      //   会话时用户看不到原因，只觉得「怎么突然失忆了」。现在照 mcode 的样子发出去。
      if (codexFreshNote) send({ kind: 'notice', text: codexFreshNote })
      const child = spawn(spawnExe, spawnArgs, {
        cwd, env: spawnEnv, windowsHide: true,
        stdio: [claudeInput || codexStdin || opencodeStdin || mcodeStdin || kimiStdin || cli === 'pi' ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      })
      child.panelStartedAt = Date.now()
      child.panelRunToken = botRunToken
      LIVE_CHILDREN.add(child)
      BUSY_CLI.set(cli, child)
      if (botRunToken && BOT_ABORTED.has(botRunToken)) {
        // The cap fired between the check above and this spawn: stop immediately.
        killTree(child)
      }
      const startedStat = Date.now()
      const stat = botStat(cli)
      stat.turns += 1
      const release = () => {
        LIVE_CHILDREN.delete(child)
        if (BUSY_CLI.get(cli) === child) BUSY_CLI.delete(cli)
        if (STEERABLE.get(cli) === child) STEERABLE.delete(cli)
      }
      /**
       * Close this turn's stdin: claude and pi keep it open only so a mid-turn
       * message can be written to it, and the process will not exit until it is
       * closed. Called when the turn's terminal event arrives.
       */
      const endInput = () => {
        if (STEERABLE.get(cli) === child) STEERABLE.delete(cli)
        try { child.stdin?.end() } catch { /* already gone */ }
      }

      // stdin stays open on purpose: it is the channel a mid-turn message uses.
      if (cli === 'claude' || cli === 'pi') STEERABLE.set(cli, child)
      if (claudeInput) {
        const content = [{ type: 'text', text: outgoing }]
        for (const image of images) {
          content.push({
            type: 'image',
            source: { type: 'base64', media_type: image.mediaType, data: image.buffer.toString('base64') },
          })
        }
        try {
          child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`)
        } catch { /* the CLI may have exited already */ }
      } else if (cli === 'pi') {
        try {
          child.stdin.write(`${JSON.stringify({ type: 'prompt', message: outgoing })}\n`)
        } catch { /* the CLI may have exited already */ }
      } else if (codexStdin) {
        // See the argv comment above: a native exe on Windows receives argv
        // through the ANSI code page, which destroys CJK. Stdin is UTF-8.
        try {
          // ★ 2026-12-20：resume 已有原生会话上下文，只发本轮新消息。旧代码把
          //   withHistory（整段面板历史，约 12KB）又塞进每次 resume，既浪费
          //   token，又让 rollout 里的 UserMessage 变成一坨历史回放，无法和
          //   终端对话同步。只有新建会话时才需要 replay 历史。
          child.stdin.write(codexSession ? outgoing : withHistory(outgoing, body.history, config.maxHistoryChars), 'utf8')
          child.stdin.end()
        } catch { /* the CLI may have exited already */ }
      } else if (opencodeStdin) {
        // Same reason as codex: the prompt goes over stdin as UTF-8, never argv.
        try {
          child.stdin.write(withHistory(outgoing, body.history, config.maxHistoryChars), 'utf8')
          child.stdin.end()
        } catch { /* the CLI may have exited already */ }
      } else if (mcodeStdin) {
        // mcode resumes natively by session id, so the prompt is the bare
        // message — replaying the transcript would duplicate what it already has.
        // Only when the panel had to drop a stale session id does it replay, so
        // the thread keeps its context inside the fresh session.
        const text = mcodeSession ? outgoing : withHistory(outgoing, body.history, config.maxHistoryChars)
        try {
          child.stdin.write(text, 'utf8')
          child.stdin.end()
        } catch { /* the CLI may have exited already */ }
      } else if (kimiStdin) {
        // Kimi resumes natively by session id; only a brand-new session needs the
        // panel transcript replayed. UTF-8 through stdin, never argv.
        const text = sessionId ? outgoing : withHistory(outgoing, body.history, config.maxHistoryChars)
        try {
          child.stdin.write(text, 'utf8')
          child.stdin.end()
        } catch { /* the CLI may have exited already */ }
      }

      let buffer = ''
      let rawOut = ''
      // mcode reports an invocation refusal on one stream or the other depending
      // on where it failed; keep a tail of stdout too so the reason is never lost.
      let mcodeRaw = ''
      let sawResult = false
      // ★ 2026-12-27：有明确正常终结事件的那几席，不能把「进程碰巧退出 0」
      // 当作答复完整。Claude/Codex/Pi/mcode 只有收到各自成功的收尾信号才算完成；
      // 半途断掉但退出码为 0 时，共用输出保护层会把已流出的正文判成半成品。
      let completedNormally = false
      let payloadFailure = ''
      let stderrTail = ''
      // A turn must be finalized exactly once. Codex can emit turn.completed and
      // then keep the process alive (observed: resume of a long thread stayed at
      // "Wait/UserRequest" for hours after task_complete). The SSE response and
      // BUSY_CLI must not depend on that stuck process finally exiting.
      let finalized = false
      let finalizeTurn = null
      let orphanTimer = null

      // Long tasks go quiet for minutes (a build, a slow tool), and the CLI is
      // still working. What means "stuck" is *no output at all*, so the watchdog
      // is re-armed on every chunk instead of capping the whole run: the panel
      // used to report "timeout after 180000ms" while the CLI was still working.
      const idleMs = Number(config.idleTimeoutMs ?? config.timeoutMs ?? 0)
      // A CLI repeats its session id on every message; the panel only needs it
      // once, and re-sending hundreds of identical events bloated the stream.
      let lastSession
      const sendSession = (id) => {
        const value = String(id ?? '').trim()
        if (!value || value === lastSession) return
        lastSession = value
        // 审批跟进：原生 sessionId 是「全部允许」的作用域。第一轮开始时它由
        // CLI 在 init/session 事件里给出，记到本轮审批簿上；若此前已经点了
        // 全部允许，这里同时把这条会话加入内存免审批集合。
        const currentApprovalTurn = APPROVAL_TURNS.get(turnId)
        if (currentApprovalTurn) {
          currentApprovalTurn.sessionId = value
          if (currentApprovalTurn.allowAll) AUTO_ALLOW_CLAUDE_SESSIONS.add(value)
        }
        if (cli === 'mcode') rememberMcodeSession(value, cwd)
        // 记住 codex 这条会话开在哪条通道上（换通道时不能 resume）。
        if (cli === 'codex') CODEX_SESSION_PROVIDER.set(value, hubProviderOf(config, model)?.key ?? '')
        send({ kind: 'session', id: value })
      }
      let idleTimer
      const armIdle = () => {
        if (!Number.isFinite(idleMs) || idleMs <= 0) return
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => {
          send({ kind: 'error', text: `已经 ${Math.round(idleMs / 1000)} 秒没有任何输出，判定卡住，已停止这一轮` })
          killTree(child)
        }, idleMs)
      }
      const disarmIdle = () => clearTimeout(idleTimer)
      armIdle()

      // ★ 2026-12-22：收尾不再只依赖子进程退出（Codex 0.177.4 在 turn.completed 后
      // 僵住就是这个根因）。每个席位用它自己的「本轮结束」信号收尾，进程若还赖着
      // 不走，给正常退出留一段宽限期后回收。宽限期要比最慢的正常退出长：实测
      // claude result→exit 约 2.3s、pi 1.2s、mcode 0.1s，所以非 codex 席给 8s。
      let reapTimer = null
      const scheduleReap = (graceMs = 8000) => {
        if (reapTimer) return
        reapTimer = setTimeout(() => {
          if (child.exitCode === null && !child.killed) {
            log(`chat ${cli}: 本轮已结束，但进程 ${child.pid} 仍未退出，已回收`)
            killTree(child)
          }
        }, graceMs)
        if (typeof reapTimer.unref === 'function') reapTimer.unref()
      }
      /** 席位已报告本轮结束：幂等收尾（清 busy、发 done、关 SSE），并安排回收赖着不走的进程。 */
      const completeTurn = (code = 0, graceMs = 8000) => {
        endInput()
        finalizeTurn?.(code, false)
        scheduleReap(graceMs)
      }

      // mcode's stream-json is dispatched on `type` only (unknown types are
      // ignored), so it lives in its own parser instead of the shared branch
      // chain below — see createMcodeParser.
      const mcodeParser = cli === 'mcode' ? createMcodeParser(send, sendSession) : null
      const kimiParser = cli === 'kimi' ? createKimiParser(send, sendSession) : null

      /** Turn one JSON line into panel events. */
      const handleLine = (line) => {
        if (kimiParser) {
          // `session.resume_hint` 是 Kimi 自己的「本轮结束」信号：收到即视为成功收尾并
          // 释放席位（进程若还赖着，completeTurn 的宽限期后回收）；其它行只产出事件。
          if (kimiParser.line(line)) {
            sawResult = true
            if (kimiParser.succeeded) completedNormally = true
            completeTurn(0)
          }
          return
        }
        if (mcodeParser) {
          // `exec.completed` is the run's own verdict: from then on the panel
          // treats the turn as "the CLI reported a result" (the exit code is
          // still checked on close). The parser does its own JSON parsing, so
          // it sees every line — including ones that are not JSON at all.
          if (mcodeParser.line(line)) {
            // exec.completed 是 mcode 自己的「本轮结束」判定；不再等进程退出。
            sawResult = true
            if (mcodeParser.succeeded) completedNormally = true
            completeTurn(0)
          }
          return
        }
        const text = line.trim()
        if (!text.startsWith('{')) return
        let event
        try { event = JSON.parse(text) } catch { return }

        if (cli === 'opencode') {
          // opencode run --format json: one JSON object per event, each carrying
          // sessionID; text/reasoning arrive as whole parts, tool calls as
          // tool_use with a completed state object.
          if (event.sessionID) sendSession(String(event.sessionID))
          const part = event.part ?? {}
          if (event.type === 'text' && part.text) send({ kind: 'text', text: String(part.text) })
          if (event.type === 'reasoning' && part.text) send({ kind: 'thinking', text: String(part.text).slice(0, 4000) })
          if (event.type === 'tool_use') {
            const input = part.state?.input ?? {}
            const file = input.filePath || input.path || ''
            const detail = file || input.command || input.pattern || part.state?.title || ''
            send({ kind: 'tool', name: String(part.tool ?? 'tool'), detail: String(detail).slice(0, 200), args: (() => { try { return JSON.stringify(input).slice(0, 6000) } catch { return '' } })() })
            const patch = input.patch || part.state?.metadata?.diff
            if (typeof patch === 'string' && patch.trim() && file) send({ kind: 'diff', path: file, patch: clipText(patch) })
          }
          if (event.type === 'step_finish') {
            const tokens = part.tokens ?? {}
            send({
              kind: 'usage',
              usage: {
                input: tokens.input ?? null,
                output: tokens.output ?? null,
                cacheRead: tokens.cache?.read ?? null,
                cacheWrite: tokens.cache?.write ?? null,
                durationMs: null,
              },
            })
            if (part.cost) send({ kind: 'result', cost: part.cost })
          }
          if (event.type === 'error') {
            const message = event.error?.data?.message || event.error?.name || 'opencode 报错'
            send({ kind: 'error', text: String(message).slice(0, 400) })
          }
          return
        }

        if (cli === 'pi') {
          // Pi's --mode json stream: session ids, assistant message_end, tool starts.
          if (event.type === 'session' && event.id) sendSession(event.id)
          if (event.type === 'message_end' && event.message?.role === 'assistant') {
            const parts = Array.isArray(event.message.content) ? event.message.content : []
            const text = parts.filter((part) => part?.type === 'text' && part.text).map((part) => part.text).join('')
            if (text) send({ kind: 'text', text })
            // Reasoning blocks (pi keeps them in the same content array): folded
            // in the panel, never mixed into the answer.
            const think = parts
              .filter((part) => part && (part.type === 'thinking' || part.type === 'reasoning'))
              .map((part) => String(part.thinking ?? part.text ?? ''))
              .filter(Boolean)
              .join('\n\n')
            if (think) send({ kind: 'thinking', text: think.slice(0, 4000) })
            // ★ 2026-12-27 协议审计：Pi 的 message.stopReason 还可能是 length /
            // error / aborted（pi-ai StopReason）。以前只认 errorMessage；即使
            // 被截断或中止，只要没带这个字段，半截正文就会当正常答复显示。
            const piFailure = piMessageFailure(event.message)
            if (piFailure) send({ kind: 'error', text: piFailure })
            const usage = event.message.usage
            if (usage) {
              send({
                kind: 'usage',
                usage: {
                  input: usage.input ?? null,
                  output: usage.output ?? null,
                  cacheRead: usage.cacheRead ?? null,
                  cacheWrite: usage.cacheWrite ?? null,
                  durationMs: event.message.durationMs ?? null,
                },
              })
            }
          }
          if (event.type === 'agent_settled') {
            // pi 本轮结束：关 stdin 让它自然退出；收尾与回收不再等它真的退出。
            if (event.aborted === true) {
              send({ kind: 'error', text: 'Pi 这一轮在中途被中止，没有给出完整答复' })
            } else {
              completedNormally = true
            }
            completeTurn(0)
            return
          }
          if (/^compaction/.test(String(event.type ?? ''))) {
            send({ kind: 'notice', text: '上下文已压缩（pi 自己的上下文被裁剪，气泡里的历史仍完整）' })
            return
          }
          if (event.type === 'tool_execution_start' || event.type === 'tool_start') {
            const detail = event.args?.command ?? event.args?.path ?? ''
            send({ kind: 'tool', name: event.toolName ?? event.name ?? 'tool', detail: String(detail).slice(0, 200) })
          }
          return
        }

        if (cli === 'claude') {
          if (event.type === 'system' && event.session_id) sendSession(event.session_id)
          // Compaction boundary: the CLI trimmed its own context. Say so instead
          // of letting the transcript silently drift from what the model sees.
          if (event.type === 'system' && /compact/i.test(String(event.subtype ?? ''))) {
            send({ kind: 'notice', text: '上下文已压缩（CLI 自己的上下文被裁剪，气泡里的历史仍完整）' })
          }
          if (event.type === 'assistant') {
            for (const block of event.message?.content ?? []) {
              if (block.type === 'text' && block.text) send({ kind: 'text', text: block.text })
              // Extended thinking: show it as a foldable "思考" block, never as the answer.
              if (block.type === 'thinking' && (block.thinking || block.text)) {
                send({ kind: 'thinking', text: String(block.thinking ?? block.text).slice(0, 4000) })
              }
              if (block.type === 'tool_use') {
                const input = block.input ?? {}
                const detail = input.command ?? input.file_path ?? input.pattern ?? input.description ?? ''
                // `args` carries the whole input (clipped): the panel needs it to
                // draw native-looking cards — TodoWrite checklists, plan steps,
                // and the "which file / which command" line each tool shows.
                let args = ''
                try { args = JSON.stringify(input) } catch { args = '' }
                send({
                  kind: 'tool',
                  name: block.name ?? 'tool',
                  detail: String(detail).slice(0, 200),
                  args: args.slice(0, 6000),
                })
                // Edits carry the change itself: send it so the panel can draw a diff.
                const path = typeof input.file_path === 'string' ? input.file_path : ''
                const before = typeof input.old_string === 'string' ? input.old_string : undefined
                const after = typeof input.new_string === 'string' ? input.new_string
                  : typeof input.content === 'string' ? input.content : undefined
                if (path && after !== undefined) {
                  send({
                    kind: 'diff',
                    path,
                    before: clipText(before ?? ''),
                    after: clipText(after),
                  })
                }
              }
            }
          }
          if (event.type === 'result') {
            sawResult = true
            if (event.session_id) sendSession(event.session_id)
            // Usage rides along so the panel can show the same stats line the
            // host UI has: turns, tokens, cache hit rate, speed, cost.
            const usage = event.usage ?? {}
            const failed = event.is_error === true
            if (!failed) completedNormally = true
            if (failed) {
              const detail = typeof event.result === 'string' && event.result.trim()
                ? event.result
                : (Array.isArray(event.errors) && event.errors.length
                  ? event.errors.map((item) => typeof item === 'string' ? item : (item?.message ?? '')).filter(Boolean).join('\n')
                  : (event.subtype ? `Claude Code reported: ${event.subtype}` : 'Claude Code reported an unsuccessful result'))
              send({ kind: 'error', text: String(detail || 'Claude Code reported an unsuccessful result').slice(0, 400) })
            }
            send({
              kind: 'result',
              ok: !failed,
              ...(failed ? { error: String(event.result || event.subtype || 'Claude Code failed').slice(0, 400) } : {}),
              cost: event.total_cost_usd ?? null,
              turns: event.num_turns ?? null,
              usage: {
                input: usage.input_tokens ?? null,
                output: usage.output_tokens ?? null,
                cacheRead: usage.cache_read_input_tokens ?? null,
                cacheWrite: usage.cache_creation_input_tokens ?? null,
                durationMs: event.duration_ms ?? null,
              },
            })
            // result 是 claude 自己的「本轮结束」判定（错误也在 result 里带 is_error）。
            completeTurn(0)
          }
          return
        }

        // codex --json
        if (event.type === 'thread.started' && event.thread_id) sendSession(event.thread_id)
        if (event.type === 'item.completed') {
          const item = event.item ?? {}
          if (item.type === 'agent_message' && item.text) send({ kind: 'text', text: item.text })
          else if (item.type === 'reasoning') {
            const raw = item.text ?? (Array.isArray(item.summary)
              ? item.summary.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('\n')
              : '')
            if (raw) send({ kind: 'thinking', text: String(raw).slice(0, 4000) })
          }
          else if (item.type === 'command_execution' && item.command) send({ kind: 'tool', name: 'shell', detail: String(item.command).slice(0, 200) })
          else if (item.type === 'file_change') {
            const path = String(item.path ?? item.file_path ?? '')
            send({ kind: 'tool', name: 'edit', detail: path.slice(0, 200) })
            // codex reports the applied change as a unified diff when it has one
            const patch = item.patch ?? item.diff ?? item.unified_diff ?? item.unifiedDiff
            if (typeof patch === 'string' && patch.trim()) send({ kind: 'diff', path, patch: clipText(patch) })
          }
          else if (item.type === 'error' && item.message && !/unrecognized configuration/.test(String(item.message))) {
            send({ kind: 'notice', text: String(item.message).slice(0, 300) })
          }
        }
        if (event.type === 'turn.completed') {
          const usage = event.usage ?? {}
          send({
            kind: 'usage',
            usage: {
              input: usage.input_tokens ?? null,
              output: usage.output_tokens ?? null,
              cacheRead: usage.cached_input_tokens ?? null,
              cacheWrite: usage.cache_write_input_tokens ?? null,
              reasoning: usage.reasoning_output_tokens ?? null,
              durationMs: null,
            },
          })
          if (cli === 'codex') {
            // The final agent_message was already sent by item.completed above.
            // This event is Codex's own verdict that the turn is over.
            sawResult = true
            completedNormally = true
            endInput()
            finalizeTurn?.(0, false)
            // Normally the process exits immediately after turn.completed. If it
            // lingers (a known Codex 0.177 exec-mode hang after long resumed
            // threads), reap it so it cannot hold a thread lock or make the next
            // turn think the previous one is still running.
            const reap = setTimeout(() => {
              if (child.exitCode === null && !child.killed) {
                log(`chat codex: turn.completed 后进程 ${child.pid} 仍未退出，已回收`)
                killTree(child)
              }
            }, 1500)
            if (typeof reap.unref === 'function') reap.unref()
          }
        }
        if (event.type === 'turn.failed' || event.type === 'error') {
          const message = event.error?.message ?? event.message ?? 'codex failed'
          send({ kind: 'error', text: String(message).slice(0, 400) })
          if (event.type === 'turn.failed' && cli === 'codex') {
            sawResult = true
            endInput()
            finalizeTurn?.(1, false)
            const reap = setTimeout(() => {
              if (child.exitCode === null && !child.killed) killTree(child)
            }, 1500)
            if (typeof reap.unref === 'function') reap.unref()
          }
        }
      }

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        armIdle()
        // Hermes prints the answer as plain text, not JSON events.
        if (cli === 'hermes') {
          if (chunk) send({ kind: 'text', text: chunk })
          return
        }
        // OpenClaw prints one (pretty-printed) JSON document at the end.
        if (cli === 'openclaw') {
          rawOut = (rawOut + chunk).slice(-1_000_000)
          return
        }
        if (cli === 'mcode') mcodeRaw = (mcodeRaw + chunk).slice(-4_000)
        buffer += chunk
        let index
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index)
          buffer = buffer.slice(index + 1)
          handleLine(line)
        }
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => {
        armIdle()
        if (cli === 'hermes') {
          // `session_id: 20261125_063235_4041c7` is how Hermes names a resumable run.
          const hit = /session_id:\s*(\S+)/.exec(chunk)
          if (hit) sendSession(hit[1])
        }
        stderrTail = (stderrTail + chunk).slice(-2_000)
      })

      // 这三席没有结构化的「结束事件」：hermes 是纯文本、openclaw 是最后吐一份 JSON、
      // opencode 是一行行事件。它们的 stdout 结束（EOF）就是「本轮说完了」。正常情况
      // 紧跟着进程就退出（exit 用真实退出码收尾）；若进程赖着不走，250ms 后按已完成
      // 收尾并安排回收 —— 否则又会回到「答完了但面板一直工作中」的老问题。
      if (cli === 'hermes' || cli === 'openclaw' || cli === 'opencode') {
        child.stdout.on('end', () => {
          const timer = setTimeout(() => {
            if (finalized) return
            const code = typeof child.exitCode === 'number' ? child.exitCode : 0
            completeTurn(code)
          }, 250)
          if (typeof timer.unref === 'function') timer.unref()
        })
      }

      child.on('error', (error) => {
        send({ kind: 'error', text: error.message })
        // ★ 2026-12-27：启动失败也必须经过同一收尾/输出保护层。以前这里直接
        // 发 done + end，绕过 replyGuard.finish；若之前已有流式正文，会留下半成品。
        if (typeof finalizeTurn === 'function') finalizeTurn(1, false)
        else {
          finalized = true
          disarmIdle()
          cleanupImages()
          release()
          writeEvent({ kind: 'done', code: 1 })
          res.end()
        }
      })
      finalizeTurn = (code, flushPending = true) => {
        if (finalized) return
        finalized = true
        if (orphanTimer) { clearTimeout(orphanTimer); orphanTimer = null }
        disarmIdle()
        cleanupImages()
        release()
        if (flushPending && buffer.trim()) handleLine(buffer)
        // A message that only ever streamed deltas (the run was cut off before
        // its `item.completed`) still has to reach the bubble.
        mcodeParser?.flush()
        kimiParser?.flush()
        if (cli === 'openclaw' && rawOut.trim()) {
          try {
            const payload = JSON.parse(rawOut)
            // Embedded (--local) puts the turn at the top level; a turn that ran
            // through the gateway wraps it in result.
            const turn = payload.result ?? payload
            payloadFailure = openclawTurnFailure(payload)
            // 长任务交出子任务时，最终答复可能在 followUpPayloads；一起呈现，
            // 不能只显示最初那句「已交给子任务」的确认。
            const followUps = Array.isArray(payload.followUpPayloads)
              ? payload.followUpPayloads
              : (Array.isArray(turn.followUpPayloads) ? turn.followUpPayloads : [])
            const text = [...(Array.isArray(turn.payloads) ? turn.payloads : []), ...followUps]
              .map((part) => (typeof part?.text === 'string' ? part.text : ''))
              .filter(Boolean)
              .join('\n')
            const meta = turn.meta ?? {}
            const agentMeta = meta.agentMeta ?? {}
            if (agentMeta.sessionId) sendSession(agentMeta.sessionId)
            if (text) send({ kind: 'text', text })
            if (payloadFailure) send({ kind: 'error', text: payloadFailure.slice(0, 400) })
            if (meta.durationMs) {
              send({
                kind: 'usage',
                usage: {
                  input: agentMeta.usage?.input ?? null,
                  output: agentMeta.usage?.output ?? null,
                  cacheRead: agentMeta.usage?.cacheRead ?? null,
                  cacheWrite: agentMeta.usage?.cacheWrite ?? null,
                  durationMs: meta.durationMs,
                },
              })
            }
          } catch {
            send({ kind: 'error', text: `openclaw 输出不是 JSON：${rawOut.slice(0, 300)}` })
          }
        }
        // Codex reports no structured patch; ask git what this round touched.
        if (cli === 'codex') {
          for (const change of collectWorkspaceChanges(cwd, startedAt)) {
            send({ kind: 'diff', path: change.path, patch: change.patch })
          }
        }
        const failureText = cli === 'mcode' ? `${stderrTail}\n${mcodeRaw}` : stderrTail
        // A session mcode can no longer resume must not stay in the thread: the
        // next send would fail exactly the same way.
        if (cli === 'mcode' && sessionId && MCODE_STALE_SESSION.test(failureText)) {
          MCODE_SESSION_CWD.delete(sessionId)
          // An empty id tells the client to forget this thread's session id.
          send({ kind: 'session', id: '' })
        }
        if (cli === 'kimi' && sessionId && /Session "[^"]+" not found/i.test(failureText)) {
          // 空 id 让客户端忘掉这条线程的会话 id；下一轮不带 -S，自动新开一条。
          send({ kind: 'session', id: '' })
        }
        const noisy = failureText
          .split(/\r?\n/)
          .filter((line) => line.trim() && !/unrecognized_model|preferred_auth_method/.test(line))
          .slice(-5)
          .map((line) => (cli === 'mcode' ? line.slice(0, 300) : line))
          .join('\n')
        if (payloadFailure) {
          stat.lastError = String(payloadFailure).slice(0, 160)
        } else if (code !== 0 && !sawResult) {
          const friendly = friendlyCliFailure(failureText) || friendlyCliFailure(rawOut)
          stat.lastError = String(friendly || `exit ${code}`).slice(0, 160)
          // A bare "exit 1" with no stderr is almost never the CLI's own verdict:
          // it is what a killed child looks like (plugin reload, Stop, taskkill).
          // Say that, instead of leaving the user thinking pi is broken.
          const bare = !friendly && !noisy
          send({
            kind: 'error',
            text: friendly
              || `exit ${code}${noisy ? `: ${noisy}` : ''}${bare ? '（CLI 没有任何输出，多半是被中断了：插件重载、点了停止，或同一会话被另一个进程占用。重发一次通常就好）' : ''}`,
          })
        } else {
          stat.lastError = null
        }
        // ★ Final verdict for the shared reply guard. A parser may only notice
        // failure at EOF or from a non-zero exit code, after text chunks have
        // already gone out. That is why the final check happens here, once,
        // before `done`: the client receives output-guard and replaces what it
        // showed with a clear "not a final answer" card.
        if (cli === 'kimi' && code !== 0) completedNormally = false
        const guardResult = replyGuard?.finish({
          failed: shouldQuarantineReply({ cli, code, sawResult, completedNormally, payloadFailure }),
        })
        if (guardResult?.newIssue && !replyGuard.reported) emitGuardIssue(guardResult.issue)
        // 本轮产物（2026-12-16）：「交付物点开就能看」——这一轮在 agent 工作目录里新写/改过的文件
        // 自动作为卡片发给客户端（不必等 agent 在回答里写出绝对路径）。
        try {
          const made = collectTurnArtifacts(cwd, startedAt)
          if (made.length) send({ kind: 'artifacts', items: made })
        } catch { /* best effort: never fail the turn for this */ }
        stat.lastAt = Date.now()
        stat.lastMs = Date.now() - startedStat
        send({ kind: 'done', code })
        res.end()
      }
      // Normal finalization waits for 'close' (stdout/stderr fully drained — finalizing on
      // 'exit' could cut off the last chunk of a large answer). If the process is gone but
      // a grandchild still holds the pipe open, 'close' can be delayed indefinitely: after
      // 2s with no close, finalize with the real exit code. finalizeTurn is idempotent.
      child.on('exit', (code) => {
        if (finalized) return
        const fallback = setTimeout(() => { if (!finalized) finalizeTurn(code) }, 2000)
        if (typeof fallback.unref === 'function') fallback.unref()
      })
      child.on('close', (code) => { finalizeTurn(code) })
      // ★ 2026-12-28：原来这里挂的是 req.on('close')——请求体早在 readBody()
      //   里读完，Node 的请求 close 那时已经触发过，补挂的监听永远收不到，
      //   所以「断开后继续跑、最多 2 小时回收」整段是死代码（实测）。改听 res：
      //   只有响应没写完就关闭才算客户端中途离场（正常收尾会先 res.end()）。
      //   浏览器走了 ≠ 这一轮失败了：CLI 只要还活着就让它干完（可能正跑一条
      //   半小时的命令），输出没人接，文件改动和会话记录照样落地；这里真正
      //   挂上「没人看」的兜底上限，防止永久僵尸。注意不要 disarmIdle（配置了
      //   静默上限时仍要生效），也不要在子进程还活着时删图片（它可能还要读）。
      //   真正的「停止」另有两条明确的路：面板停止按钮（POST /stop）和插件卸载。
      onClientDisconnect(res, () => {
        if (finalized || child.exitCode !== null || child.killed) return
        const capMs = Number(config.orphanCapMs) > 0 ? Number(config.orphanCapMs) : 2 * 60 * 60_000
        orphanTimer = setTimeout(() => {
          log(`chat ${cli}: 浏览器断开后 CLI 仍在跑，已到 ${Math.round(capMs / 60000)} 分钟上限，回收进程 ${child.pid}`)
          try { killTree(child) } catch { /* gone */ }
        }, capMs)
        if (typeof orphanTimer.unref === 'function') orphanTimer.unref()
        log(`chat ${cli}: 浏览器断开但 CLI 还在跑，让它跑完（上限 ${Math.round(capMs / 60000)} 分钟）`)
      })
    }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/chat',
    auth: 'required',
    handler: handleChat,
  }), 'ai-panel: chat route')

  /**
   * 飞书入站与浏览器走同一条 handleChat 执行链：这里把真实请求/响应伪装成一次
   * POST /dsh-ai-panel/chat，收集它发出来的 SSE 事件，供服务端 IM 桥使用。
   * 不做任何额外安装，也不经过网络回环（不需要浏览器凭据）。
   */
  function parseChatEvents(raw) {
    const events = []
    for (const frame of String(raw || '').split(/\r?\n\r?\n/)) {
      const trimmed = frame.trim()
      if (!trimmed.startsWith('data:')) continue
      try { events.push(JSON.parse(trimmed.slice(5).trim())) } catch { /* 非 JSON 注释帧 */ }
    }
    return events
  }

  async function runHeadlessChat(cli, payload = {}, hooks = {}) {
    const request = Readable.from([Buffer.from(JSON.stringify({ ...payload, cli }), 'utf8')])
    request.method = 'POST'
    request.url = '/dsh-ai-panel/chat'
    request.headers = { host: `127.0.0.1:${SELF_PORT || 0}`, 'content-type': 'application/json' }
    let raw = ''
    let frameBuffer = ''
    let liveSessionId = null
    const decoder = new StringDecoder('utf8')
    // 边收边解析：审批事件必须在本轮还在等待时送达飞书；不能等整轮结束才看 raw。
    // hooks.onApproval 返回的 Promise → 'allow' | 'allow_all' | 其它拒绝。
    const dispatchEvent = (event) => {
      if (!event || typeof event !== 'object') return
      if (event.kind === 'session' && event.id) {
        liveSessionId = String(event.id)
        if (typeof hooks.onSession === 'function') {
          try { hooks.onSession(event, { sessionId: liveSessionId }) } catch { /* hook 失败不影响会话 */ }
        }
        return
      }
      if (event.kind === 'approval' && typeof hooks.onApproval === 'function') {
        let answer
        try { answer = Promise.resolve(hooks.onApproval(event, { sessionId: liveSessionId })) } catch { answer = Promise.resolve('deny') }
        answer.then((decision) => {
          resolveApproval(event.id, decision === 'allow_all' ? 'allow_all' : ((decision === 'allow' || decision === true) ? 'allow' : false))
        }, () => { resolveApproval(event.id, false) })
        return
      }
      if (event.kind === 'approval-end' && typeof hooks.onApprovalEnd === 'function') {
        try { hooks.onApprovalEnd(event, { sessionId: liveSessionId }) } catch { /* 卡片更新失败不影响审批结果 */ }
      }
    }
    const readFrame = (frame) => {
      for (const line of String(frame || '').split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        try { dispatchEvent(JSON.parse(trimmed.slice(5).trim())) } catch { /* 非 JSON 注释帧 */ }
      }
    }
    const consume = (text) => {
      frameBuffer = `${frameBuffer}${text}`.replace(/\r\n/g, '\n')
      let cut = frameBuffer.indexOf('\n\n')
      while (cut >= 0) {
        const frame = frameBuffer.slice(0, cut)
        frameBuffer = frameBuffer.slice(cut + 2)
        readFrame(frame)
        cut = frameBuffer.indexOf('\n\n')
      }
    }
    const response = new Writable({
      write(chunk, _encoding, callback) {
        const text = decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'))
        raw += text
        consume(text)
        callback()
      },
    })
    response.statusCode = 200
    response.headers = {}
    response.setHeader = (name, value) => { response.headers[String(name).toLowerCase()] = value; return response }
    response.getHeader = (name) => response.headers[String(name).toLowerCase()]
    response.removeHeader = (name) => { delete response.headers[String(name).toLowerCase()] }
    response.writeHead = (code, headers = {}) => { response.statusCode = code; for (const [key, value] of Object.entries(headers || {})) response.headers[String(key).toLowerCase()] = value; return response }
    response.flushHeaders = () => {}
    const settled = new Promise((resolve) => {
      response.on('finish', resolve)
      response.on('close', resolve)
      response.on('error', resolve)
    })
    let thrown = null
    try { await handleChat(request, response) } catch (error) { thrown = error }
    if (!response.writableEnded) {
      await Promise.race([settled, new Promise((resolve) => { const timer = setTimeout(resolve, 4 * 60 * 60 * 1000); if (typeof timer.unref === 'function') timer.unref() })])
    }
    const tail = decoder.end()
    if (tail) { raw += tail; consume(tail) }
    if (frameBuffer.trim()) { const last = frameBuffer; frameBuffer = ''; readFrame(last) }
    const events = parseChatEvents(raw)
    let text = ''
    let sessionId = null
    const errors = []
    const tools = []
    let usage = null
    let doneCode = null
    let replyIssue = null
    for (const event of events) {
      if (event.kind === 'session') sessionId = event.id || null
      else if (event.kind === 'tool') tools.push({ name: event.name, detail: event.detail })
      else if (event.kind === 'error') errors.push(String(event.text || ''))
      else if (event.kind === 'usage') usage = event.usage || null
      else if (event.kind === 'done') doneCode = event.code ?? 0
      else if (event.kind === 'output-guard' && event.issue) {
        // 飞书与浏览器走同一执行链：绝不把刚流出的异常长文再拼到出站消息里。
        replyIssue = event.issue
        text = `${event.issue.title}\n${event.issue.message}\n${event.issue.hint}`
      }
      // output-guard 之后的迟到正文一律丢弃（正常后端已不再发）。
      else if (event.kind === 'text' && event.text && !replyIssue) text = text ? `${text}\n\n${event.text}` : event.text
    }
    if (thrown) errors.push(String(thrown?.message ?? thrown))
    return { text, errors, sessionId, tools, usage, ...(replyIssue ? { replyIssue } : {}), doneCode: doneCode ?? (thrown ? 1 : 0), events }
  }

  // 内置飞书桥：只对飞书入站回合回发飞书；电脑端消息只通过 shared-threads 同步到本机 UI。
  const feishuIm = createFeishuIm({
    log: (message) => log(`feishu: ${message}`),
    runTurn: runHeadlessChat,
    isBusy: (cli) => {
      const child = BUSY_CLI.get(cli)
      return Boolean(child) && child.exitCode === null && !child.killed && processAlive(child.pid)
    },
  })
  ctx.effect(() => {
    feishuIm.startAll()
    return () => feishuIm.close()
  }, 'ai-panel: built-in feishu im')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/im',
    auth: 'required',
    handler: async (req, res) => {
      const reply = (payload, code = 200) => {
        res.statusCode = code
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(JSON.stringify(payload))
      }
      try {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (req.method === 'GET') { reply(feishuIm.status()); return }
        if (req.method !== 'POST') { reply({ ok: false, error: 'GET/POST only' }, 405); return }
        const body = await readBody(req, 256 * 1024)
        const action = String(body.action || 'save')
        if (action === 'status') { reply(feishuIm.status()); return }
        const cli = String(body.cli || '').trim()
        if (!FEISHU_SEATS.includes(cli)) { reply({ ok: false, error: '这个席位不接入内置飞书' }, 400); return }
        if (action === 'qr-start') { reply(feishuIm.beginProvisioning(cli)); return }
        if (action === 'qr-repair-typing') { reply(feishuIm.beginPermissionRepair(cli)); return }
        if (action === 'qr-cancel') { reply(feishuIm.cancelProvisioning(cli)); return }
        if (action === 'save') { reply(await feishuIm.saveSeat(cli, body)); return }
        if (action === 'disable') { reply(await feishuIm.saveSeat(cli, { enabled: false })); return }
        if (action === 'clear') { reply(await feishuIm.saveSeat(cli, { enabled: false, clearSecret: true, appId: '', allowedOpenIds: [] })); return }
        reply({ ok: false, error: `unknown action: ${action}` }, 400)
      } catch (error) {
        reply({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    },
  }), 'ai-panel: feishu im config')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/shared-threads',
    auth: 'required',
    handler: async (req, res) => {
      const reply = (payload, code = 200) => {
        res.statusCode = code
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(JSON.stringify(payload))
      }
      try {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (req.method === 'GET') {
          const cli = String(url.searchParams.get('cli') || '').trim()
          reply({ ok: true, cli, threads: cli ? feishuIm.listThreads(cli) : [] })
          return
        }
        if (req.method !== 'POST') { reply({ ok: false, error: 'GET/POST only' }, 405); return }
        const body = await readBody(req, 8 << 20)
        const cli = String(body.cli || '').trim()
        if (!FEISHU_SEATS.includes(cli)) { reply({ ok: false, error: '这个席位不接入内置飞书' }, 400); return }
        reply({ ok: true, threads: feishuIm.syncThreads(cli, body.threads) })
      } catch (error) {
        reply({ ok: false, error: String(error?.message ?? error) }, 400)
      }
    },
  }), 'ai-panel: shared threads')

  /**
   * POST /dsh-ai-panel/mcp?turn=<id> — this plugin IS claude's permission host.
   * `claude -p` never prints "may I?" on stdout; it calls the tool named by
   * --permission-prompt-tool instead. So the panel exposes that tool as a tiny
   * MCP server, parks the call, and answers it with the human's click.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/mcp',
    // Claude CLI is a local MCP client and cannot present DSH's web credential.
    // This route only speaks the tiny approval protocol; the per-turn UUID is
    // the capability for tools/call. DSH 0.4.0-rc.1 still applies Connection's
    // Host/Origin fence to this anonymous route; the handler additionally
    // requires a loopback peer. Never relax this to a non-loopback listener.
    auth: 'anonymous',
    handler: async (req, res) => {
      const remote = String(req.socket?.remoteAddress ?? '')
      const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
      if (!loopback) {
        res.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'loopback only' }))
        return
      }
      const reply = (id, result) => {
        const body = JSON.stringify({ jsonrpc: '2.0', id, result })
        res.writeHead(200, {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        })
        res.end(body)
      }
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' }).end()
        return
      }
      let payload
      try {
        payload = await readBody(req, 1 << 20)
      } catch {
        res.writeHead(400).end()
        return
      }
      const turnId = String(new URL(req.url ?? '/', 'http://localhost').searchParams.get('turn') ?? '')
      const turn = APPROVAL_TURNS.get(turnId)
      const messages = Array.isArray(payload) ? payload : [payload]
      for (const message of messages) {
        const method = String(message?.method ?? '')
        if (method === 'initialize') {
          reply(message.id, {
            protocolVersion: message.params?.protocolVersion ?? '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'dsh-ai-panel', version: '1.0.0' },
          })
          return
        }
        if (method === 'tools/list') {
          reply(message.id, {
            tools: [{
              name: 'approval_prompt',
              description: 'Ask the human in the DeepSeek Harness panel to allow or deny a tool call.',
              inputSchema: {
                type: 'object',
                properties: {
                  tool_name: { type: 'string' },
                  input: { type: 'object' },
                  tool_use_id: { type: 'string' },
                },
              },
            }],
          })
          return
        }
        if (method === 'tools/call') {
          const args = message.params?.arguments ?? {}
          const input = args.input && typeof args.input === 'object' ? args.input : {}
          if (!turn) {
            // The turn that asked is gone (browser closed, thread switched):
            // nobody can approve, so say no instead of hanging the CLI.
            reply(message.id, {
              content: [{ type: 'text', text: JSON.stringify({ behavior: 'deny', message: '面板里这一轮已经结束，没有人能批准这次操作。' }) }],
            })
            return
          }
          // 「全部允许」只对当时那条 Claude 原生会话生效：以后的审批直接放行，
          // 不再发卡。allowAll 覆盖第一轮 session id 还没报到的窗口；进程重启后
          // AUTO_ALLOW_CLAUDE_SESSIONS 为空，新会话也是新 id，均恢复逐次确认。
          const autoAllowed = turn.allowAll === true
            || (Boolean(turn.sessionId) && AUTO_ALLOW_CLAUDE_SESSIONS.has(turn.sessionId))
          if (autoAllowed) {
            reply(message.id, {
              content: [{ type: 'text', text: JSON.stringify({ behavior: 'allow', updatedInput: input }) }],
            })
            return
          }
          const id = randomUUID()
          let argsJson = ''
          try { argsJson = JSON.stringify(input).slice(0, 4000) } catch { argsJson = '' }
          turn.send({
            kind: 'approval',
            id,
            tool: String(args.tool_name ?? 'tool'),
            detail: describeApproval(args.tool_name, input),
            args: argsJson,
          })
          let timedOut = false
          let autoApproved = false
          // If this HTTP exchange dies while we are parked, claude would wait
          // for a reply that can never come: say no immediately instead.
          res.on('close', () => {
            if (!res.writableEnded) resolveApproval(id, false)
          })
          const allow = await new Promise((resolve) => {
            const entry = {
              autoApproved: false,
              turnId,
              tool: String(args.tool_name ?? 'tool'),
              resolve(value) {
                autoApproved = entry.autoApproved === true
                resolve(value)
              },
            }
            const timer = setTimeout(() => {
              if (APPROVAL_CALLS.get(id) === entry) APPROVAL_CALLS.delete(id)
              timedOut = true
              resolve(false)
            }, APPROVAL_TIMEOUT_MS)
            entry.timer = timer
            APPROVAL_CALLS.set(id, entry)
          })
          turn.send({ kind: 'approval-end', id, allow, timedOut, auto: autoApproved })
          if (timedOut) {
            turn.send({
              kind: 'notice',
              text: `审批 2 分钟没人点，已按「拒绝」处理（${describeApproval(args.tool_name, input)}）。想不再被问，点「全部允许」可放行本会话后续审批。`,
            })
          }
          reply(message.id, {
            content: [{
              type: 'text',
              text: JSON.stringify(allow
                ? { behavior: 'allow', updatedInput: input }
                : {
                  behavior: 'deny',
                  message: timedOut ? '五分钟内没有人回应，已按拒绝处理。' : '你在面板里点了拒绝。',
                }),
            }],
          })
          return
        }
        if (!message?.id) {
          // notifications/initialized and friends carry no id: nothing to answer.
          res.writeHead(202).end()
          return
        }
        reply(message.id, {})
        return
      }
      if (!res.writableEnded) res.writeHead(202).end()
    },
  }), 'ai-panel: approval mcp')

/** Last geometry the terminal pane reported (see client's term-geom POST). */
const TERM_GEOM = { value: null, recent: [] }

  /**
   * GET/POST /dsh-ai-panel/term-geom — the terminal tab measures itself in the
   * browser and posts the numbers here, so "it only fills half the pane" can be
   * answered with real pixels instead of a screenshot.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/term-geom',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.method === 'POST') {
        try {
          TERM_GEOM.value = { ...(await readBody(req)), at: new Date().toISOString() }
          // 保留最近 20 条：诊断时事件顺序（icon-mount/unmount、opened、streaming）比单条更有用
          TERM_GEOM.recent = [...(TERM_GEOM.recent ?? []), TERM_GEOM.value].slice(-20)
        } catch (error) {
          res.end(JSON.stringify({ ok: false, error: error.message }))
          return
        }
        res.end(JSON.stringify({ ok: true }))
        return
      }
      res.end(JSON.stringify({ ok: true, geom: TERM_GEOM.value, recent: TERM_GEOM.recent ?? [] }))
    },
  }), 'ai-panel: term geometry')

  /** POST /dsh-ai-panel/approve { id, allow } — the card's two buttons. */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/approve',
    auth: 'required',
    handler: async (req, res) => {
      const reply = (payload, code = 200) => {
        res.statusCode = code
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(payload))
      }
      if (req.method !== 'POST') { reply({ ok: false, error: 'POST only' }, 405); return }
      let body
      try { body = await readBody(req) } catch (error) { reply({ ok: false, error: error.message }, 400); return }
      const id = String(body.id ?? '')
      const choice = body.decision !== undefined ? body.decision : body.allow
      const decision = typeof choice === 'boolean' ? choice
        : choice === 'allow_all' ? 'allow_all'
          : choice === 'allow' ? 'allow' : false
      const ok = resolveApproval(id, decision)
      reply({ ok, id })
    },
  }), 'ai-panel: approval decision')

  /**
   * GET /dsh-ai-panel/diag — what the turn bookkeeping currently holds. A CLI
   * that "says nothing" is usually parked on an approval or still marked busy
   * from a kill that lost the handle; this says which, without guessing.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/diag',
    auth: 'required',
    handler: (req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        ok: true,
        busy: [...BUSY_CLI.entries()].map(([cli, child]) => ({
          cli,
          pid: child?.pid ?? null,
          running: child?.exitCode === null && Boolean(processAlive(child?.pid)),
        })),
        turns: [...APPROVAL_TURNS.keys()],
        parked: [...APPROVAL_CALLS.entries()].map(([id, call]) => ({ id, turnId: call.turnId, tool: call.tool })),
        steerable: [...STEERABLE.keys()],
        liveChildren: LIVE_CHILDREN.size,
        // Terminal panes: which CLI each open pty belongs to, plus whatever the
        // browser last reported about itself (stage / rows / frames).
        ptys: [...PTY_SESSIONS.entries()].map(([id, entry]) => ({ id, cli: entry.cli ?? null })),
        termGeom: TERM_GEOM.value,
      }))
    },
  }), 'ai-panel: diag')

  /**
   * GET /dsh-ai-panel/updates[?refresh=1] — 每个坐席有没有新版本（只读检查，不安装）。
   * 结果在服务端缓存；?refresh=1 强制立即重查。网络失败只让对应坐席没有最新版号，
   * 不影响面板其它功能，也不会把旧缓存清掉。
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/updates',
    auth: 'required',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const force = url.searchParams.get('refresh') === '1'
      let payload
      try {
        payload = await updateChecker.get({ force })
      } catch (error) {
        payload = { ok: false, checkedAt: new Date().toISOString(), agents: {}, updatable: [], error: String(error?.message ?? error) }
      }
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(JSON.stringify(payload))
    },
  }), 'ai-panel: updates')

  /**
   * GET /dsh-ai-panel/health[?probe=1] — is each agent actually usable here?
   * A released plugin must answer "why can't I use this one" without the user
   * reading a stack trace: path exists? workdir exists? its config file found?
   * With ?probe=1 it also runs `<cli> --version` for the agents that expose it.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/health',
    auth: 'required',
    handler: async (req, res) => {
      learnPort(req)
      const url = new URL(req.url ?? '/', 'http://localhost')
      const probe = url.searchParams.get('probe') === '1'
      // The discovery report already knows which file each agent will really run
      // and which directory it will really work in (configured value first, then
      // PATH / npm global / the usual install locations).
      const report = config.discovery ?? probeAgents(config)
      const agents = []
      for (const item of report.agents) {
        const file = item.cli === 'openclaw' ? resolveOpenclawEntry(config) : item.path
        const exists = Boolean(file) && fs.existsSync(file)
        const cwdOk = item.cwdOk
        let version = null
        if (probe && exists && /\.(exe|cmd)$/i.test(file)) {
          // A `.cmd` shim cannot be spawned directly; ask what it runs.
          const target = resolveShim(file) ?? file
          const viaNode = /\.(js|mjs|cjs)$/i.test(target)
          version = await new Promise((resolve) => {
            try {
              const child = spawn(viaNode ? process.execPath : target, viaNode ? [target, '--version'] : ['--version'], {
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'ignore'],
                env: viaNode ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env,
              })
              let out = ''
              const timer = setTimeout(() => { try { killTree(child) } catch { /* gone */ } resolve(null) }, 8000)
              child.stdout.on('data', (chunk) => { out += chunk.toString() })
              child.on('exit', () => { clearTimeout(timer); resolve(out.trim().split('\n')[0].slice(0, 60) || null) })
              child.on('error', () => { clearTimeout(timer); resolve(null) })
            } catch { resolve(null) }
          })
        }
        const hint = !exists
          ? `没装或路径不对（${file || '未配置'}）。安装：${item.install}${item.node ? `（需要 Node ${item.node}）` : ''}`
          : item.source === 'discovered'
            ? `已自动找到：${file}`
            : item.cwdSource === 'agent' || item.cwdSource === 'shared'
              ? ''
              : `工作目录用默认的 ${item.cwd}`
        agents.push({
          cli: item.cli,
          label: item.label,
          path: file,
          cwd: item.cwd,
          install: item.install,
          // Some CLIs only start under a matching Node (mcode's own engines
          // field): reported as-is, the panel never installs or changes Node.
          node: item.node ?? null,
          configured: item.configured,
          source: item.source,
          cwdSource: item.cwdSource,
          exists,
          cwdOk,
          version,
          state: !exists ? 'missing' : (cwdOk ? 'ok' : 'cwd-missing'),
          hint,
          // Bot view: works, has worked today, and how the last turn ended.
          bot: (() => {
            const stat = botStat(item.cli)
            // 不能只看 exitCode === null：进程被外部结束/句柄丢失时 exitCode
            // 可能停在 null，会让「正在工作」永远不落下。和 /diag 一样同时看进程是否真的活着。
            const child = BUSY_CLI.get(item.cli)
            const running = Boolean(child) && child.exitCode === null && Boolean(processAlive(child.pid))
            return {
              turnsToday: stat.turns,
              lastAt: stat.lastAt,
              lastMs: stat.lastMs,
              lastError: stat.lastError,
              state: running ? 'working' : (exists ? (stat.lastError ? 'error' : 'idle') : 'offline'),
            }
          })(),
          // 它自带哪些记忆能力（面板不新建记忆，只如实报告）
          memory: memorySources(item.cli, config),
        })
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, probe, agents, setup: config.setup ?? null }))
    },
  }), 'ai-panel: health')

  /**
   * L2「bot 能主动」: scheduled turns an agent runs on its own, plus the inbox of
   * what it said while you were looking elsewhere.
   *   GET  /dsh-ai-panel/bots          -> {jobs, inbox}
   *   POST /dsh-ai-panel/bots          -> {cli, prompt, everyMinutes, enabled} upsert
   *   POST /dsh-ai-panel/bots/run      -> {id} run one now
   *   POST /dsh-ai-panel/bots/remove   -> {id}
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/bots',
    auth: 'required',
    handler: async (req, res) => {
      learnPort(req)
      const reply = (payload) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(payload))
      }
      loadBotJobs()
      startBotTicker(log)
      if (req.method === 'GET') {
        reply({
          ok: true,
          ticks: BOT_TICKS,
          tickerAlive: Boolean(BOT_TICKER),
          selfPort: SELF_PORT,
          jobs: [...BOT_JOBS.values()].map((job) => {
            const current = job.watchPath ? newestMtime(job.watchPath) : null
            return {
              ...job,
              currentMtime: current,
              // Why a watch job has not fired yet — shown in the panel, so the
              // user is never left guessing whether the bot is asleep or broken.
              armed: job.watchPath
                ? (current !== null && (!job.lastMtime || current > job.lastMtime))
                : Boolean(job.nextAt && job.nextAt <= Date.now()),
            }
          }),
          inbox: BOT_INBOX.slice(0, 20),
        })
        return
      }
      if (req.method !== 'POST') { reply({ ok: false, error: 'GET or POST' }); return }
      let body
      try { body = await readBody(req) } catch (error) { reply({ ok: false, error: error.message }); return }
      const action = String(body.action ?? 'upsert')
      if (action === 'remove') {
        const id = String(body.id ?? '')
        BOT_JOBS.delete(id)
        BOT_REMOVED.add(id)
        saveBotJobs()
        reply({ ok: true, jobs: [...BOT_JOBS.values()] })
        return
      }
      if (action === 'run') {
        const job = BOT_JOBS.get(String(body.id ?? ''))
        if (!job) { reply({ ok: false, error: 'job not found' }); return }
        void runBotJob(job).catch(() => {})
        reply({ ok: true, started: job.id })
        return
      }
      const cli = String(body.cli ?? '').trim()
      const prompt = String(body.prompt ?? '').trim()
      if (!cli || !prompt) { reply({ ok: false, error: 'cli 和 prompt 都要有' }); return }
      const everyMinutes = Math.max(5, Math.min(24 * 60, Number(body.everyMinutes) || 60))
      const watchPath = String(body.watchPath ?? '').trim()
      // Identity is (cli + what it reacts to), not a truncated string: an id cut
      // out of a path is unreadable and easy to miss when the client sends it back.
      const existing = [...BOT_JOBS.values()].find((job) => job.cli === cli
        && (job.watchPath ?? '') === watchPath
        && job.prompt === prompt)
      const id = existing?.id ?? randomUUID()
      BOT_JOBS.set(id, {
        id,
        cli,
        prompt,
        everyMinutes,
        watchPath: watchPath || null,
        lastMtime: existing?.lastMtime ?? (watchPath ? newestMtime(watchPath) : null),
        enabled: body.enabled !== false,
        nextAt: existing?.nextAt ?? Date.now() + everyMinutes * 60_000,
        lastRunAt: existing?.lastRunAt ?? null,
        lastResult: existing?.lastResult ?? null,
        lastMs: existing?.lastMs ?? null,
      })
      saveBotJobs()
      reply({ ok: true, jobs: [...BOT_JOBS.values()] })
    },
  }), 'ai-panel: bot jobs')

  /**
   * The scheduler must belong to the plugin's lifetime: a ticker that survives
   * an unload keeps firing with a stale job map and — worse — keeps rewriting
   * the jobs file, silently erasing jobs created by the fresh instance.
   * It starts here (not on the first request) so scheduled bots run even when
   * nobody has the panel open, which is the whole point of a bot.
   */
  ctx.effect(() => {
    loadPersonas()
    loadBotJobs()
    startBotTicker(log)
    return () => {
      if (BOT_TICKER) {
        clearInterval(BOT_TICKER)
        BOT_TICKER = null
      }
    }
  }, 'ai-panel: bot scheduler')

  /**
   * L3「人格与记忆」：GET 读、POST 存。
   *   GET  /dsh-ai-panel/persona           -> {personas}
   *   POST /dsh-ai-panel/persona {cli, name?, text?, memory?}         覆盖
   *   POST /dsh-ai-panel/persona {cli, appendMemory:'...'}            追加一条记忆
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/persona',
    auth: 'required',
    handler: async (req, res) => {
      learnPort(req)
      const reply = (payload) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(payload))
      }
      loadPersonas()
      if (req.method === 'GET') {
        reply({ ok: true, personas: Object.fromEntries(PERSONA) })
        return
      }
      if (req.method !== 'POST') { reply({ ok: false, error: 'GET or POST' }); return }
      let body
      try { body = await readBody(req) } catch (error) { reply({ ok: false, error: error.message }); return }
      const cli = String(body.cli ?? '').trim()
      if (!cli) { reply({ ok: false, error: 'cli 必填' }); return }
      const current = PERSONA.get(cli) ?? {}
      const next = { ...current }
      if (typeof body.name === 'string') next.name = body.name.slice(0, 40)
      if (typeof body.text === 'string') next.text = body.text.slice(0, 2000)
      if (typeof body.memory === 'string') next.memory = body.memory.slice(-4000)
      if (typeof body.appendMemory === 'string' && body.appendMemory.trim()) {
        const line = `- ${new Date().toISOString().slice(0, 10)} ${body.appendMemory.trim().slice(0, 400)}`
        next.memory = `${current.memory ? `${current.memory}\n` : ''}${line}`.slice(-4000)
      }
      PERSONA.set(cli, next)
      savePersonas()
      reply({ ok: true, personas: Object.fromEntries(PERSONA) })
    },
  }), 'ai-panel: persona')

  // GET /dsh-ai-panel/history?cli=claude&cwd=... -> the CLI's own stored sessions
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/history',
    auth: 'required',
    handler: (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const cli = url.searchParams.get('cli') ?? 'claude'
      const cwd = resolveCwd(config, cli, url.searchParams.get('cwd'))
      let sessions = []
      let note = ''
      try {
        if (cli === 'claude') sessions = listClaudeSessions(cwd)
        else if (cli === 'mcode') note = 'mcode 的会话由它自己管理（面板不读它的数据目录），面板用自己记录的历史续聊'
        else if (cli === 'kimi') note = 'Kimi Code 的会话由它自己管理（面板不读它的数据目录），面板用自己记录的历史续聊'
        else note = 'codex 不在磁盘上保存可列出的历史，面板用自己记录的历史续聊'
      } catch (error) {
        note = `read history failed: ${error.message}`
      }
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ ok: true, cli, cwd, sessions, note }))
    },
  }), 'ai-panel: history route')

  // GET /dsh-ai-panel/icon?cli=claude -> that agent's own logo, so the header
  // shows the vendor mark instead of a colour dot.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/icon',
    auth: 'required',
    handler: (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const raw = String(url.searchParams.get('cli') ?? '')
      const cli = raw === 'codex' || raw === 'hermes' || raw === 'pi' || raw === 'openclaw' || raw === 'opencode' || raw === 'mcode' || raw === 'kimi' ? raw : 'claude'
      const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'icons', `${cli}.png`)
      let bytes
      try { bytes = fs.readFileSync(file) } catch {
        res.statusCode = 404
        res.end()
        return
      }
      res.statusCode = 200
      res.setHeader('content-type', 'image/png')
      // 图标很小、本地读盘可忽略：不让浏览器长期缓存，换图后刷新即见新图（前端 URL 另带 v= 版本号）。
      res.setHeader('cache-control', 'no-cache')
      res.end(bytes)
    },
  }), 'ai-panel: agent icon route')

  // GET /dsh-ai-panel/models?cli=... -> the model that CLI is configured with
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/models',
    auth: 'required',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const raw = url.searchParams.get('cli')
      const cli = raw === 'codex' || raw === 'hermes' || raw === 'pi' || raw === 'openclaw' || raw === 'opencode' || raw === 'mcode' || raw === 'kimi' ? raw : 'claude'
      const cwd = resolveCwd(config, cli, url.searchParams.get('cwd'))
      res.statusCode = 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      try {
        // 面板刷新过之后会忘记「这一轮还在跑」。把它一并带出去，前端据此把
        // 发送键变回「停止」——否则没人看得见的孤儿进程就只能等它自己结束。
        const child = BUSY_CLI.get(cli)
        const alive = Boolean(child) && child.exitCode === null && !child.killed && processAlive(child.pid)
        if (!alive && child) BUSY_CLI.delete(cli)
        const running = alive
          ? { running: true, seconds: Math.round((Date.now() - (child.panelStartedAt ?? Date.now())) / 1000) }
          : { running: false, seconds: 0 }
        await refreshRouter(config)
        res.end(JSON.stringify({ ok: true, running, ...cliModels(cli, { codexPath: config.codexPath, cwd, config }) }))
      } catch (error) {
        res.end(JSON.stringify({ ok: false, error: error.message }))
      }
    },
  }), 'ai-panel: models route')

  // POST /dsh-ai-panel/model {cli, model} -> write that CLI's default model
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/model',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.end(JSON.stringify({ ok: false, error: 'POST only' }))
        return
      }
      try {
        const body = await readBody(req)
        // Never coerce: an unknown cli used to fall back to 'claude', which wrote
        // Claude's settings.json for whoever asked.
        const cli = ['claude', 'codex', 'hermes', 'pi', 'openclaw', 'opencode', 'mcode', 'kimi'].includes(body.cli) ? body.cli : null
        if (!cli) {
          res.statusCode = 400
          res.end(JSON.stringify({ ok: false, error: `unknown cli: ${String(body.cli ?? '')}` }))
          return
        }
        const model = String(body.model ?? '').trim()
        if (!model || model.length > 120) {
          res.statusCode = 400
          res.end(JSON.stringify({ ok: false, error: 'a model name is required' }))
          return
        }
        const cwdResolved = resolveCwd(config, cli, body.cwd)
        await refreshRouter(config)
        const written = setCliModel(cli, model, { codexPath: config.codexPath, cwd: cwdResolved, config })
        res.statusCode = 200
        res.end(JSON.stringify({
          ok: true,
          ...cliModels(cli, { codexPath: config.codexPath, cwd: cwdResolved, config }),
          written,
        }))
      } catch (error) {
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false, error: error.message }))
      }
    },
  }), 'ai-panel: set model route')

  // GET  /dsh-ai-panel/kimi-thinking -> Kimi config.toml 里当前的 [thinking] effort
  // POST /dsh-ai-panel/kimi-thinking {effort} -> 写进它（'' = 跟随 CLI，还原面板改之前的值）
  // 只动 Kimi 的 config.toml `[thinking] effort` 这一个键（写前备份）；这是用户明确
  // 要求的例外（UI 必须能调 Kimi 的思维档位，不能指望用户自己改 TOML）。
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/kimi-thinking',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      if (req.method === 'GET') {
        res.statusCode = 200
        res.end(JSON.stringify({ ok: true, ...readKimiThinking(config), options: KIMI_THINKING_EFFORTS }))
        return
      }
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.end(JSON.stringify({ ok: false, error: 'GET or POST only' }))
        return
      }
      try {
        const body = await readBody(req, 16 * 1024)
        const effort = typeof body.effort === 'string' ? body.effort.trim().toLowerCase() : ''
        const result = setKimiThinking(config, effort)
        res.statusCode = 200
        res.end(JSON.stringify({ ...result, options: KIMI_THINKING_EFFORTS }))
      } catch (error) {
        res.statusCode = 400
        res.end(JSON.stringify({ ok: false, error: String(error?.message ?? error) }))
      }
    },
  }), 'ai-panel: kimi thinking route')

  /**
   * GET /dsh-ai-panel/terminal-probe
   * Read-only capability probe for the host terminal service. Uses `ctx.get`
   * instead of `inject` on purpose: a missing service must not stop this plugin
   * from loading, and this route only reports what is actually there.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/terminal-probe',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      const report = { ok: true }
      try {
        const terminals = typeof ctx.get === 'function' ? ctx.get('terminals') : undefined
        report.hasGet = typeof ctx.get === 'function'
        report.hasTerminals = Boolean(terminals)
        if (terminals) {
          report.keys = Object.keys(terminals).filter((key) => typeof terminals[key] === 'function')
          report.props = Object.keys(terminals).filter((key) => typeof terminals[key] !== 'function')
          const sample = {}
          for (const key of report.keys) {
            try { sample[key] = String(terminals[key]).slice(0, 160) } catch { /* getter */ }
          }
          report.sample = sample
        }
        const others = {}
        for (const name of ['subprocess', 'sandboxPolicy', 'workingDirectory', 'sandbox', 'terminalController', 'terminal', 'terminals', 'agents', 'sessions', 'session']) {
          try { others[name] = Boolean(typeof ctx.get === 'function' ? ctx.get(name) : undefined) } catch { others[name] = 'throw' }
        }
        report.related = others
        const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
        if (agents) {
          try {
            report.agentsProto = Object.getOwnPropertyNames(Object.getPrototypeOf(agents) || {}).filter((k) => k !== 'constructor')
            report.agentsKeys = Object.keys(agents)
            report.agentsList = typeof agents.list === 'function' ? await agents.list() : 'no list()'
          } catch (e) { report.agentsError = String((e && e.message) || e) }
        }
        const tc = typeof ctx.get === 'function' ? ctx.get('terminalController') : undefined
        if (tc) {
          report.controllerKeys = Object.keys(tc)
          report.controllerFns = Object.keys(tc).filter((k) => typeof tc[k] === 'function')
          const proto = Object.getPrototypeOf(tc)
          report.controllerProto = proto ? Object.getOwnPropertyNames(proto).filter((k) => k !== 'constructor') : []
          // Source of the few methods we intend to drive, plus the live list.
          report.sources = {}
          for (const m of ['create', 'openForAgent', 'attach', 'readScreen', 'close', 'spawn']) {
            try { report.sources[m] = typeof tc[m] === 'function' ? String(tc[m]).slice(0, 1400) : 'missing' } catch (e) { report.sources[m] = 'throw:' + e.message }
          }
          try { report.list = await tc.list() } catch (e) { report.listError = String(e.message || e) }
          try { report.shells = typeof tc.shells === 'function' ? await tc.shells() : 'missing' } catch (e) { report.shellsError = String(e.message || e) }
        }
      } catch (error) {
        report.ok = false
        report.error = String(error && error.message ? error.message : error)
      }
      res.end(JSON.stringify(report))
    },
  }), 'ai-panel: terminal probe')

  /**
   * GET /dsh-ai-panel/terminal-try?step=N
   * Throwaway probe: tries one `terminalController.create(...)` argument shape
   * per step and reports exactly what the host answers, so the real call can be
   * written from evidence instead of guesswork.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/terminal-try',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      const url = new URL(req.url ?? '/', 'http://localhost')
      const step = Number(url.searchParams.get('step') ?? '1')
      const tc = typeof ctx.get === 'function' ? ctx.get('terminalController') : undefined
      if (!tc) { res.end(JSON.stringify({ ok: false, error: 'no terminalController' })); return }
      const cwd = config.codexCwd && fs.existsSync(config.codexCwd) ? config.codexCwd : os.homedir()
      const attempts = [
        ['empty', () => tc.create({})],
        ['cwd', () => tc.create({ cwd })],
        ['cwd+shell', () => tc.create({ cwd, shell: 'pwsh' })],
        ['cwd+shell+size', () => tc.create({ cwd, shell: 'pwsh', cols: 100, rows: 30 })],
        ['spawn-shape', () => tc.create({ cwd, shell: { path: 'powershell.exe', args: [], name: 'pwsh' }, cols: 100, rows: 30 })],
        ['userLaunch', () => tc.userLaunch({ cwd })],
      ]
      const pick = attempts[Math.min(Math.max(step, 1), attempts.length) - 1]
      const out = { ok: true, step, name: pick[0], attempts: attempts.map((a) => a[0]) }
      try {
        out.result = await pick[1]()
      } catch (error) {
        out.error = String((error && error.message) || error)
        out.errorName = error && error.name
      }
      res.end(JSON.stringify(out))
    },
  }), 'ai-panel: terminal try')

  /**
   * POST /dsh-ai-panel/steer  { cli, text }
   * Hands a message to the turn that is running right now. Only claude (stdin
   * stream-json) and pi (`--mode rpc`) can take one; the rest answer
   * `ok:false`, and the client falls back to "move to the head of the queue".
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/steer',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.end(JSON.stringify({ ok: false, error: 'POST only' }))
        return
      }
      let body
      try { body = await readBody(req, 256 * 1024) } catch (error) {
        res.statusCode = 400
        res.end(JSON.stringify({ ok: false, error: error.message }))
        return
      }
      const cli = body.cli
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 8_000) : ''
      if (!text) {
        res.statusCode = 400
        res.end(JSON.stringify({ ok: false, error: 'text is required' }))
        return
      }
      const child = STEERABLE.get(cli)
      if (!child || child.exitCode !== null || child.killed || !processAlive(child.pid)) {
        STEERABLE.delete(cli)
        res.end(JSON.stringify({ ok: false, reason: 'idle', error: '这一轮已经不在跑了' }))
        return
      }
      try {
        if (cli === 'claude') {
          child.stdin.write(`${JSON.stringify({
            type: 'user',
            message: { role: 'user', content: [{ type: 'text', text }] },
          })}\n`)
        } else if (cli === 'pi') {
          child.stdin.write(`${JSON.stringify({ type: 'steer', message: text })}\n`)
        } else {
          res.end(JSON.stringify({ ok: false, reason: 'unsupported', error: `${cli} 这一轮不能中途插话` }))
          return
        }
        res.end(JSON.stringify({ ok: true }))
      } catch (error) {
        res.end(JSON.stringify({ ok: false, reason: 'write-failed', error: String(error.message || error) }))
      }
    },
  }), 'ai-panel: steer route')

  /**
   * POST /dsh-ai-panel/stop  { cli } — 面板的「停止」按钮。
   * 断开连接不再等于停止（那是浏览器刷新/网络抖动），所以停止必须是一条明确的
   * 请求：只有它才真的杀进程。
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/stop',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.end(JSON.stringify({ ok: false, error: 'POST only' }))
        return
      }
      let body
      try { body = await readBody(req, 64 * 1024) } catch (error) {
        res.statusCode = 400
        res.end(JSON.stringify({ ok: false, error: error.message }))
        return
      }
      const cli = body.cli
      const child = BUSY_CLI.get(cli)
      if (!child || child.exitCode !== null || child.killed) {
        res.end(JSON.stringify({ ok: true, running: false }))
        return
      }
      killTree(child)
      log(`chat ${cli}: 用户点了停止`)
      res.end(JSON.stringify({ ok: true, running: false }))
    },
  }), 'ai-panel: stop route')

  // GET /dsh-ai-panel/session?cli=claude|codex&id=... -> that session's transcript
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/session',
    auth: 'required',
    handler: (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const cli = url.searchParams.get('cli') ?? 'claude'
      const id = String(url.searchParams.get('id') ?? '').trim()
      const cwd = resolveCwd(config, cli, url.searchParams.get('cwd'))
      res.setHeader('content-type', 'application/json; charset=utf-8')
      if ((cli !== 'claude' && cli !== 'codex') || !/^[A-Za-z0-9_-]+$/.test(id)) {
        res.statusCode = 400
        res.end(JSON.stringify({ ok: false, error: 'cli=claude|codex and a session id are required' }))
        return
      }
      if (cli === 'codex') {
        const file = findCodexRollout(codexHome(config.codexPath), id)
        if (!file) {
          res.statusCode = 404
          res.end(JSON.stringify({ ok: false, error: `session ${id} not found` }))
          return
        }
        try {
          const stat = fs.statSync(file)
          const messages = parseCodexTranscript(fs.readFileSync(file, 'utf8'))
          res.statusCode = 200
          res.end(JSON.stringify({ ok: true, id, messages, mtimeMs: stat.mtimeMs }))
        } catch (error) {
          res.statusCode = 500
          res.end(JSON.stringify({ ok: false, error: error.message }))
        }
        return
      }
      const file = path.join(os.homedir(), '.claude', 'projects', claudeProjectSlug(cwd), `${id}.jsonl`)
      if (!fs.existsSync(file)) {
        res.statusCode = 404
        res.end(JSON.stringify({ ok: false, error: `session ${id} not found` }))
        return
      }
      try {
        const messages = parseClaudeTranscript(fs.readFileSync(file, 'utf8'))
        res.statusCode = 200
        res.end(JSON.stringify({ ok: true, id, messages }))
      } catch (error) {
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false, error: error.message }))
      }
    },
  }), 'ai-panel: session route')

  // ---------------------------------------------------------------- terminal
  // GET /dsh-ai-panel/static?file=xterm.js|css  — the vendored terminal renderer.
  // 同一个路由也发 OpenUI 桌面卡片要用的三件静态资源（2026-12-16 试点）：
  //   openui-bundle.min.js / openui-styles.css  —— 官方 @openuidev/browser-bundle@0.2.4 的 dist（原样未改）
  //   openui-frame.html —— 包住 Renderer 的小画框页（面板用 sandbox="allow-scripts" 的 iframe 引它）
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/static',
    auth: 'required',
    handler: (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const name = path.basename(url.searchParams.get('file') ?? '')
      if (!/^(xterm|addon-fit)\.(js|css)$/.test(name) && !/^openui-(bundle\.min\.js|styles\.css|frame\.html)$/.test(name)) { res.statusCode = 404; res.end('not found'); return }
      const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'static', name)
      try {
        const body = fs.readFileSync(file)
        res.setHeader('content-type', name.endsWith('.css') ? 'text/css; charset=utf-8' : name.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8')
        // OpenUI 画框页会随版本调（量高逻辑），不缓存；两个 3MB 的资源照旧长缓存。
        res.setHeader('cache-control', name.endsWith('.html') ? 'no-store' : 'public, max-age=86400')
        res.end(body)
      } catch { res.statusCode = 404; res.end('not found') }
    },
  }), 'ai-panel: terminal assets')

  /**
   * GET /dsh-ai-panel/pty?cli=pi&cwd=…
   * Starts that CLI's own interactive TUI in a real PTY (ConPTY on Windows) and
   * streams its bytes as SSE base64 frames. Keyboard input comes back through
   * POST /dsh-ai-panel/pty-input. Nothing about the CLI is reimplemented here —
   * the panel only supplies the glass.
   */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/pty',
    auth: 'required',
    handler: (req, res) => {
      if (!nodePty) {
        res.statusCode = 503
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ ok: false, error: 'node-pty 未安装（在插件目录执行 npm i node-pty）' }))
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const cli = url.searchParams.get('cli') ?? 'pi'
      const cwd = resolveCwd(config, cli, url.searchParams.get('cwd'))
      // ?session=<id> continues that conversation (the panel thread's own id),
      // so the terminal opens on the same history instead of a blank slate.
      const sessionArg = (url.searchParams.get('session') ?? '').trim()
      const spec = ptySpec(cli, config, sessionArg)
      // The browser measured its own pane and sent the geometry: honour it, or
      // the TUI lays itself out for a screen the user cannot see.
      const cols = Math.min(400, Math.max(40, Number(url.searchParams.get('cols')) || 100))
      const rows = Math.min(200, Math.max(10, Number(url.searchParams.get('rows')) || 30))
      let fellBack = false
      let closedByClient = false
      if (!spec) {
        res.statusCode = 400
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ ok: false, error: `不支持的终端：${cli}` }))
        return
      }
      const id = randomUUID()
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.write(': open\n\n')
      // 终端也会长时间没有新画面（等一个慢命令），同样会被 300 秒的空闲切断 ——
      // 补注释帧，连接就不会被闲置掐断。
      const ping = setInterval(() => {
        try { res.write(': ping\n\n') } catch { /* client gone */ }
      }, 15000)
      const stopPing = () => clearInterval(ping)
      res.on('close', stopPing)
      const frame = (payload) => {
        try { res.write(`data: ${JSON.stringify(payload)}\n\n`) } catch { /* client gone */ }
      }
      frame({ id, kind: 'started', cli })
      let child
      let spawnStartedAt = Date.now()
      let sessionWatch = null
      const stopSessionWatch = () => {
        if (sessionWatch) { clearInterval(sessionWatch); sessionWatch = null }
      }
      // Fresh Codex TUI (no resume id) creates a brand-new thread on disk.
      // Announce its id so the panel thread can follow it from the first turn.
      const watchNewCodexSession = () => {
        stopSessionWatch()
        if (cli !== 'codex') return
        const home = codexHome(config.codexPath)
        if (!home) return
        const bornAfter = spawnStartedAt
        sessionWatch = setInterval(() => {
          const found = findNewCodexRollout(home, cwd, bornAfter)
          if (!found) return
          stopSessionWatch()
          frame({ id, kind: 'session', sessionId: found })
        }, 800)
        if (typeof sessionWatch.unref === 'function') sessionWatch.unref()
      }
      try {
        child = nodePty.spawn(spec.file, spec.args, {
          name: 'xterm-256color', cols, rows, cwd, env: spec.env,
        })
      } catch (error) {
        frame({ id, kind: 'error', error: String((error && error.message) || error) })
        res.end()
        return
      }
      PTY_SESSIONS.set(id, { pty: child, res, cli })
      if (!sessionArg) watchNewCodexSession()
      let bytesSeen = 0
      child.onData((data) => {
        bytesSeen += data.length
        frame({ id, kind: 'data', b64: Buffer.from(data, 'utf8').toString('base64') })
      })
      child.onExit(({ exitCode }) => {
        stopSessionWatch()
        // A resume id the CLI has never heard of makes it print an error and
        // exit almost immediately — mcode even exits 0 after printing
        // "Session not found", so the exit code alone cannot be trusted.
        // Rather than leave the user staring at a dead pane, fall back once to
        // a fresh session and say so.
        const diedYoung = Date.now() - spawnStartedAt < 15000
        if (sessionArg && !fellBack && !closedByClient && diedYoung) {
          fellBack = true
          frame({ id, kind: 'info', text: `会话 ${sessionArg} 打不开，已改为新会话` })
          const fresh = ptySpec(cli, config, '')
          try {
            child = nodePty.spawn(fresh.file, fresh.args, {
              name: 'xterm-256color', cols, rows, cwd, env: fresh.env,
            })
            PTY_SESSIONS.set(id, { pty: child, res, cli })
            bytesSeen = 0
            spawnStartedAt = Date.now()
            if (cli === 'codex') watchNewCodexSession()
            child.onData((data) => {
              bytesSeen += data.length
              frame({ id, kind: 'data', b64: Buffer.from(data, 'utf8').toString('base64') })
            })
            child.onExit(({ exitCode: code }) => {
              stopSessionWatch()
              frame({ id, kind: 'exit', code })
              PTY_SESSIONS.delete(id)
              try { res.end() } catch { /* already closed */ }
            })
            return
          } catch (error) {
            frame({ id, kind: 'error', error: String((error && error.message) || error) })
          }
        }
        frame({ id, kind: 'exit', code: exitCode })
        PTY_SESSIONS.delete(id)
        try { res.end() } catch { /* already closed */ }
      })
      req.on('close', () => {
        closedByClient = true
        stopSessionWatch()
        const live = PTY_SESSIONS.get(id)
        if (live) { try { live.pty.kill() } catch { /* gone */ } PTY_SESSIONS.delete(id) }
      })
    },
  }), 'ai-panel: pty stream')

  /** POST /dsh-ai-panel/pty-input  { id, b64 } — keystrokes into that terminal. */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/pty-input',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      let body
      try { body = await readBody(req, 512 * 1024) } catch (error) {
        res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: error.message })); return
      }
      const live = PTY_SESSIONS.get(body.id)
      if (!live) { res.end(JSON.stringify({ ok: false, error: 'terminal is gone' })); return }
      try {
        live.pty.write(Buffer.from(String(body.b64 ?? ''), 'base64').toString('utf8'))
        res.end(JSON.stringify({ ok: true }))
      } catch (error) {
        res.end(JSON.stringify({ ok: false, error: String(error.message || error) }))
      }
    },
  }), 'ai-panel: pty input')

  /** POST /dsh-ai-panel/pty-resize { id, cols, rows } — keep the TUI in shape. */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/pty-resize',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      let body
      try { body = await readBody(req, 64 * 1024) } catch (error) {
        res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: error.message })); return
      }
      const live = PTY_SESSIONS.get(body.id)
      if (!live) { res.end(JSON.stringify({ ok: false, error: 'terminal is gone' })); return }
      try {
        live.pty.resize(Math.max(20, Number(body.cols) || 120), Math.max(6, Number(body.rows) || 32))
        res.end(JSON.stringify({ ok: true }))
      } catch (error) {
        res.end(JSON.stringify({ ok: false, error: String(error.message || error) }))
      }
    },
  }), 'ai-panel: pty resize')

  /** POST /dsh-ai-panel/pty-close { id } */
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/dsh-ai-panel/pty-close',
    auth: 'required',
    handler: async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      let body
      try { body = await readBody(req, 64 * 1024) } catch { body = {} }
      const live = PTY_SESSIONS.get(body.id)
      if (live) { try { live.pty.kill() } catch { /* gone */ } PTY_SESSIONS.delete(body.id) }
      res.end(JSON.stringify({ ok: true }))
    },
  }), 'ai-panel: pty close')

  // 交付产物（只读）：/dsh-ai-panel/file、/dsh-ai-panel/artifacts、/dsh-ai-panel/open。
  // 允许的根 = 各家的工作目录；没配工作目录时的兜底若是整个用户主目录则不放行
  // （那会把范围放到最大），其余由 artifacts.js 自己按白名单与敏感名再筛一遍。
  registerArtifactRoutes(ctx, {
    getRoots: () => {
      const home = path.resolve(os.homedir())
      const roots = new Set()
      for (const agent of AGENTS) {
        const root = resolveCwd(config, agent.cli)
        if (root && path.resolve(root) !== home) roots.add(root)
      }
      return [...roots]
    },
  })

  log(`ready: ${config.claudePath} / ${config.codexPath}`)
}
