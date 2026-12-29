/**
 * 派塔台的「自发现」：新用户装完插件，各家 CLI 的路径不该是别人机器上的值。
 *
 * 面板原先把路径写死成开发机的安装位置，别人装完插件六格全红。现在：
 *   ① 配置里写的路径存在 ⇒ 原样使用（不改变任何已有行为）；
 *   ② 不存在 ⇒ 在 PATH / npm 全局目录 / 常见安装位置里找，找到就用；
 *   ③ 都没有 ⇒ 体检如实说「没装」并给安装命令。
 * 全程**只读探测**，不写任何一家的内部配置。
 *
 * @module ai-panel/discover
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 八个 agent：可执行文件名、配置键、安装命令。 */
export const AGENTS = [
  { cli: 'claude', label: 'Claude Code', bin: 'claude', pathKey: 'claudePath', cwdKey: 'claudeCwd', install: 'npm i -g @anthropic-ai/claude-code' },
  { cli: 'codex', label: 'Codex', bin: 'codex', pathKey: 'codexPath', cwdKey: 'codexCwd', install: 'npm i -g @openai/codex' },
  { cli: 'hermes', label: 'Hermes', bin: 'hermes', pathKey: 'hermesPath', cwdKey: 'hermesCwd', install: 'pipx install hermes-agent' },
  { cli: 'pi', label: 'Pi', bin: 'pi', pathKey: 'piPath', cwdKey: 'piCwd', install: 'npm i -g --ignore-scripts @earendil-works/pi-coding-agent' },
  { cli: 'openclaw', label: 'OpenClaw', bin: 'openclaw', pathKey: 'openclawEntry', cwdKey: 'openclawCwd', install: 'npm i -g openclaw@latest' },
  { cli: 'opencode', label: 'OpenCode', bin: 'opencode', pathKey: 'opencodePath', cwdKey: 'opencodeCwd', install: 'npm i -g --allow-scripts=opencode-ai opencode-ai@latest' },
  // MiniMax Code CLI：入口是包里的 cli.js（bin = { mcode: "./cli.js" }），所以装的
  // 是 npm 的 .cmd shim，面板按同一套 resolveShim() 解析出入口再用 node 起。
  // `node` 是它 package.json 的 engines.node：版本不对它起不来，体检里要说明。
  {
    cli: 'mcode',
    label: 'MiniMax Code',
    bin: 'mcode',
    pathKey: 'mcodePath',
    cwdKey: 'mcodeCwd',
    npm: '@minimax-ai/code',
    node: '>=22.19 <23 || >=24 <27',
    install: 'npm i -g @minimax-ai/code@latest --registry=https://registry.npmjs.org/ --ignore-scripts=false --include=optional --allow-scripts=@minimax-ai/code,better-sqlite3',
  },
  // Kimi Code CLI（npm @moonshot-ai/kimi-code）：入口是包里的 dist/main.mjs，
  // 装完是 npm 的 `kimi.cmd` shim，面板按同一套 resolveShim() 解析出入口再用 node 起。
  // 它要求 Node >= 24.15（旧版 Node 起不来）；无头模式固定 `-p --stdin --output-format stream-json`。
  {
    cli: 'kimi',
    label: 'Kimi Code',
    bin: 'kimi',
    pathKey: 'kimiPath',
    cwdKey: 'kimiCwd',
    npm: '@moonshot-ai/kimi-code',
    install: 'npm i -g @moonshot-ai/kimi-code@latest',
  },
]

/** Windows 上能直接 spawn 的扩展名顺序：.exe 优先，shim 靠 resolveShim 转换。 */
const EXTS = ['.exe', '.cmd', '.bat']

function exists(file) {
  try { return Boolean(file) && fs.existsSync(file) } catch { return false }
}

/** npm 全局前缀（不跑 npm 命令，只看约定位置）。 */
export function npmPrefixes() {
  const out = []
  const add = (dir) => { if (dir && !out.includes(dir)) out.push(dir) }
  add(process.env.APPDATA && path.join(process.env.APPDATA, 'npm'))
  add(process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'npm'))
  add(process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'nodejs'))
  add(process.env.NPM_CONFIG_PREFIX)
  return out.filter((dir) => exists(dir))
}

/**
 * 所有会搜的目录：PATH 优先，再是 npm 全局与常见安装位置。
 * @param extraDirs 面板配置里额外给的目录（装在自定义位置的用户用），可省略。
 */
export function searchDirs(extraDirs = []) {
  const dirs = []
  const add = (dir) => { if (dir && !dirs.includes(dir)) dirs.push(dir) }
  for (const raw of String(process.env.PATH ?? '').split(';')) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1')
    if (dir) add(dir)
  }
  for (const prefix of npmPrefixes()) add(prefix)
  const local = process.env.LOCALAPPDATA
  if (local) {
    add(path.join(local, 'hermes', 'bin'))
    add(path.join(local, 'Programs', 'hermes', 'bin'))
  }
  for (const dir of Array.isArray(extraDirs) ? extraDirs : []) add(String(dir))
  return dirs.filter((dir) => { try { return fs.statSync(dir).isDirectory() } catch { return false } })
}

/** 某个名字在所有搜索目录里的候选（保持 PATH 顺序，同目录 .exe 优先）。 */
export function findBinary(bin, dirs) {
  const hits = []
  for (const dir of dirs) {
    for (const ext of EXTS) {
      const file = path.join(dir, bin + ext)
      if (exists(file)) hits.push(file)
    }
  }
  return hits
}

/**
 * openclaw / opencode 这类「npm 包里带真入口」的位置。
 * @param extraPrefixes 额外给的 npm 前缀目录（`<前缀>/node_modules/...`），可省略。
 */
function packageEntries(cli, extraPrefixes = []) {
  const out = []
  const prefixes = [...npmPrefixes(), ...(Array.isArray(extraPrefixes) ? extraPrefixes.map(String) : [])]
  for (const prefix of prefixes) {
    if (cli === 'openclaw') out.push(path.join(prefix, 'node_modules', 'openclaw', 'openclaw.mjs'))
    if (cli === 'opencode') out.push(path.join(prefix, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'))
    if (cli === 'kimi') out.push(path.join(prefix, 'node_modules', '@moonshot-ai', 'kimi-code', 'dist', 'main.mjs'))
  }
  return out.filter(exists)
}

/**
 * `.cmd` / `.bat` 不能被现代 Node 直接 spawn（EINVAL），但 npm 生成的 shim 里
 * 写着它真正跑的东西：把这个目标解析出来，就能用 node 直接跑入口。
 * @returns 目标文件路径（.js/.mjs/.cjs/.exe），解析不出来返回 null。
 */
export function resolveShim(file) {
  if (!/\.(cmd|bat)$/i.test(String(file ?? ''))) return null
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch { return null }
  const dir = path.dirname(file)
  const hits = [...text.matchAll(/"([^"\r\n]*?\.(?:js|mjs|cjs|exe))"/gi)].map((match) => match[1])
  const target = hits[hits.length - 1]
  if (!target) return null
  const resolved = path.normalize(target.replace(/%~?dp0%?/gi, dir))
  return exists(resolved) ? resolved : null
}

/** 面板实际会用的工作目录，以及它是从哪来的。 */
export function effectiveCwd(config, cli) {
  const agent = AGENTS.find((item) => item.cli === cli)
  const perCli = agent ? config[agent.cwdKey] : ''
  if (perCli && exists(perCli)) return { cwd: perCli, source: 'agent' }
  if (config.cwd && exists(config.cwd)) return { cwd: config.cwd, source: 'shared' }
  for (const [dir, source] of [[process.cwd(), 'process'], [os.homedir(), 'home']]) {
    if (exists(dir)) return { cwd: dir, source }
  }
  return { cwd: process.cwd(), source: 'process' }
}

/**
 * 探测各家：配置值是否可用、能不能自动找到、实际会跑哪个文件。
 * @param config 面板当前配置（未改写）
 * @param options.raw 用户自己写在配置里的值（没写就是空），用来区分「用户配的」与「默认值」
 * @returns {{ dirs: string[], agents: Array<object> }}
 */
export function probe(config, options = {}) {
  const raw = options.raw ?? {}
  const extra = Array.isArray(config?.extraSearchDirs) ? config.extraSearchDirs : []
  const dirs = searchDirs(extra)
  const agents = AGENTS.map((agent) => {
    const configured = String(raw[agent.pathKey] ?? '')
    const fallback = String(config[agent.pathKey] ?? '')
    const candidates = [
      ...(agent.cli === 'openclaw' || agent.cli === 'opencode' || agent.cli === 'kimi' ? packageEntries(agent.cli, extra) : []),
      ...(agent.cli === 'openclaw' ? [] : findBinary(agent.bin, dirs)),
    ]
    // 用户自己写的 > 内置默认（这台机器上就是原来那套，行为不变）> 自动发现。
    let file = ''
    let source = 'none'
    if (exists(configured)) { file = configured; source = 'config' }
    else if (exists(fallback)) { file = fallback; source = 'default' }
    else {
      const found = candidates.find((candidate) => exists(candidate)) ?? ''
      if (found) { file = found; source = 'discovered' }
      else file = configured || fallback
    }
    const shim = file ? resolveShim(file) : null
    const { cwd, source: cwdSource } = effectiveCwd(config, agent.cli)
    return {
      ...agent,
      configured,
      configuredOk: exists(configured),
      candidates,
      path: file,
      source,
      shim,
      exists: Boolean(file) && exists(file),
      cwd,
      cwdSource,
      cwdOk: exists(cwd),
    }
  })
  return { dirs, agents }
}
