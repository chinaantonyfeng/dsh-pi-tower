/**
 * 派塔台 · 八席升级检查（只读）。
 *
 * 只做两件事：问上游「最新版本是什么」，再看本机装的是什么；从不自动升级、
 * 不改任何 CLI 的配置、不把版本结果写盘。结果由调用方缓存。
 *
 * 数据来源（都是公开只读接口）：
 *   - 七家 npm 包：<registry>/<pkg>/latest 的 version（npmmirror 优先，npmjs 兜底）
 *   - Hermes：GitHub releases/latest（正式版）+ commits/main（源码 main 频道的提交）
 *
 * 版本比较按「点分数字」逐段比，所以既适配 semver（1.10.0 < 1.11.0），
 * 也适配日期版本（2026.12.10 < 2026.12.20）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export const UPDATE_TARGETS = Object.freeze({
  claude: { label: 'Claude Code', package: '@anthropic-ai/claude-code' },
  codex: { label: 'Codex', package: '@openai/codex' },
  hermes: { label: 'Hermes', github: 'NousResearch/hermes-agent' },
  pi: { label: 'Pi', package: '@earendil-works/pi-coding-agent' },
  openclaw: { label: 'OpenClaw', package: 'openclaw' },
  opencode: { label: 'OpenCode', package: 'opencode-ai' },
  mcode: { label: 'MiniMax Code', package: '@minimax-ai/code' },
  kimi: { label: 'Kimi Code', package: '@moonshot-ai/kimi-code' },
})

const REGISTRIES = [
  { id: 'npmmirror', base: 'https://registry.npmmirror.com' },
  { id: 'npmjs', base: 'https://registry.npmjs.org' },
]
const HERMES_REPO = 'NousResearch/hermes-agent'
const HERMES_LATEST_RELEASE = `https://api.github.com/repos/${HERMES_REPO}/releases/latest`
const HERMES_MAIN_COMMIT = `https://api.github.com/repos/${HERMES_REPO}/commits/main`

function errorText(error) {
  const name = String(error?.name ?? '')
  if (name === 'AbortError' || name === 'TimeoutError') return 'timeout'
  return String(error?.message ?? error).slice(0, 160)
}

/** 把 `--version` 的一行输出或 manifest 版本号解析成可比较的数字版本与可选提交号。 */
export function parseVersionText(text) {
  if (text == null) return { version: null, commit: null }
  const value = String(text)
  const match = value.match(/(?:^|[^\d.])v?(\d+(?:\.\d+){1,3})(?=$|[^\d])/i)
  const commitMatch = value.match(/\.g([0-9a-f]{6,40})\b/i)
  return { version: match ? match[1] : null, commit: commitMatch ? commitMatch[1].toLowerCase() : null }
}

function versionParts(value) {
  const raw = String(value ?? '').trim().replace(/^v/i, '').split(/[+-]/)[0]
  if (!raw) return null
  const parts = raw.split('.').map((part) => Number.parseInt(part, 10))
  if (!parts.length || parts.some((part) => !Number.isFinite(part) || part < 0)) return null
  return parts
}

/**
 * 比较两个版本：返回 1（a 更新）、-1（b 更新）、0（相同）或 null（无法解析）。
 * 只比较数字主体；`1.0.4+1248.gxxxx` 这种 git 距离后缀不参与比较。
 */
export function compareVersions(a, b) {
  const left = versionParts(a)
  const right = versionParts(b)
  if (!left || !right) return null
  const width = Math.max(left.length, right.length, 3)
  for (let index = 0; index < width; index += 1) {
    const x = left[index] ?? 0
    const y = right[index] ?? 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

async function fetchJson(url, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  if (typeof timer.unref === 'function') timer.unref()
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/json', 'user-agent': 'dsh-pi-tower-update-check' },
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

async function latestFromRegistries(pkg, timeoutMs) {
  let lastError = null
  for (const registry of REGISTRIES) {
    try {
      // scoped 包在路径里要把 `/` 编码成 %2f；两个源都验证过这种写法。
      const url = `${registry.base}/${pkg.replace('/', '%2f')}/latest`
      const data = await fetchJson(url, timeoutMs)
      const parsed = parseVersionText(data?.version)
      if (!parsed.version) throw new Error('响应里没有版本号')
      return { version: parsed.version, raw: String(data.version), source: registry.id, url }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('没有可用的 npm 源')
}

async function latestHermes(timeoutMs) {
  const [releaseResult, mainResult] = await Promise.allSettled([
    fetchJson(HERMES_LATEST_RELEASE, timeoutMs),
    fetchJson(HERMES_MAIN_COMMIT, timeoutMs),
  ])
  const errors = []
  let release = null
  let main = null
  if (releaseResult.status === 'fulfilled') {
    const tag = String(releaseResult.value?.tag_name ?? '').trim()
    const parsed = parseVersionText(tag)
    if (parsed.version) {
      release = {
        tag: tag.startsWith('v') || tag.startsWith('V') ? tag : `v${parsed.version}`,
        version: parsed.version,
        publishedAt: releaseResult.value?.published_at ?? null,
        url: releaseResult.value?.html_url ?? null,
      }
    } else {
      errors.push('release: 没有 tag')
    }
  } else {
    errors.push(`release: ${errorText(releaseResult.reason)}`)
  }
  if (mainResult.status === 'fulfilled') {
    const sha = String(mainResult.value?.sha ?? '').toLowerCase()
    if (/^[0-9a-f]{7,40}$/.test(sha)) {
      main = {
        sha,
        shortSha: sha.slice(0, 7),
        date: mainResult.value?.commit?.committer?.date ?? mainResult.value?.commit?.author?.date ?? null,
      }
    } else {
      errors.push('main: 响应里没有 sha')
    }
  } else {
    errors.push(`main: ${errorText(mainResult.reason)}`)
  }
  if (!release && !main) throw new Error(errors.join('; ') || 'GitHub 不可达')
  return { release, main, errors }
}

/** 读 CLI 所在 npm 包的 package.json（只在名字匹配预期包时采用，避免读到无关包）。 */
function installedFromManifest(cli, file) {
  const expected = UPDATE_TARGETS[cli]?.package
  if (!expected) return null
  let directory
  try {
    const stat = fs.statSync(file)
    directory = stat.isDirectory() ? file : path.dirname(file)
  } catch {
    return null
  }
  for (let depth = 0; depth < 12 && directory; depth += 1) {
    const manifest = path.join(directory, 'package.json')
    try {
      if (fs.existsSync(manifest)) {
        const data = JSON.parse(fs.readFileSync(manifest, 'utf8'))
        if (data?.name === expected && typeof data.version === 'string') {
          const parsed = parseVersionText(data.version)
          return {
            version: parsed.version ?? data.version,
            raw: data.version,
            commit: null,
            from: 'manifest',
          }
        }
      }
    } catch { /* 继续向上找 */ }
    const parent = path.dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return null
}

function probeVersionOutput(file, { resolveShim, killTree, timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    let target = file
    if (/\.(cmd|bat)$/i.test(file) && typeof resolveShim === 'function') {
      try { target = resolveShim(file) ?? file } catch { /* 用原路径 */ }
    }
    const viaNode = /\.(js|mjs|cjs)$/i.test(target)
    const executable = viaNode ? process.execPath : target
    const args = viaNode ? [target, '--version'] : ['--version']
    const env = viaNode ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env
    let done = false
    let stdout = ''
    let stderr = ''
    let child = null
    const finish = (value) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try {
        if (killTree) killTree(child)
        else child?.kill()
      } catch { /* 已退出 */ }
      finish({ version: null, raw: null, commit: null, error: 'timeout', from: 'probe' })
    }, timeoutMs)
    try {
      child = spawn(executable, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      })
      child.stdout?.on('data', (chunk) => { if (stdout.length < 4096) stdout += chunk.toString() })
      child.stderr?.on('data', (chunk) => { if (stderr.length < 2048) stderr += chunk.toString() })
      child.on('error', (error) => finish({ version: null, raw: null, commit: null, error: errorText(error), from: 'probe' }))
      child.on('close', () => {
        const output = (stdout.trim() || stderr.trim())
        const first = output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
        const parsed = parseVersionText(first)
        finish({
          version: parsed.version,
          raw: first ? first.slice(0, 200) : null,
          commit: parsed.commit,
          error: parsed.version ? null : '版本输出无法识别',
          from: 'probe',
        })
      })
    } catch (error) {
      finish({ version: null, raw: null, commit: null, error: errorText(error), from: 'probe' })
    }
  })
}

/**
 * 探测已装版本。npm 管理的 CLI 直接读自己的 package.json；其余（或找不到包时）
 * 退回 `<cli> --version`。只读、绝不安装或修改任何东西。
 */
export async function probeInstalledVersions(entries, options = {}) {
  const result = {}
  await Promise.all((entries || []).map(async (entry) => {
    const cli = entry?.cli
    const file = entry?.file
    if (!cli) return
    if (!file || !fs.existsSync(file)) {
      result[cli] = { version: null, raw: null, commit: null, error: '未安装或路径不存在', from: 'none' }
      return
    }
    let shimPath = file
    if (/\.(cmd|bat)$/i.test(file) && typeof options.resolveShim === 'function') {
      try { shimPath = options.resolveShim(file) ?? file } catch { /* 用原路径 */ }
    }
    const manifest = installedFromManifest(cli, shimPath)
    if (manifest) { result[cli] = manifest; return }
    result[cli] = await probeVersionOutput(file, options)
  }))
  return result
}

function normalizeInstalled(value) {
  if (typeof value === 'string') {
    const parsed = parseVersionText(value)
    return { version: parsed.version, raw: value, commit: parsed.commit, error: null }
  }
  const raw = value?.raw ?? value?.version ?? null
  const parsed = parseVersionText(raw)
  return {
    version: value?.version ?? parsed.version,
    raw,
    commit: value?.commit ?? value?.installedCommit ?? parsed.commit ?? null,
    error: value?.error ?? null,
  }
}

/**
 * 创建检查器。`getInstalled` 由宿主注入（返回 { cli: {version,raw,commit,error} }）。
 * - TTL 内直接用缓存，避免每次打开页面都打上游；默认 2 小时（用户定的节奏：
 *   启动时查一次、之后最多每 2 小时一轮；手动 ?refresh=1 仍会立即重查，
 *   所以自己升级完想马上刷新提示，不用等缓存过期）；
 * - 结果全失败时只缓存很短时间，网络恢复后能自动重试；
 * - force=true 时忽略缓存（手动刷新/测试用）。
 */
export const UPDATE_CHECK_TTL_MS = 2 * 60 * 60 * 1000

export function createUpdateChecker(options = {}) {
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : UPDATE_CHECK_TTL_MS
  const failTtlMs = Number(options.failTtlMs) > 0 ? Number(options.failTtlMs) : 60 * 1000
  const requestTimeoutMs = Number(options.requestTimeoutMs) > 0 ? Number(options.requestTimeoutMs) : 8000
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  let cached = null
  let cachedAt = 0
  let inflight = null
  const fresh = () => Boolean(cached) && (now() - cachedAt) < (cached.ok === false ? failTtlMs : ttlMs)

  async function compute() {
    let installed = {}
    let installedError = null
    try {
      installed = (await options.getInstalled?.()) ?? {}
    } catch (error) {
      installedError = errorText(error)
    }
    const agents = await Promise.all(Object.entries(UPDATE_TARGETS).map(async ([cli, target]) => {
      const inst = normalizeInstalled(installed[cli])
      const info = {
        cli,
        label: target.label,
        package: target.package ?? null,
        installed: inst.version,
        installedRaw: inst.raw ?? inst.version ?? null,
        installedCommit: inst.commit,
        latest: null,
        latestVersion: null,
        available: false,
        source: null,
        checkedAt: null,
        error: inst.error && !inst.version ? inst.error : null,
      }
      if (installedError && !inst.version) info.error = installedError
      try {
        if (target.github) {
          const data = await latestHermes(requestTimeoutMs)
          info.source = 'github'
          info.release = data.release
          info.main = data.main
          if (data.release) {
            info.latest = data.release.tag
            info.latestVersion = data.release.version
            info.publishedAt = data.release.publishedAt
          }
          const releaseNewer = Boolean(info.latestVersion && inst.version && compareVersions(info.latestVersion, inst.version) === 1)
          // 源码 main 频道的版本号带 `+<提交数>.g<短sha>`；只要远端 main 的 sha 变了就是有新版。
          const mainTip = /\+\d+\.g[0-9a-f]{6,}\b/i.test(String(inst.raw ?? ''))
          const commitMoved = Boolean(mainTip && inst.commit && data.main?.sha && !data.main.sha.startsWith(inst.commit))
          info.available = Boolean(releaseNewer || commitMoved)
          info.via = commitMoved && !releaseNewer ? 'main' : 'release'
          if (!info.latest && data.main) info.latest = `main ${data.main.shortSha}`
          if (data.errors?.length) info.warning = data.errors.join('; ')
        } else {
          const data = await latestFromRegistries(target.package, requestTimeoutMs)
          info.source = data.source
          info.latest = data.version
          info.latestVersion = data.version
          info.available = Boolean(inst.version && data.version && compareVersions(data.version, inst.version) === 1)
        }
      } catch (error) {
        info.error = errorText(error)
      }
      info.checkedAt = new Date(now()).toISOString()
      return info
    }))
    const map = {}
    for (const info of agents) map[info.cli] = info
    return {
      ok: agents.some((info) => Boolean(info.latestVersion || info.main)),
      checkedAt: new Date(now()).toISOString(),
      agents: map,
      updatable: agents.filter((info) => info.available === true).map((info) => info.cli),
    }
  }

  function refresh(force = false) {
    if (inflight) return inflight
    if (!force && fresh()) return Promise.resolve(cached)
    inflight = (async () => {
      try {
        const payload = await compute()
        cached = payload
        cachedAt = now()
        return payload
      } catch (error) {
        const payload = {
          ok: false,
          checkedAt: new Date(now()).toISOString(),
          agents: {},
          updatable: [],
          error: errorText(error),
        }
        cached = payload
        cachedAt = now()
        return payload
      } finally {
        inflight = null
      }
    })()
    return inflight
  }

  /** 有未过期的缓存立即返回；首次、过期或 force 时等待一次重查（约 1–3 秒）。 */
  async function get({ force = false } = {}) {
    if (force) return refresh(true)
    if (cached && fresh()) return cached
    return refresh(false)
  }

  return { get, refresh, peek: () => cached }
}
