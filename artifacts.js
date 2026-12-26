/**
 * 派塔台（PI TOWER）· 交付产物（artifacts）服务端模块。
 *
 * agent 交回来的东西要能在面板里直接点开看：图片显示并点击放大、视频直接播放、
 * 网页 / PDF / 文本内联预览，其它给下载。这个模块只做三件事：
 *
 *   ① 判定一个文件算不算「产物」—— 白名单扩展名 + 每类体积上限；
 *   ② 把「只许在允许的工作目录里读文件」做成一道闸 —— 真实路径（挡住符号链接逃逸）+
 *      敏感目录段 / 敏感文件名拒绝 + 只服务普通文件；
 *   ③ 提供三条与面板同源的路由：
 *        GET  /dsh-ai-panel/file       取一个产物（支持 Range，可强制下载）
 *        GET  /dsh-ai-panel/artifacts  列某个允许根下的产物（按 mtime 倒序）
 *        POST /dsh-ai-panel/open       用系统默认程序打开一个产物
 *
 * 硬规矩（改动前先读一遍）：
 *   - 只读磁盘。除了「用系统默认程序打开」会启动一个外部程序之外，本模块绝不写、
 *     删、改任何用户文件。
 *   - 只 import node:fs / node:path / node:child_process。
 *   - 错误响应只给一句短话：不回显服务器上的完整路径，更不回显文件内容。
 *   - 文件里不出现任何机器路径、用户名、内网地址或密钥字面量（发包闸门会扫）；
 *     注释里举例一律用 <工作目录> 之类的占位说法。
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const MB = 1024 * 1024
const GB = 1024 * MB

/* ------------------------------------------------------------------ 白名单 */

/** 一组扩展名共用同一个 kind / inline / maxBytes，只是 mime 各不相同。 */
function extGroup(kind, inline, maxBytes, mimes) {
  const out = {}
  for (const [ext, mime] of Object.entries(mimes)) {
    out[ext] = Object.freeze({ kind, mime, inline, maxBytes })
  }
  return out
}

/**
 * 扩展名（小写、不含点）→ { kind, mime, inline, maxBytes }。
 * 表是冻结的、无原型的：既防止被顺手改坏，也防止 `constructor` 之类的键冒充扩展名。
 * 不在表里的扩展名一律不服务（classifyArtifact 返回 null）。
 */
export const ARTIFACT_EXT = Object.freeze(Object.assign(Object.create(null), {
  ...extGroup('image', true, 64 * MB, {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    avif: 'image/avif',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
  }),
  ...extGroup('video', true, 2 * GB, {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    mkv: 'video/x-matroska',
  }),
  ...extGroup('audio', true, 512 * MB, {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
  }),
  ...extGroup('pdf', true, 128 * MB, { pdf: 'application/pdf' }),
  ...extGroup('html', true, 16 * MB, { html: 'text/html', htm: 'text/html' }),
  ...extGroup('text', true, 8 * MB, {
    txt: 'text/plain',
    md: 'text/markdown',
    markdown: 'text/markdown',
    csv: 'text/csv',
    log: 'text/plain',
    json: 'application/json',
    jsonc: 'application/json',
    yaml: 'application/yaml',
    yml: 'application/yaml',
    xml: 'application/xml',
    toml: 'application/toml',
    ini: 'text/plain',
  }),
  ...extGroup('code', true, 8 * MB, {
    js: 'text/javascript',
    ts: 'text/plain',
    tsx: 'text/plain',
    jsx: 'text/plain',
    py: 'text/x-python',
    go: 'text/x-go',
    rs: 'text/rust',
    java: 'text/x-java-source',
    c: 'text/x-c',
    cpp: 'text/x-c++src',
    h: 'text/x-c',
    hpp: 'text/x-c++hdr',
    cs: 'text/plain',
    rb: 'text/x-ruby',
    php: 'text/x-php',
    sh: 'text/x-shellscript',
    ps1: 'text/plain',
    bat: 'text/plain',
    sql: 'text/x-sql',
  }),
  ...extGroup('office', false, 256 * MB, {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    doc: 'application/msword',
    xls: 'application/vnd.ms-excel',
    ppt: 'application/vnd.ms-powerpoint',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    odp: 'application/vnd.oasis.opendocument.presentation',
  }),
  ...extGroup('archive', false, 1 * GB, {
    zip: 'application/zip',
    '7z': 'application/x-7z-compressed',
    rar: 'application/vnd.rar',
    tar: 'application/x-tar',
    gz: 'application/gzip',
    tgz: 'application/gzip',
    bz2: 'application/x-bzip2',
  }),
}))

/**
 * 这个文件算不算产物。扩展名一律小写比较；返回的是一份新对象（改它不会污染白名单）。
 * @returns {{ kind: string, mime: string, inline: boolean, maxBytes: number, ext: string } | null}
 */
export function classifyArtifact(filePath) {
  if (typeof filePath !== 'string' || !filePath) return null
  const ext = path.extname(filePath).toLowerCase().slice(1)
  if (!ext || !Object.prototype.hasOwnProperty.call(ARTIFACT_EXT, ext)) return null
  const entry = ARTIFACT_EXT[ext]
  return {
    kind: entry.kind,
    mime: entry.mime,
    inline: entry.inline,
    maxBytes: entry.maxBytes,
    ext,
  }
}

/* -------------------------------------------------------------- 敏感名 / 段 */

const DENIED_NAME_PARTS = ['secret', 'credential', 'password', 'passwd']
const DENIED_NAME_EXTS = new Set(['pem', 'key', 'ppk', 'kdbx', 'pfx', 'p12'])
const DENIED_NAMES = new Set(['id_rsa', 'id_ed25519'])

/**
 * 文件名是否敏感（true = 拒绝）。大小写不敏感。
 * 非字符串 / 空串按「拒绝」处理：闸门宁可多拒一次，也不猜。
 */
export function isDeniedName(name) {
  if (typeof name !== 'string' || !name) return true
  const lower = name.toLowerCase()
  if (lower.startsWith('.env') || lower.includes('.env.')) return true
  if (DENIED_NAME_PARTS.some((part) => lower.includes(part))) return true
  if (DENIED_NAMES.has(lower)) return true
  const ext = path.extname(lower).slice(1)
  if (ext && DENIED_NAME_EXTS.has(ext)) return true
  return false
}

const DENIED_SEGMENTS = new Set([
  '.ssh', '.aws', '.gnupg', '.kube', '.docker', '.git', 'node_modules',
  '.dsh', '.minimax', '.mmx', '.claude', '.codex', '.config', 'appdata',
])

/**
 * 路径段是否敏感目录（true = 拒绝）。大小写不敏感。
 * 非字符串 / 空串按「拒绝」处理。
 */
export function isDeniedSegment(segment) {
  if (typeof segment !== 'string' || !segment) return true
  return DENIED_SEGMENTS.has(segment.toLowerCase())
}

/**
 * 噪音过滤（2026-12-17）：给「给人看的产物」用 —— 产物抽屉的列表（makeListHandler）和
 * 「本轮产物」（index.js 的 collectTurnArtifacts）共用同一口径。只影响「列出来」，
 * 不影响按路径直接读 / 预览：回答里自己写出路径的文件照样能点开。
 * 背景：codex 在小说项目里跑一轮，追踪底账、角色状态卡、写手提示词（.story/work/…/writer_prompt.md）
 * 全被当成「产物」列出来，用户完全看不懂。内部工作文件不是交付物。
 */
const NOISE_ARTIFACT_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '.venv', 'venv', '__pycache__', '.next', '.nuxt',
  '.cache', '.pnpm-store', '.npm', '.yarn', 'dist', 'build', 'coverage', '.idea', '.vscode', 'tmp',
  'logs', 'log', 'cache', 'state', 'states', 'sessions', 'session', 'history', 'backups', 'backup',
  'tracking', '.story', '追踪', '追蹤',
])
/** 隐藏目录 / 状态账本 / 依赖构建 / 会话日志之类的目录不算产物目录。 */
export function isNoiseArtifactDir(name) {
  if (typeof name !== 'string' || !name) return true
  return name.startsWith('.') || NOISE_ARTIFACT_DIRS.has(name.toLowerCase())
}
const NOISE_ARTIFACT_NAME = /^(?:tracking\b|_?tracking[-_]|writer_prompt\b|prompt[-_]|\.)/i
const NOISE_ARTIFACT_EXT = /\.(?:bak|tmp|temp|log|lock|swp|swo|orig|rej)$/i
/** 隐藏文件、追踪底账、写手/提示词文件、备份 / 临时 / 日志类文件不算产物。 */
export function isNoiseArtifactFile(name) {
  if (typeof name !== 'string' || !name) return true
  return NOISE_ARTIFACT_NAME.test(name) || NOISE_ARTIFACT_EXT.test(name) || /\.bak[-.]/i.test(name)
}

/** 把一个路径拆成段（两种分隔符都算），丢掉空段。 */
function segmentsOf(target) {
  return String(target).split(/[\\/]+/).filter((segment) => segment.length > 0)
}

/* ------------------------------------------------------------------ 路径闸门 */

function artifactError(code, status, message) {
  const error = new Error(message)
  error.code = code
  error.status = status
  return error
}

function realpathOrNull(target) {
  try {
    return fs.realpathSync(target)
  } catch {
    return null
  }
}

/**
 * 允许根 → 真实根。只留：绝对路径、真实存在、是目录、自己不含敏感段。
 * 解析不了的根直接跳过（面板还没配工作目录时就是「一个根都没有」，全部拒绝）。
 */
function realRoots(roots) {
  const out = []
  const list = Array.isArray(roots) ? roots : []
  for (const raw of list) {
    if (typeof raw !== 'string' || !raw || !path.isAbsolute(raw)) continue
    const real = realpathOrNull(raw)
    if (!real || out.includes(real)) continue
    let stat
    try {
      stat = fs.statSync(real)
    } catch {
      continue
    }
    if (!stat.isDirectory()) continue
    if (segmentsOf(real).some(isDeniedSegment)) continue
    out.push(real)
  }
  return out
}

/** 真实文件路径是否严格位于真实根之下（根本身不算）。 */
function isInside(realRoot, realFile) {
  const rel = path.relative(realRoot, realFile)
  if (!rel) return false
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../') || rel.startsWith('..\\')) return false
  if (path.isAbsolute(rel)) return false
  return true
}

/**
 * 把「请求的路径」变成「可以放心读的真实文件」。
 *
 * 顺序：先按请求里的写法拒一遍敏感段 / 敏感名（不存在的东西也不该被试探），再取真实
 * 路径（符号链接在这里被解开），再对真实路径复查一遍敏感段 / 敏感名，然后要求真实路径
 * 严格位于某个真实根之下，最后要求它是普通文件。
 *
 * @param {string} requested 绝对路径
 * @param {string[]} roots 允许根（绝对路径）
 * @returns {{ file: string, stat: import('node:fs').Stats }}
 * @throws {Error} err.code ∈ OUTSIDE_ROOT(403) | NOT_FOUND(404) | DENIED(403) | NOT_FILE(400)
 */
export function resolveArtifact(requested, roots) {
  if (typeof requested !== 'string' || !requested.trim()) {
    throw artifactError('OUTSIDE_ROOT', 403, 'forbidden')
  }
  const wanted = requested.trim()
  if (!path.isAbsolute(wanted)) throw artifactError('OUTSIDE_ROOT', 403, 'forbidden')
  if (segmentsOf(wanted).some(isDeniedSegment)) throw artifactError('DENIED', 403, 'forbidden')
  if (isDeniedName(path.basename(wanted))) throw artifactError('DENIED', 403, 'forbidden')

  // 一个可用根都没有（还没配工作目录 / 根全都解析不了）：直接拒，连磁盘都不碰，
  // 免得靠 404/403 的差别去试探文件存不存在。
  const allowed = realRoots(roots)
  if (!allowed.length) throw artifactError('OUTSIDE_ROOT', 403, 'forbidden')

  let file
  try {
    file = fs.realpathSync(wanted)
  } catch (error) {
    const code = error?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') throw artifactError('NOT_FOUND', 404, 'not found')
    throw artifactError('DENIED', 403, 'forbidden')
  }
  if (segmentsOf(file).some(isDeniedSegment)) throw artifactError('DENIED', 403, 'forbidden')
  if (isDeniedName(path.basename(file))) throw artifactError('DENIED', 403, 'forbidden')

  if (!allowed.some((root) => isInside(root, file))) {
    throw artifactError('OUTSIDE_ROOT', 403, 'forbidden')
  }

  let stat
  try {
    stat = fs.statSync(file)
  } catch {
    throw artifactError('NOT_FOUND', 404, 'not found')
  }
  if (!stat.isFile()) throw artifactError('NOT_FILE', 400, 'not a file')
  return { file, stat }
}

/* ------------------------------------------------------------ 从文字里抽路径 */

/** 抽路径时遇到就截断的字符（引号、尖括号、竖线、通配符、括号尾巴、中文标点…）。 */
const STOP_CHARS = new Set([
  '\n', '\r', '\t', '\0',
  '"', "'", '`',
  '<', '>', '|', '*', '?',
  ')', ',', ';', ']', '}',
  '。', '，', '、', '；', '：', '！', '？',
  '（', '）', '【', '】', '《', '》', '「', '」', '『', '』',
  '“', '”', '‘', '’', '…', '·', '—', '～', '\u3000',
])

/** 先把 URL 整段涂掉：https://… / file://… 里的斜杠不是路径。 */
const URL_RE = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'<>`|)\]}\\,;*?。，、；：！？（）【】《》「」『』“”‘’…·—～]+/g

function maskUrls(text) {
  return text.replace(URL_RE, (match) => ' '.repeat(match.length))
}

/**
 * 锚点前面若是这些字符，就说明它不是一条独立的绝对路径：
 * 字母数字与分隔符（URL / 已有的路径内部），以及 `.` `~` `%`（./ ../ ~/ %VAR% 这类相对或
 * 展开写法里的斜杠）。
 */
const PREV_BLOCKS_ANCHOR = /[A-Za-z0-9:/\\.~%]/

function isDriveAnchor(text, index) {
  const head = text[index]
  const isLetter = (head >= 'A' && head <= 'Z') || (head >= 'a' && head <= 'z')
  if (!isLetter || text[index + 1] !== ':') return false
  const next = text[index + 2]
  if (next !== '/' && next !== '\\') return false
  const prev = index > 0 ? text[index - 1] : ''
  return !PREV_BLOCKS_ANCHOR.test(prev)
}

function isUncAnchor(text, index) {
  if (text[index] !== '\\' || text[index + 1] !== '\\') return false
  const prev = index > 0 ? text[index - 1] : ''
  if (PREV_BLOCKS_ANCHOR.test(prev)) return false
  return /^[^\\/\s]+\\[^\\/\s]+/.test(text.slice(index + 2))
}

function isPosixAnchor(text, index) {
  if (text[index] !== '/') return false
  const prev = index > 0 ? text[index - 1] : ''
  return !PREV_BLOCKS_ANCHOR.test(prev)
}

function isAnchorAt(text, index) {
  return isDriveAnchor(text, index) || isUncAnchor(text, index) || isPosixAnchor(text, index)
}

const LEADING_JUNK = /^[\s"'`(<[{]+/
const TRAILING_JUNK = /[\s"'`)>\]}.,;:!?]+$/

/**
 * 把一段「从锚点扫到停止符」的粗候选收成一个像样的路径：
 * 先去掉首尾标点；整段不像路径时，再按空格逐段往回退（路径里允许空格，但后面常跟着
 * 一句人话），取仍然能通过白名单的最长前缀。
 */
function normalizeCandidate(raw) {
  let out = String(raw).replace(LEADING_JUNK, '').replace(TRAILING_JUNK, '')
  out = out.replace(/[\\/]+$/, '')
  if (!out) return ''
  if (classifyArtifact(out)) return out
  const tokens = out.split(' ')
  for (let count = tokens.length - 1; count >= 1; count -= 1) {
    const prefix = tokens.slice(0, count).join(' ').replace(TRAILING_JUNK, '')
    if (prefix && classifyArtifact(prefix)) return prefix
  }
  return ''
}

/**
 * 纯函数：从一段文字里抽出「绝对路径 + 白名单扩展名」的产物路径，去重、保序。
 * 不碰磁盘、不抛异常；输入不是字符串就返回空数组。客户端也用同一套规则。
 *
 * @param {string} text
 * @returns {string[]}
 */
export function collectArtifactPaths(text) {
  if (typeof text !== 'string' || !text) return []
  try {
    const masked = maskUrls(text)
    const out = []
    const seen = new Set()
    let index = 0
    while (index < masked.length) {
      if (!isAnchorAt(masked, index)) {
        index += 1
        continue
      }
      let end = index + 1
      while (end < masked.length && !STOP_CHARS.has(masked[end]) && !isAnchorAt(masked, end)) end += 1
      const candidate = normalizeCandidate(masked.slice(index, end))
      if (candidate && !seen.has(candidate)) {
        seen.add(candidate)
        out.push(candidate)
      }
      index = end > index ? end : index + 1
    }
    return out
  } catch {
    return []
  }
}

/* ------------------------------------------------------------------ HTTP 公共 */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', String(Buffer.byteLength(body)))
  res.end(body)
}

function httpStatusOf(error) {
  return Number.isInteger(error?.status) ? error.status : 500
}

/** 错误只回一句短话：越界与敏感一律是 forbidden，不回显服务器上的完整路径。 */
function shortMessageFor(error) {
  switch (error?.code) {
    case 'OUTSIDE_ROOT':
    case 'DENIED':
      return 'forbidden'
    case 'NOT_FOUND':
      return 'not found'
    case 'NOT_FILE':
      return 'not a file'
    default:
      return 'internal error'
  }
}

function safeRoots(getRoots) {
  try {
    const roots = typeof getRoots === 'function' ? getRoots() : []
    if (!Array.isArray(roots)) return []
    return roots.filter((root) => typeof root === 'string' && root && path.isAbsolute(root))
  } catch {
    return []
  }
}

function requestUrl(req) {
  try {
    return new URL(req.url ?? '/', 'http://localhost')
  } catch {
    return null
  }
}

function methodNotAllowed(res, allow) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  sendJson(res, 405, { ok: false, error: 'method not allowed' })
}

/* ---------------------------------------------------------- GET …/file */

/** 这些扩展名是文本，但 mime 不是 text/*：照样补 charset=utf-8。 */
const TEXTUAL_EXTS = new Set(['json', 'jsonc', 'xml', 'yaml', 'yml', 'toml'])

function contentTypeFor(info) {
  const textual = info.mime.startsWith('text/') || TEXTUAL_EXTS.has(info.ext)
  return textual ? `${info.mime}; charset=utf-8` : info.mime
}

/** 文件名里的引号 / 反斜杠 / 非 ASCII 都要安全：ASCII 形式兜底 + filename* 传真名。 */
function contentDisposition(name, attachment) {
  const type = attachment ? 'attachment' : 'inline'
  const ascii = String(name).replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
  let star = ''
  try {
    const encoded = encodeURIComponent(name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
    if (encoded) star = `; filename*=UTF-8''${encoded}`
  } catch {
    // 非法代理对：只给 ASCII 形式
  }
  return `${type}; filename="${ascii}"${star}`
}

/**
 * 解析单段 Range。
 * @returns {{start: number, end: number} | 'unsatisfiable' | null} null = 不按 Range 处理（整文件 200）
 */
function parseRange(header, total) {
  if (typeof header !== 'string' || !header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null // 多段 / 别的单位 / 语法不对：整文件 200
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return null
  if (total <= 0) return null
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable'
    return { start: Math.max(0, total - suffix), end: total - 1 }
  }
  const start = Number(rawStart)
  if (Number.isNaN(start)) return null
  if (start >= total) return 'unsatisfiable'
  if (rawEnd === '') return { start, end: total - 1 }
  const end = Number(rawEnd)
  if (Number.isNaN(end)) return null
  if (end < start) return 'unsatisfiable'
  return { start, end: Math.min(end, total - 1) }
}

/**
 * GET /dsh-ai-panel/file?path=<绝对路径>[&dl=1]
 * 只接受 GET / HEAD。流式输出（不把大视频整文件读进内存），支持单段 Range。
 */
export function makeFileHandler({ getRoots } = {}) {
  return function handleArtifactFile(req, res) {
    const method = String(req.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      methodNotAllowed(res, 'GET, HEAD')
      return
    }
    const url = requestUrl(req)
    if (!url) {
      sendJson(res, 400, { ok: false, error: 'bad request' })
      return
    }
    const requested = url.searchParams.get('path')
    if (!requested || !requested.trim()) {
      sendJson(res, 400, { ok: false, error: 'path is required' })
      return
    }

    let resolved
    try {
      resolved = resolveArtifact(requested, safeRoots(getRoots))
    } catch (error) {
      sendJson(res, httpStatusOf(error), { ok: false, error: shortMessageFor(error) })
      return
    }
    const { file, stat } = resolved
    const info = classifyArtifact(file)
    if (!info) {
      sendJson(res, 415, { ok: false, error: 'unsupported file type' })
      return
    }
    const total = stat.size
    if (total > info.maxBytes) {
      sendJson(res, 413, { ok: false, error: 'file too large' })
      return
    }

    const range = parseRange(req.headers?.range, total)
    if (range === 'unsatisfiable') {
      res.setHeader('content-range', `bytes */${total}`)
      res.setHeader('accept-ranges', 'bytes')
      sendJson(res, 416, { ok: false, error: 'range not satisfiable' })
      return
    }

    const attachment = url.searchParams.get('dl') === '1'
    res.statusCode = range ? 206 : 200
    res.setHeader('content-type', contentTypeFor(info))
    res.setHeader('accept-ranges', 'bytes')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('content-disposition', contentDisposition(path.basename(file), attachment))
    // ★ 同源安全：html 与 svg 落在不透明源里，读不到面板的存储、也调不动面板接口。
    if (info.kind === 'html' || info.ext === 'svg') res.setHeader('content-security-policy', 'sandbox')
    let start = 0
    let end = total > 0 ? total - 1 : -1
    if (range) {
      start = range.start
      end = range.end
      res.setHeader('content-range', `bytes ${start}-${end}/${total}`)
    }
    res.setHeader('content-length', String(total === 0 ? 0 : end - start + 1))

    if (method === 'HEAD' || total === 0) {
      res.end()
      return
    }
    const stream = fs.createReadStream(file, { start, end })
    stream.on('error', () => {
      try {
        res.destroy()
      } catch {
        // 连接已经没了
      }
    })
    res.on('close', () => {
      stream.destroy()
    })
    stream.pipe(res)
  }
}

/* ----------------------------------------------------- GET …/artifacts */

const MAX_DEPTH = 6
const MAX_SCAN_ENTRIES = 50000

/**
 * GET /dsh-ai-panel/artifacts?root=<绝对路径>[&since=<毫秒>][&limit=<1..200>]
 * 递归扫描（深度上限 6），跳过敏感目录 / 敏感文件名 / 非白名单扩展名 / 超限体积，
 * 只收 mtimeMs >= since，按 mtime 倒序，截到 limit。读不了的子目录直接跳过，绝不 500。
 */
export function makeListHandler({ getRoots } = {}) {
  return function handleArtifactList(req, res) {
    const method = String(req.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      methodNotAllowed(res, 'GET, HEAD')
      return
    }
    const url = requestUrl(req)
    if (!url) {
      sendJson(res, 400, { ok: false, error: 'bad request' })
      return
    }
    const wanted = (url.searchParams.get('root') ?? '').trim()
    if (!wanted || !path.isAbsolute(wanted)) {
      sendJson(res, 400, { ok: false, error: 'root is required' })
      return
    }
    const sinceRaw = Number(url.searchParams.get('since') ?? 0)
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0
    const limitRaw = Number(url.searchParams.get('limit') ?? 100)
    const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(200, Math.floor(limitRaw)) : 100

    if (segmentsOf(wanted).some(isDeniedSegment)) {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return
    }
    const realRoot = realpathOrNull(wanted)
    if (!realRoot) {
      sendJson(res, 404, { ok: false, error: 'not found' })
      return
    }
    if (segmentsOf(realRoot).some(isDeniedSegment)) {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return
    }
    const allowed = realRoots(safeRoots(getRoots))
    if (!allowed.some((root) => root === realRoot || isInside(root, realRoot))) {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return
    }
    let rootStat
    try {
      rootStat = fs.statSync(realRoot)
    } catch {
      sendJson(res, 404, { ok: false, error: 'not found' })
      return
    }
    if (!rootStat.isDirectory()) {
      sendJson(res, 400, { ok: false, error: 'not a directory' })
      return
    }

    const items = []
    let visited = 0
    const byNewest = (a, b) => (b.mtime - a.mtime) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    const walk = (dir, depth) => {
      if (depth > MAX_DEPTH || visited >= MAX_SCAN_ENTRIES) return
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return // 读不了的子目录：跳过，不算错
      }
      for (const entry of entries) {
        if (visited >= MAX_SCAN_ENTRIES) return
        visited += 1
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (!isDeniedSegment(entry.name) && !isNoiseArtifactDir(entry.name)) walk(full, depth + 1)
          continue
        }
        if (!entry.isFile()) continue // 符号链接 / 管道 / 套接字：一律不收
        if (isDeniedName(entry.name)) continue
        if (isNoiseArtifactFile(entry.name)) continue
        const info = classifyArtifact(entry.name)
        if (!info) continue
        let stat
        try {
          stat = fs.statSync(full)
        } catch {
          continue
        }
        if (!stat.isFile()) continue
        if (stat.size > info.maxBytes) continue
        if (stat.mtimeMs < since) continue
        items.push({
          path: full,
          rel: path.relative(realRoot, full),
          name: entry.name,
          size: stat.size,
          mtime: Math.floor(stat.mtimeMs),
          kind: info.kind,
          mime: info.mime,
        })
        if (items.length >= limit * 4) {
          items.sort(byNewest)
          items.length = limit
        }
      }
    }
    walk(realRoot, 1)
    items.sort(byNewest)
    if (items.length > limit) items.length = limit
    sendJson(res, 200, { ok: true, items })
  }
}

/* ---------------------------------------------------------- POST …/open */

const OPEN_BODY_LIMIT = 8 * 1024

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let settled = false
    let size = 0
    const chunks = []
    const finish = (error, value) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(value)
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        finish(artifactError('BODY_TOO_LARGE', 413, 'body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) {
        finish(null, {})
        return
      }
      try {
        const parsed = JSON.parse(text)
        finish(null, parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
      } catch {
        finish(artifactError('BAD_BODY', 400, 'bad request'))
      }
    })
    req.on('error', () => finish(artifactError('BAD_BODY', 400, 'bad request')))
    req.on('aborted', () => finish(artifactError('BAD_BODY', 400, 'bad request')))
  })
}

/**
 * POST /dsh-ai-panel/open  { path }
 * 同样走 resolveArtifact 校验，然后用系统默认程序打开。绝不经过 cmd / start。
 */
export function makeOpenHandler({ getRoots } = {}) {
  return async function handleArtifactOpen(req, res) {
    const method = String(req.method ?? 'POST').toUpperCase()
    if (method !== 'POST') {
      methodNotAllowed(res, 'POST')
      return
    }
    // 跨站页面不该能让本机弹出外部程序：浏览器自己会带 sec-fetch-site，跨站就拒。
    const fetchSite = String(req.headers?.['sec-fetch-site'] ?? '').toLowerCase()
    if (fetchSite === 'cross-site') {
      sendJson(res, 403, { ok: false, error: 'forbidden' })
      return
    }

    let body
    try {
      body = await readJsonBody(req, OPEN_BODY_LIMIT)
    } catch (error) {
      if (httpStatusOf(error) === 413) {
        res.statusCode = 413
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.setHeader('connection', 'close')
        res.end(JSON.stringify({ ok: false, error: 'body too large' }), () => {
          try {
            req.destroy()
          } catch {
            // 已经断了
          }
        })
        return
      }
      sendJson(res, 400, { ok: false, error: 'bad request' })
      return
    }

    const requested = typeof body?.path === 'string' ? body.path : ''
    if (!requested.trim()) {
      sendJson(res, 400, { ok: false, error: 'path is required' })
      return
    }
    let resolved
    try {
      resolved = resolveArtifact(requested, safeRoots(getRoots))
    } catch (error) {
      sendJson(res, httpStatusOf(error), { ok: false, error: shortMessageFor(error) })
      return
    }
    const info = classifyArtifact(resolved.file)
    if (!info) {
      sendJson(res, 415, { ok: false, error: 'unsupported file type' })
      return
    }

    let child
    try {
      const options = { detached: true, stdio: 'ignore' }
      // A script's "default program" is often an interpreter (`.js` -> WSH, `.bat`
      // -> cmd, `.ps1` -> PowerShell): opening it would RUN what the agent wrote.
      // For code files the panel only opens the folder that holds the file — the
      // preview card already shows the text, and nothing can execute this way.
      const target = info.kind === 'code' ? path.dirname(resolved.file) : resolved.file
      if (process.platform === 'win32') {
        child = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), [target], options)
      } else if (process.platform === 'darwin') {
        child = spawn('open', [target], options)
      } else {
        child = spawn('xdg-open', [target], options)
      }
    } catch {
      sendJson(res, 500, { ok: false, error: 'could not launch' })
      return
    }

    let answered = false
    child.on('error', () => {
      if (answered) return
      answered = true
      sendJson(res, 500, { ok: false, error: 'could not launch' })
    })
    child.on('spawn', () => {
      if (answered) return
      answered = true
      child.unref()
      sendJson(res, 200, { ok: true })
    })
  }
}

/* ------------------------------------------------------------------ 接线 */

/**
 * 把三条路由注册到面板的 web server 上（与面板界面同源）。
 * @param {object} ctx 插件上下文（用 ctx.effect + ctx.webServer.register）
 * @param {{ getRoots: () => string[], label?: string }} options
 */
export function registerArtifactRoutes(ctx, { getRoots, label = 'ai-panel: artifacts' } = {}) {
  if (!ctx?.webServer?.register) throw new Error('artifacts: ctx.webServer.register is unavailable')
  const routes = [
    ['/dsh-ai-panel/file', makeFileHandler({ getRoots })],
    ['/dsh-ai-panel/artifacts', makeListHandler({ getRoots })],
    ['/dsh-ai-panel/open', makeOpenHandler({ getRoots })],
  ]
  for (const [routePath, handler] of routes) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: routePath, handler, auth: 'required' }), label)
  }
}
