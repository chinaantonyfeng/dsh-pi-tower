/**
 * 派塔台 · 内置飞书 IM（参考 DSH-IM 的长连接 + chat 映射 + 双向记录思路，独立实现）。
 *
 * 边界（产品约定）：
 *   - 飞书入站回合：回复发回原飞书聊天，同时写入服务端共享线程 → Web 面板也能看到；
 *   - 电脑端发起的回合：只写入共享线程、只在 Web 显示，绝不调用飞书发送接口；
 *   - 同一个飞书 chat_id 永远映射到同一条线程；线程里的原生 CLI sessionId
 *     由电脑端与飞书共用，只有成功拿到非空 sessionId 才更新，从不因普通消息新建会话。
 *
 * 数据文件（都在 DSH home 下，绝不写其他 CLI 的配置）：
 *   ai-panel-im.json      每席飞书应用配置（含 AppSecret，仅服务端读取，接口永不回传）
 *   ai-panel-threads.json 共享线程与消息（电脑端 + 飞书同一份）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import * as lark from '@larksuiteoapi/node-sdk'

// qrcode 是 CommonJS 包；用 createRequire 取默认导出（避免热重载后 ESM 空 re-export）。
const requireFromHere = createRequire(import.meta.url)
const QRCode = requireFromHere('qrcode')

/** 只开放这五个席位；Hermes / OpenClaw 各有自己的官方飞书插件，不纳入。 */
export const FEISHU_SEATS = Object.freeze(['claude', 'codex', 'pi', 'opencode', 'mcode'])
const SEAT_LABELS = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi', opencode: 'OpenCode', mcode: 'MiniMax Code' }
/** 扫码新建机器人时预填到飞书授权页的权限：私聊/群 @ 收消息 + 机器人发消息 + 消息表情回应（「敲键盘的小黄人」输入提示）。 */
const FEISHU_TYPING_SCOPE = 'im:message.reactions:write_only'
const FEISHU_QR_SCOPES = Object.freeze(['im:message.p2p_msg:readonly', 'im:message.group_at_msg:readonly', 'im:message:send_as_bot', FEISHU_TYPING_SCOPE])
const FEISHU_TYPING_EMOJI = 'OnIt'
const QR_ACTIVE_STATES = new Set(['starting', 'qr_ready', 'polling', 'slow_down', 'domain_switched'])
const QR_DONE_STATES = new Set(['saving', 'succeeded'])

function safeVerificationUrl(value) {
  try {
    const url = new URL(String(value))
    if (url.protocol !== 'https:') return false
    const host = url.hostname.toLowerCase()
    return host === 'feishu.cn' || host.endsWith('.feishu.cn') || host === 'larksuite.com' || host.endsWith('.larksuite.com')
  } catch { return false }
}

function errorText(error) {
  return String(error?.message ?? error ?? '').slice(0, 240)
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8')
  try { fs.chmodSync(temp, 0o600) } catch { /* Windows 无 POSIX 位 */ }
  try {
    fs.renameSync(temp, file)
  } catch {
    try { fs.unlinkSync(file) } catch { /* 不存在 */ }
    fs.renameSync(temp, file)
  }
  try { fs.chmodSync(file, 0o600) } catch { /* Windows */ }
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function clip(value, limit) {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断 ${text.length - limit} 字符）` : text
}

function legacyMessageId(cli, key, index, message) {
  const fingerprint = [cli, key, index, message?.role || '', message?.ts || '', String(message?.text ?? '').slice(0, 400)].join('|')
  return `legacy-${createHash('sha1').update(fingerprint).digest('hex').slice(0, 20)}`
}

/**
 * 共享线程存储。浏览器（电脑端）与飞书都读写这一份；同步采用「按消息 id 合并」，
 * 不做整表覆盖，避免一端上传旧快照把另一端刚写入的飞书消息冲掉。
 */
export function createSharedThreadStore({ filePath, log = () => {} } = {}) {
  const loaded = readJson(filePath, { version: 1, threads: {} })
  const data = { version: 1, threads: loaded.threads && typeof loaded.threads === 'object' ? loaded.threads : {} }
  for (const thread of Object.values(data.threads)) {
    if (!Array.isArray(thread.messages)) thread.messages = []
    if (!Number.isFinite(thread.nextSeq)) thread.nextSeq = thread.messages.reduce((max, m) => Math.max(max, Number(m.seq) || 0), 0) + 1
    if (!thread.origin) thread.origin = 'feishu'
    if (!thread.updatedAt) thread.updatedAt = Date.now()
  }
  const save = () => writeJsonAtomic(filePath, data)

  const api = {
    filePath,
    list(cli) {
      return Object.values(data.threads)
        .filter((thread) => !cli || thread.cli === cli)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .map((thread) => clone({ ...thread, messages: [...thread.messages].sort((a, b) => (a.seq || 0) - (b.seq || 0)) }))
    },
    get(key) {
      return data.threads[key] || null
    },
    /** 同一 (cli, chatId) 总是同一条线程；重复调用不会新建。 */
    ensureFeishuThread(cli, chatId, meta = {}) {
      const key = `im:${cli}:${chatId}`
      let thread = data.threads[key]
      if (!thread) {
        thread = {
          key, cli, title: String(meta.title || '飞书会话').slice(0, 80), sessionId: null,
          origin: 'feishu', createdAt: Date.now(), updatedAt: Date.now(), nextSeq: 1, messages: [],
          feishu: {
            chatId, chatType: meta.chatType || 'p2p', ownerOpenId: meta.ownerOpenId || null,
          },
        }
        data.threads[key] = thread
        save()
        return thread
      }
      let touched = false
      if (meta.chatType && thread.feishu?.chatType !== meta.chatType) { thread.feishu = { ...(thread.feishu || {}), chatType: meta.chatType }; touched = true }
      if (meta.ownerOpenId && !thread.feishu?.ownerOpenId) { thread.feishu = { ...(thread.feishu || {}), ownerOpenId: meta.ownerOpenId }; touched = true }
      if (meta.title && (!thread.title || thread.title === '飞书会话') && thread.messages.length === 0) { thread.title = String(meta.title).slice(0, 80); touched = true }
      if (touched) save()
      return thread
    },
    appendMessage(key, message) {
      const thread = data.threads[key]
      if (!thread) return null
      const seq = Number.isFinite(thread.nextSeq) ? thread.nextSeq : (thread.nextSeq = thread.messages.reduce((max, m) => Math.max(max, Number(m.seq) || 0), 0) + 1)
      thread.nextSeq = seq + 1
      const stored = {
        ...message,
        id: typeof message.id === 'string' && message.id ? message.id : `m${seq}`,
        seq,
        ts: message.ts || Date.now(),
        done: message.done !== false,
      }
      thread.messages.push(stored)
      thread.updatedAt = Date.now()
      save()
      return stored
    },
    updateMessage(key, id, patch = {}) {
      const thread = data.threads[key]
      const message = thread?.messages.find((item) => item.id === id)
      if (!message) return null
      for (const field of ['text', 'error', 'done', 'tools', 'usage', 'endedAt', 'startedAt', 'deliveryError', 'thinking', 'artifacts']) {
        if (patch[field] !== undefined) message[field] = patch[field]
      }
      thread.updatedAt = Date.now()
      save()
      return message
    },
    setSessionId(key, sessionId) {
      const thread = data.threads[key]
      if (!thread || typeof sessionId !== 'string' || !sessionId || thread.sessionId === sessionId) return false
      thread.sessionId = sessionId
      thread.updatedAt = Date.now()
      save()
      return true
    },
    /**
     * 合并电脑端上传的快照：只接受 origin=desktop 的消息更新/追加；
     * 飞书来源消息只认服务端。sessionId 只接受非空值，且不覆盖服务端已有的不同值。
     */
    syncFromClient(cli, incomingThreads) {
      let changed = false
      for (const incoming of Array.isArray(incomingThreads) ? incomingThreads : []) {
        if (!incoming || typeof incoming.key !== 'string' || !incoming.key.startsWith('im:')) continue
        const thread = data.threads[incoming.key]
        if (!thread || thread.cli !== cli) continue
        if (typeof incoming.sessionId === 'string' && incoming.sessionId && thread.sessionId !== incoming.sessionId) {
          if (!thread.sessionId) { thread.sessionId = incoming.sessionId; changed = true }
        }
        if (incoming.feishu && typeof incoming.feishu === 'object') {
          const next = { ...thread.feishu, ...incoming.feishu }
          if (JSON.stringify(next) !== JSON.stringify(thread.feishu)) { thread.feishu = next; changed = true }
        }
        const messages = Array.isArray(incoming.messages) ? incoming.messages : []
        for (const [index, raw] of messages.entries()) {
          if (!raw || typeof raw !== 'object') continue
          const origin = raw.origin || 'desktop'
          if (origin === 'feishu') continue // 飞书来源以服务端为准，客户端不能改
          const id = typeof raw.id === 'string' && raw.id ? raw.id : legacyMessageId(cli, incoming.key, index, raw)
          let existing = thread.messages.find((item) => item.id === id)
          if (existing) {
            if (existing.origin === 'feishu') continue
            let touched = false
            if (typeof raw.text === 'string' && existing.text !== raw.text) { existing.text = clip(raw.text, 200000); touched = true }
            if (typeof raw.error === 'string' && (existing.error || '') !== raw.error) { existing.error = String(raw.error).slice(0, 2000); touched = true }
            if (typeof raw.done === 'boolean' && existing.done !== raw.done) { existing.done = raw.done; touched = true }
            if (Array.isArray(raw.tools)) { existing.tools = raw.tools.slice(-24); touched = true }
            if (typeof raw.thinking === 'string' && existing.thinking !== raw.thinking) { existing.thinking = raw.thinking.slice(-8000); touched = true }
            if (Array.isArray(raw.artifacts)) { existing.artifacts = raw.artifacts.slice(0, 12); touched = true }
            if (raw.endedAt && !existing.endedAt) { existing.endedAt = raw.endedAt; touched = true }
            if (raw.startedAt && !existing.startedAt) { existing.startedAt = raw.startedAt; touched = true }
            if (touched) { changed = true; thread.updatedAt = Math.max(thread.updatedAt || 0, raw.ts || Date.now()) }
            continue
          }
          const seq = Number.isFinite(thread.nextSeq) ? thread.nextSeq : (thread.nextSeq = thread.messages.reduce((max, m) => Math.max(max, Number(m.seq) || 0), 0) + 1)
          thread.nextSeq = seq + 1
          const stored = {
            id, seq, ts: raw.ts || Date.now(), role: raw.role === 'assistant' ? 'assistant' : 'user',
            text: clip(raw.text, 200000), origin: 'desktop', done: raw.done !== false,
          }
          if (typeof raw.error === 'string' && raw.error) stored.error = raw.error.slice(0, 2000)
          if (Array.isArray(raw.tools)) stored.tools = raw.tools.slice(-24)
          if (typeof raw.thinking === 'string' && raw.thinking) stored.thinking = raw.thinking.slice(-8000)
          if (Array.isArray(raw.artifacts)) stored.artifacts = raw.artifacts.slice(0, 12)
          if (raw.startedAt) stored.startedAt = raw.startedAt
          if (raw.endedAt) stored.endedAt = raw.endedAt
          thread.messages.push(stored)
          thread.updatedAt = Math.max(thread.updatedAt || 0, stored.ts)
          changed = true
        }
      }
      if (changed) save()
      return api.list(cli)
    },
  }
  return api
}

/** 把长回复按段落/长度切成飞书单条文本消息可接受的大小。 */
export function splitFeishuText(text, limit = 3200) {
  const value = String(text ?? '')
  if (!value) return []
  if (value.length <= limit) return [value]
  const chunks = []
  let rest = value
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n\n', limit)
    if (cut < Math.floor(limit * 0.4)) cut = rest.lastIndexOf('\n', limit)
    if (cut < Math.floor(limit * 0.4)) cut = limit
    chunks.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).replace(/^\n+/, '')
  }
  if (rest.trim()) chunks.push(rest.trimEnd())
  return chunks
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 飞书业务服务。`runTurn(cli, {prompt, sessionId, history})` 由 index.js 注入：
 * 它调用派塔台真实的 /chat 执行链，返回 `{ text, errors, sessionId, tools, usage, doneCode }`。
 */
export function createFeishuIm(options = {}) {
  const log = typeof options.log === 'function' ? options.log : () => {}
  const home = options.homeDir || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const configPath = options.configPath || path.join(home, 'ai-panel-im.json')
  const threadsPath = options.threadsPath || path.join(home, 'ai-panel-threads.json')
  const store = options.store || createSharedThreadStore({ filePath: threadsPath, log })
  const rawConfig = readJson(configPath, { version: 1, seats: {} })
  const config = { version: 1, seats: rawConfig.seats && typeof rawConfig.seats === 'object' ? rawConfig.seats : {} }
  for (const cli of FEISHU_SEATS) {
    if (!config.seats[cli]) config.seats[cli] = { enabled: false, appId: '', appSecret: '', allowedOpenIds: [], allowGroups: false }
    const seat = config.seats[cli]
    if (!Array.isArray(seat.allowedOpenIds)) seat.allowedOpenIds = []
  }
  const saveConfig = () => writeJsonAtomic(configPath, config)
  const active = new Map() // cli -> runtime
  const seatQueues = new Map()
  const seenMessages = new Map()
  const registrations = new Map() // cli -> 当前/最近一次扫码创建的尝试
  let closed = false

  function registrationSnapshot(cli) {
    const run = registrations.get(cli)
    if (!run) return null
    const now = Date.now()
    let state = run.state
    if (run.expiresAt && now >= run.expiresAt && QR_ACTIVE_STATES.has(state)) {
      state = 'expired'
      run.state = 'expired'
      run.qrCodeDataUrl = null
      run.error = '二维码已过期，请重新生成。'
      try { run.controller.abort() } catch { /* already aborted */ }
    }
    const showingQr = QR_ACTIVE_STATES.has(state) && Boolean(run.qrCodeDataUrl || run.verificationUrl)
    return {
      state,
      purpose: run.purpose || 'create',
      ...(showingQr && run.qrCodeDataUrl ? { qrCodeDataUrl: run.qrCodeDataUrl } : {}),
      ...(showingQr && run.verificationUrl ? { verificationUrl: run.verificationUrl } : {}),
      ...(run.expiresAt && QR_ACTIVE_STATES.has(state) ? { expiresAt: run.expiresAt, remainingSeconds: Math.max(0, Math.ceil((run.expiresAt - now) / 1000)) } : {}),
      ...(run.error ? { error: run.error } : {}),
      ...(run.pollIntervalMs ? { pollIntervalMs: run.pollIntervalMs } : {}),
      startedAt: run.startedAt,
    }
  }

  /**
   * 开始一次飞书扫码授权：SDK 负责设备授权与轮询。
   * mode='create'（默认）新建自建应用并保存凭据；mode='repair-typing' 对已有应用
   * 定向补开消息表情回复权限（「敲键盘的小黄人」输入提示），不新建应用、不改凭据。
   */
  function beginProvisioning(cli, mode = 'create') {
    if (!FEISHU_SEATS.includes(cli)) throw new Error(`这个席位不接入内置飞书：${cli}`)
    const repair = mode === 'repair-typing'
    const existing = config.seats[cli]
    if (repair && !(existing?.appId && existing?.appSecret)) throw new Error('请先配置并连接飞书机器人，再开通输入提示权限')
    const previous = registrations.get(cli)
    if (previous) {
      if (previous.expiryTimer) clearTimeout(previous.expiryTimer)
      previous.state = 'cancelled'
      try { previous.controller.abort() } catch { /* already aborted */ }
    }
    const run = {
      purpose: repair ? 'typing-repair' : 'create',
      controller: new AbortController(), state: 'starting', qrCodeDataUrl: null, verificationUrl: null,
      expiresAt: 0, error: null, pollIntervalMs: 1800, startedAt: Date.now(), expiryTimer: null,
    }
    registrations.set(cli, run)
    const current = () => registrations.get(cli) === run
    const fail = (error) => {
      if (!current()) return
      if (run.expiryTimer) { clearTimeout(run.expiryTimer); run.expiryTimer = null }
      run.qrCodeDataUrl = null
      run.verificationUrl = null
      const code = String(error?.code || '')
      if (run.state === 'expired' || code === 'expired_token') {
        run.state = 'expired'
        run.error = '二维码已过期，请重新生成。'
        return
      }
      if (code === 'abort' || run.state === 'cancelled') { run.state = 'cancelled'; run.error = null; return }
      if (code === 'access_denied') { run.state = 'denied'; run.error = '授权被拒绝，请重新扫码并在飞书里确认授权。'; return }
      run.state = 'error'
      run.error = `扫码接入失败：${String(error?.message || error || '未知错误').slice(0, 160)}`
      log(`${cli} 飞书扫码接入失败：${String(error?.message || error).slice(0, 160)}`)
    }
    const shared = {
      signal: run.controller.signal,
      onQRCodeReady: (info) => {
        if (!current()) return
        const url = String(info?.url || '')
        const expireIn = Number(info?.expireIn)
        if (!safeVerificationUrl(url) || !Number.isFinite(expireIn) || expireIn <= 0) {
          fail(new Error('飞书返回的二维码信息无效'))
          return
        }
        run.verificationUrl = url
        run.expiresAt = Date.now() + expireIn * 1000
        run.error = null
        run.state = 'qr_ready'
        QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 320, type: 'image/png' })
          .then((dataUrl) => { if (current() && run.verificationUrl === url) run.qrCodeDataUrl = dataUrl })
          .catch((error) => log(`${cli} 生成飞书二维码图片失败：${errorText(error)}`))
        run.expiryTimer = setTimeout(() => {
          if (!current() || QR_DONE_STATES.has(run.state) || run.state === 'cancelled') return
          run.state = 'expired'
          run.qrCodeDataUrl = null
          run.error = '二维码已过期，请重新生成。'
          try { run.controller.abort() } catch { /* already aborted */ }
        }, expireIn * 1000)
        if (typeof run.expiryTimer.unref === 'function') run.expiryTimer.unref()
      },
      onStatusChange: (info) => {
        if (!current() || run.state === 'expired' || QR_DONE_STATES.has(run.state) || run.state === 'cancelled') return
        const status = String(info?.status || '')
        if (status === 'polling' || status === 'slow_down' || status === 'domain_switched') {
          run.state = 'polling'
          if (status === 'slow_down' && Number.isFinite(Number(info.interval))) {
            run.pollIntervalMs = Math.max(800, Math.min(10000, Number(info.interval) * 1000))
          }
        }
      },
    }
    const options = repair ? {
      source: 'pi-tower-typing-repair',
      domain: 'accounts.feishu.cn',
      appId: existing.appId,
      addons: { preset: false, scopes: { tenant: [FEISHU_TYPING_SCOPE] } },
      ...shared,
    } : {
      source: 'pi-tower',
      createOnly: true,
      appPreset: {
        name: '{user} 的派塔台助手',
        desc: '连接派塔台（PI TOWER）：在飞书里和你电脑上的 AI 编程助手对话。',
      },
      addons: {
        preset: false,
        scopes: { tenant: [...FEISHU_QR_SCOPES] },
        events: { items: { tenant: ['im.message.receive_v1'] } },
      },
      ...shared,
    }
    let pending
    try {
      pending = lark.registerApp(options)
    } catch (error) {
      fail(error)
      return status()
    }
    Promise.resolve(pending).then((result) => {
      if (!current()) return
      if (run.expiryTimer) { clearTimeout(run.expiryTimer); run.expiryTimer = null }
      const appId = String(result?.client_id || '').trim()
      const appSecret = String(result?.client_secret || '').trim()
      if (repair) {
        const cfg = config.seats[cli]
        if (appId !== cfg.appId) { fail(new Error('授权返回的应用与当前席位不一致')); return }
        if (appSecret) cfg.appSecret = appSecret
        cfg.typingPermission = true
        saveConfig()
        run.state = 'succeeded'
        run.error = null
        log(`${cli} 飞书输入提示权限已开通（消息表情回应）`)
        if (!closed) startRuntime(cli)
        return
      }
      if (!appId || !appSecret) { fail(new Error('飞书未返回有效的应用凭证')); return }
      run.state = 'saving'
      run.qrCodeDataUrl = null
      run.verificationUrl = null
      const cfg = config.seats[cli]
      cfg.appId = appId
      cfg.appSecret = appSecret
      cfg.enabled = true
      cfg.typingPermission = true
      const ownerOpenId = typeof result?.user_info?.open_id === 'string' ? result.user_info.open_id.trim() : ''
      if (ownerOpenId && (!Array.isArray(cfg.allowedOpenIds) || cfg.allowedOpenIds.length === 0)) cfg.allowedOpenIds = [ownerOpenId]
      saveConfig()
      run.state = 'succeeded'
      run.error = null
      log(`${cli} 飞书扫码接入成功：应用已创建并保存，开始长连接`)
      if (!closed) startRuntime(cli)
    }, fail)
    return status()
  }

  function cancelProvisioning(cli) {
    const run = registrations.get(cli)
    if (!run) return status()
    run.state = 'cancelled'
    run.qrCodeDataUrl = null
    run.verificationUrl = null
    run.error = null
    if (run.expiryTimer) { clearTimeout(run.expiryTimer); run.expiryTimer = null }
    try { run.controller.abort() } catch { /* already aborted */ }
    return status()
  }

  function seatStatus(cli) {
    const cfg = config.seats[cli]
    const runtime = active.get(cli)
    const configured = Boolean(cfg.appId && cfg.appSecret)
    return {
      cli, label: SEAT_LABELS[cli] || cli,
      configured, appId: cfg.appId || '', hasSecret: Boolean(cfg.appSecret),
      enabled: Boolean(cfg.enabled && configured), wantEnabled: Boolean(cfg.enabled),
      allowedOpenIds: [...cfg.allowedOpenIds], allowGroups: Boolean(cfg.allowGroups),
      typingPermission: cfg.typingPermission === true,
      typingError: runtime?.typingError || '',
      connected: runtime?.state === 'connected',
      state: runtime ? runtime.state : (cfg.enabled && !configured ? 'incomplete' : 'disabled'),
      lastError: runtime?.lastError || '',
      lastEventAt: runtime?.lastEventAt || null,
      startedAt: runtime?.startedAt || null,
      threadCount: store.list(cli).length,
      provisioning: registrationSnapshot(cli),
    }
  }

  function status() {
    return { ok: true, seats: Object.fromEntries(FEISHU_SEATS.map((cli) => [cli, seatStatus(cli)])) }
  }

  function stopRuntime(cli) {
    const runtime = active.get(cli)
    if (!runtime) return
    active.delete(cli)
    runtime.closed = true
    try { runtime.ws?.close({ force: true }) } catch { /* already closed */ }
  }

  function startRuntime(cli) {
    stopRuntime(cli)
    const cfg = config.seats[cli]
    if (closed || !cfg?.enabled || !cfg.appId || !cfg.appSecret) return null
    const runtime = {
      cli, appId: cfg.appId, appSecret: cfg.appSecret, state: 'connecting', lastError: '',
      startedAt: Date.now(), lastEventAt: null, closed: false, client: null, ws: null,
    }
    active.set(cli, runtime)
    try {
      const appId = cfg.appId
      const appSecret = cfg.appSecret
      const client = new lark.Client({ appId, appSecret, appType: lark.AppType.SelfBuild })
      runtime.client = client
      const ws = new lark.WSClient({
        appId, appSecret, loggerLevel: lark.LoggerLevel.error,
        onReady() { if (active.get(cli) === runtime && !runtime.closed) { runtime.state = 'connected'; runtime.lastError = ''; log(`${cli} 飞书长连接已建立`) } },
        onError(error) { if (active.get(cli) === runtime && !runtime.closed) { runtime.state = 'error'; runtime.lastError = errorText(error); log(`${cli} 飞书长连接失败：${runtime.lastError}`) } },
        onReconnecting() { if (active.get(cli) === runtime && !runtime.closed) runtime.state = 'reconnecting' },
        onReconnected() { if (active.get(cli) === runtime && !runtime.closed) { runtime.state = 'connected'; runtime.lastError = '' } },
      })
      runtime.ws = ws
      const dispatcher = new lark.EventDispatcher({ loggerLevel: lark.LoggerLevel.error }).register({
        'im.message.receive_v1': async (data) => {
          runtime.lastEventAt = Date.now()
          try { await handleEvent(cli, data, runtime) } catch (error) {
            runtime.lastError = errorText(error)
            log(`${cli} 飞书消息处理异常：${runtime.lastError}`)
          }
        },
      })
      const started = ws.start({ eventDispatcher: dispatcher })
      if (started && typeof started.catch === 'function') {
        started.catch((error) => {
          if (active.get(cli) === runtime && !runtime.closed) { runtime.state = 'error'; runtime.lastError = errorText(error); log(`${cli} 飞书长连接启动失败：${runtime.lastError}`) }
        })
      }
    } catch (error) {
      runtime.state = 'error'
      runtime.lastError = errorText(error)
      log(`${cli} 飞书初始化失败：${runtime.lastError}`)
    }
    return runtime
  }

  async function saveSeat(cli, patch = {}) {
    if (!FEISHU_SEATS.includes(cli)) return { ok: false, error: `这个席位不接入内置飞书：${cli}` }
    const cfg = config.seats[cli]
    let restart = false
    if (typeof patch.enabled === 'boolean' && cfg.enabled !== patch.enabled) { cfg.enabled = patch.enabled; restart = true }
    if (typeof patch.appId === 'string') {
      const next = patch.appId.trim()
      if (next !== cfg.appId) { cfg.appId = next; restart = true }
    }
    if (patch.clearSecret === true) {
      if (cfg.appSecret) { cfg.appSecret = ''; restart = true }
      cfg.allowedOpenIds = []
    } else if (typeof patch.appSecret === 'string' && patch.appSecret.trim()) {
      const next = patch.appSecret.trim()
      if (next !== cfg.appSecret) { cfg.appSecret = next; restart = true }
    }
    if (Array.isArray(patch.allowedOpenIds)) {
      cfg.allowedOpenIds = [...new Set(patch.allowedOpenIds.map((id) => String(id).trim()).filter(Boolean))]
    }
    if (typeof patch.allowGroups === 'boolean') cfg.allowGroups = patch.allowGroups
    saveConfig()
    if (restart) {
      if (cfg.enabled && cfg.appId && cfg.appSecret) startRuntime(cli)
      else stopRuntime(cli)
    }
    return { ok: true, ...status() }
  }

  function rememberMessage(id) {
    if (!id) return false
    const now = Date.now()
    const old = seenMessages.get(id)
    if (old && now - old < 10 * 60 * 1000) return true
    seenMessages.set(id, now)
    if (seenMessages.size > 800) {
      for (const [key, at] of seenMessages) { if (now - at > 10 * 60 * 1000) seenMessages.delete(key); if (seenMessages.size <= 500) break }
    }
    return false
  }

  async function sendFeishuText(runtime, chatId, text) {
    if (typeof options.sendText === 'function') {
      for (const chunk of splitFeishuText(text)) await options.sendText(runtime, { chatId, text: chunk })
      return
    }
    const client = runtime?.client
    if (!client) throw new Error('飞书机器人尚未初始化')
    const api = client.im?.v1?.message || client.im?.message
    if (!api || typeof api.create !== 'function') throw new Error('飞书 SDK 缺少 message.create 接口')
    for (const chunk of splitFeishuText(text)) {
      await api.create({
        params: { receive_id_type: 'chat_id' },
        data: { receive_id: chatId, msg_type: 'text', content: JSON.stringify({ text: chunk }) },
      })
    }
  }

  function reactionApi(runtime) {
    const client = runtime?.client
    return client?.im?.v1?.messageReaction || client?.im?.messageReaction || null
  }

  function reactionErrorInfo(error) {
    const data = error?.response?.data ?? error
    return {
      code: Number(data?.code ?? error?.code ?? 0),
      msg: String(data?.msg || data?.message || error?.message || error || '未知错误').slice(0, 200),
    }
  }

  async function removeFeishuTyping(runtime, api, messageId, reactionId) {
    try {
      const response = await api.delete({ path: { message_id: messageId, reaction_id: reactionId } })
      if (response?.code !== undefined && response.code !== 0) {
        throw Object.assign(new Error(response.msg || 'delete failed'), { response: { data: response } })
      }
    } catch (error) {
      log(`${runtime.cli} 飞书输入提示表情移除失败：${reactionErrorInfo(error).msg}`)
    }
  }

  /**
   * 飞书没有原生 typing API：给用户这条消息加一个「敲键盘的小黄人」表情回应（OnIt），
   * 回复发出（或本轮失败）后删除。只在飞书长连接处于 connected 时尝试；任何失败静默降级，
   * 绝不影响消息回复。缺少权限时记在配置里，前端抽屉据此提供定向扫码开通。
   */
  function beginFeishuTyping(runtime, messageId) {
    const noop = { stop: async () => {} }
    if (!runtime || runtime.closed || runtime.state !== 'connected' || !messageId) return noop
    const api = reactionApi(runtime)
    if (!api || typeof api.create !== 'function' || typeof api.delete !== 'function') return noop
    let stopped = false
    const created = Promise.resolve()
      .then(() => api.create({ path: { message_id: messageId }, data: { reaction_type: { emoji_type: FEISHU_TYPING_EMOJI } } }))
      .then((response) => {
        if (response?.code !== undefined && response.code !== 0) {
          throw Object.assign(new Error(response.msg || 'create failed'), { response: { data: response } })
        }
        const id = response?.data?.reaction_id
        if (!id) throw new Error('飞书表情回应未返回 reaction_id')
        return id
      })
    created.then(() => {
      runtime.typingError = ''
      const cfg = config.seats[runtime.cli]
      if (cfg && cfg.typingPermission !== true) { cfg.typingPermission = true; saveConfig() }
    }, (error) => {
      const info = reactionErrorInfo(error)
      if (info.code === 99991672) {
        runtime.typingError = 'missing-scope'
        const cfg = config.seats[runtime.cli]
        if (cfg) { cfg.typingPermission = false; saveConfig() }
        log(`${runtime.cli} 飞书输入提示未开启：应用缺少「消息表情回复」权限（${FEISHU_TYPING_SCOPE}）`)
      } else {
        runtime.typingError = info.msg
        log(`${runtime.cli} 飞书输入提示表情添加失败：${info.msg}`)
      }
    })
    return {
      stop: async () => {
        if (stopped) return
        stopped = true
        let id = null
        try { id = await Promise.race([created, sleep(8000).then(() => null)]) } catch { id = null }
        if (id) { await removeFeishuTyping(runtime, api, messageId, id); return }
        // 创建请求超时但稍后才成功：等它回来再删，避免表情永远留在用户消息上。
        created.then((lateId) => { if (lateId) void removeFeishuTyping(runtime, api, messageId, lateId) }, () => {})
      },
    }
  }

  function enqueueSeat(cli, task) {
    const previous = seatQueues.get(cli) || Promise.resolve()
    const next = previous.then(task, task)
    seatQueues.set(cli, next.catch(() => {}))
    return next
  }

  async function waitForIdle(cli) {
    let waited = 0
    while (typeof options.isBusy === 'function' && options.isBusy(cli) && waited < 15 * 60 * 1000) {
      await sleep(1000)
      waited += 1000
    }
    if (waited > 0) await sleep(700) // 给电脑端把本轮结束的 sessionId/消息同步到服务端
  }

  async function executeTurn(runtime, threadKey, prompt, promptMessageId, assistantId) {
    const cli = runtime.cli
    const threadBefore = store.get(threadKey)
    if (!threadBefore) return
    let result = { text: '', errors: [], sessionId: null, tools: [], usage: null, doneCode: null }
    try {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await waitForIdle(cli)
        const thread = store.get(threadKey) || threadBefore
        let sessionId = thread.sessionId || undefined
        if (!sessionId && cli === 'pi') sessionId = randomUUID()
        const own = thread.messages.find((message) => message.id === promptMessageId)
        const ownSeq = own ? Number(own.seq) || 0 : Number.MAX_SAFE_INTEGER
        const history = thread.messages
          .filter((message) => message && message.id !== assistantId && typeof message.text === 'string' && message.text.trim()
            && (message.role === 'user' || message.role === 'assistant')
            && (ownSeq === Number.MAX_SAFE_INTEGER || Number(message.seq) <= ownSeq))
          .slice(-40)
          .map((message) => ({ role: message.role, text: message.text }))
        try {
          result = await options.runTurn(cli, { prompt, sessionId, history })
        } catch (error) {
          result = { text: '', errors: [errorText(error)], sessionId: null, tools: [], usage: null, doneCode: null }
        }
        if (Array.isArray(result.errors) && result.errors.some((item) => /上一轮还在跑/.test(String(item)))) { await sleep(1500); continue }
        break
      }
    } catch (error) {
      result.errors = [...(result.errors || []), errorText(error)]
    }
    const errors = (Array.isArray(result.errors) ? result.errors : []).map((item) => String(item || '').trim()).filter(Boolean)
    const error = errors.join('\n')
    const text = String(result.text || '').trim()
    store.updateMessage(threadKey, assistantId, {
      text, error, done: true, endedAt: Date.now(), tools: Array.isArray(result.tools) ? result.tools : [],
      ...(result.usage ? { usage: result.usage } : {}),
    })
    if (typeof result.sessionId === 'string' && result.sessionId) store.setSessionId(threadKey, result.sessionId)
    let outbound = text
    if (!outbound) outbound = error ? `⚠ 处理失败：${error}` : '（智能体没有返回文字内容）'
    else if (error) outbound += `\n\n⚠ ${error}`
    try {
      await sendFeishuText(active.get(cli) || runtime, threadBefore.feishu?.chatId || store.get(threadKey)?.feishu?.chatId, outbound)
    } catch (error) {
      const message = errorText(error)
      log(`${cli} 飞书回复发送失败：${message}`)
      store.updateMessage(threadKey, assistantId, { deliveryError: message })
    }
  }

  /** 飞书事件入口（SDK 长连接回调；也供离线测试直接调用）。 */
  async function handleEvent(cli, data, runtime = active.get(cli)) {
    if (!FEISHU_SEATS.includes(cli)) return
    const cfg = config.seats[cli]
    const message = data?.message
    const sender = data?.sender
    if (!message || !message.chat_id) return
    if (sender?.sender_type && sender.sender_type !== 'user') return
    const messageId = String(message.message_id || '')
    if (rememberMessage(messageId)) return
    const chatId = String(message.chat_id)
    const chatType = String(message.chat_type || 'p2p')
    const openId = String(sender?.sender_id?.open_id || sender?.sender_id?.user_id || sender?.sender_id?.union_id || '')
    const allowed = Array.isArray(cfg.allowedOpenIds) ? cfg.allowedOpenIds : (cfg.allowedOpenIds = [])
    if (!allowed.length && openId) {
      // 首次私聊主张所有权：只有第一个给机器人发消息的人进入白名单；接口不返回他的完整 open_id。
      allowed.push(openId)
      saveConfig()
      log(`${cli} 飞书机器人已绑定首位使用者（白名单自动建立）`)
    } else if (!allowed.includes(openId)) {
      log(`${cli} 忽略未在白名单内的飞书用户`)
      return
    }
    if (chatType !== 'p2p' && !cfg.allowGroups) return
    if (chatType !== 'p2p' && !(Array.isArray(message.mentions) && message.mentions.length)) return
    if (message.message_type !== 'text') {
      try { await sendFeishuText(runtime || {}, chatId, '目前内置飞书第一版只支持文本消息，图片/文件请先在电脑端使用。') } catch (error) { log(`发送不支持提示失败：${errorText(error)}`) }
      return
    }
    let text = ''
    try { text = String(JSON.parse(message.content || '{}').text || '') } catch { text = '' }
    text = text.replace(/@_user_\d+/g, ' ').replace(/@_all/g, ' ').replace(/[ \t]+\n/g, '\n').trim()
    if (!text) return
    const title = text.replace(/\s+/g, ' ').slice(0, 40)
    const thread = store.ensureFeishuThread(cli, chatId, { chatType, ownerOpenId: openId, title })
    if (thread.messages.some((item) => item.feishuMessageId === messageId)) return
    const userMessage = store.appendMessage(thread.key, {
      role: 'user', text, origin: 'feishu', senderOpenId: openId, senderName: '飞书用户',
      feishuMessageId: messageId || undefined,
    })
    const bound = runtime || active.get(cli)
    if (!bound) return
    const assistant = store.appendMessage(thread.key, { role: 'assistant', text: '', origin: 'feishu', done: false, startedAt: Date.now() })
    // 收到合法入站消息、且该席飞书在线时才亮起「输入中」；回复发出或失败后一定移除。
    const typing = beginFeishuTyping(bound, messageId)
    const task = async () => {
      try { await executeTurn(bound, thread.key, text, userMessage.id, assistant.id) }
      finally { await typing.stop() }
    }
    const queued = enqueueSeat(cli, task)
    queued.catch((error) => log(`${cli} 飞书回合失败：${errorText(error)}`))
  }

  function startAll() {
    if (closed) return
    for (const cli of FEISHU_SEATS) {
      const cfg = config.seats[cli]
      if (cfg?.enabled && cfg.appId && cfg.appSecret) startRuntime(cli)
    }
  }

  function close() {
    closed = true
    for (const cli of [...active.keys()]) stopRuntime(cli)
    for (const run of registrations.values()) {
      if (run.expiryTimer) { clearTimeout(run.expiryTimer); run.expiryTimer = null }
      try { run.controller.abort() } catch { /* already aborted */ }
    }
  }

  return {
    store, configPath, threadsPath,
    status, saveSeat, startAll, close, beginProvisioning, cancelProvisioning,
    beginPermissionRepair: (cli) => beginProvisioning(cli, 'repair-typing'),
    listThreads: (cli) => store.list(cli),
    syncThreads: (cli, threads) => store.syncFromClient(cli, threads),
    handleEvent,
    // 供自动化测试/诊断，不暴露到 HTTP
    _rawConfig: () => config,
    _runtime: (cli) => active.get(cli),
  }
}
