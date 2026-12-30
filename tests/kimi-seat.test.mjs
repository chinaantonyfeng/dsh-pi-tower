import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { AGENTS, probe, resolveShim } from '../discover.js'
import {
  cliModels, createKimiParser, friendlyCliFailure, shouldQuarantineReply,
} from '../index.js'
import { UPDATE_TARGETS, probeInstalledVersions } from '../updates.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const indexSource = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
const clientSource = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
const updatesSource = fs.readFileSync(path.join(root, 'updates.js'), 'utf8')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

test('discover：第八席 Kimi Code 有完整配置项，能按 PATH/额外目录发现并解析 .cmd shim', () => {
  const kimi = AGENTS.find((agent) => agent.cli === 'kimi')
  assert.ok(kimi, 'AGENTS 里必须有 kimi')
  assert.equal(AGENTS.length, 8)
  assert.equal(kimi.label, 'Kimi Code')
  assert.equal(kimi.bin, 'kimi')
  assert.equal(kimi.pathKey, 'kimiPath')
  assert.equal(kimi.cwdKey, 'kimiCwd')
  assert.match(kimi.install, /@moonshot-ai\/kimi-code/)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimi-seat-test-'))
  try {
    const work = path.join(dir, 'work')
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
    fs.mkdirSync(work, { recursive: true })
    const entry = path.join(dir, 'dist', 'main.mjs')
    fs.writeFileSync(entry, '// probe entry\n', 'utf8')
    const cmd = path.join(dir, 'kimi.cmd')
    fs.writeFileSync(cmd, '@ECHO off\r\n"%dp0%\\dist\\main.mjs" %*\r\n', 'utf8')
    assert.ok(path.normalize(resolveShim(cmd)).toLowerCase() === path.normalize(entry).toLowerCase(), 'kimi.cmd 应解析到 dist/main.mjs')

    const found = probe({ extraSearchDirs: [dir], cwd: work, kimiCwd: work }, { raw: {} }).agents.find((agent) => agent.cli === 'kimi')
    assert.equal(found.exists, true)
    assert.equal(found.source, 'discovered')
    assert.equal(path.normalize(found.path).toLowerCase(), path.normalize(cmd).toLowerCase(), 'PATH 风格目录里的 kimi.cmd 应被发现')
    assert.equal(found.cwdSource, 'agent', 'kimiCwd 存在时优先于共享 cwd')
    assert.ok(found.cwd.toLowerCase() === work.toLowerCase())

    const configured = probe({ kimiPath: cmd, kimiCwd: work, cwd: work }, { raw: { kimiPath: cmd } }).agents.find((agent) => agent.cli === 'kimi')
    assert.equal(configured.source, 'config')
    assert.equal(configured.configuredOk, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('createKimiParser：真实 stream-json 形状（工具调用/工具结果/最终答复/session.resume_hint）', () => {
  const events = []
  const sessions = []
  const parser = createKimiParser((event) => events.push(event), (id) => sessions.push(id))
  const send = (object) => parser.line(JSON.stringify(object))

  assert.equal(send({ role: 'meta', type: 'system.version', version: '2.11.1' }), false)
  assert.equal(send({
    role: 'assistant',
    tool_calls: [{
      type: 'function',
      id: 'call_00_qea6',
      function: { name: 'Read', arguments: '{"path":"note.txt"}' },
    }],
  }), false)
  // 工具返回值不能当成答复正文铺进气泡，也不能让本轮提前结束。
  assert.equal(send({ role: 'tool', tool_call_id: 'call_00_qea6', content: '1\t7391' }), false)
  assert.equal(send({ role: 'assistant', content: '7391' }), false)
  assert.equal(parser.finished, false, '看到最终答复文字时还没收到结束提示，不应提前收尾')
  assert.equal(send({
    role: 'meta',
    type: 'session.resume_hint',
    session_id: 'session_f9fee88b-7e4e-4a35-92bc-46b8c5fae2ea',
    command: 'kimi -r session_f9fee88b-7e4e-4a35-92bc-46b8c5fae2ea',
  }), true)

  assert.equal(parser.finished, true)
  assert.equal(parser.succeeded, true)
  assert.deepEqual(sessions, ['session_f9fee88b-7e4e-4a35-92bc-46b8c5fae2ea'])
  const text = events.filter((event) => event.kind === 'text').map((event) => event.text)
  assert.deepEqual(text, ['7391'], '只应有最终答复正文，不能混入工具结果')
  const tools = events.filter((event) => event.kind === 'tool')
  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'Read')
  assert.equal(tools[0].detail, 'note.txt')
  assert.match(tools[0].args, /note\.txt/)
  // 未知行、非 JSON、未知 role 都要静默忽略，绝不抛错。
  assert.equal(parser.line('not json at all'), true)
  assert.equal(parser.line('{broken'), true)
  assert.equal(send({ role: 'mystery', content: '???' }), true)
})

test('createKimiParser：兼容数组 content / reasoning_content，且不把思考段当正文', () => {
  const events = []
  const parser = createKimiParser((event) => events.push(event))
  parser.line(JSON.stringify({
    role: 'assistant',
    reasoning_content: '先想一下再回答',
    content: [{ type: 'text', text: '第一段' }, { type: 'text', text: '第二段' }],
  }))
  const thinking = events.filter((event) => event.kind === 'thinking').map((event) => event.text)
  const text = events.filter((event) => event.kind === 'text').map((event) => event.text)
  assert.deepEqual(thinking, ['先想一下再回答'])
  assert.deepEqual(text, ['第一段', '第二段'])
})

test('shouldQuarantineReply：Kimi 没有收到 resume_hint 时，退出码 0 也按未完成隔离', () => {
  assert.equal(shouldQuarantineReply({ cli: 'kimi', code: 0, sawResult: false, completedNormally: false }), true)
  assert.equal(shouldQuarantineReply({ cli: 'kimi', code: 0, sawResult: true, completedNormally: false }), true)
  assert.equal(shouldQuarantineReply({ cli: 'kimi', code: 0, sawResult: true, completedNormally: true }), false)
  assert.equal(shouldQuarantineReply({ cli: 'kimi', code: 1, sawResult: false, completedNormally: false }), true)
})

test('cliModels(kimi)：只从 config.toml 读 default_model 与 [models."别名"]，不输出任何 provider 字段', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimi-models-test-'))
  try {
    const home = path.join(dir, 'kimi-home')
    fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(path.join(home, 'config.toml'), [
      '# comment',
      'default_model = "apihub/model-b"',
      '',
      '[providers.apihub]',
      'type = "openai"',
      'base_url = "http://127.0.0.1:3111/v1"',
      'api_key_env = "SOME_SECRET_ENV"',
      '',
      '[models."apihub/model-b"]',
      'provider = "apihub"',
      'model = "model-b"',
      'max_context_size = 500000',
      '',
      '[models.apihub/model-a]',
      'provider = "apihub"',
      'model = "model-a"',
      '',
    ].join('\n'), 'utf8')
    const listed = cliModels('kimi', { config: { kimiHome: home } })
    assert.equal(listed.cli, 'kimi')
    assert.equal(listed.current, 'apihub/model-b')
    assert.deepEqual(listed.options, ['apihub/model-b', 'apihub/model-a'])
    assert.equal(listed.source, path.join(home, 'config.toml'))
    assert.equal(listed.hub, undefined, 'Kimi 的模型下拉读自己的 config.toml 别名表（别名由枢纽同步维护），不经过 hubOptions')
    assert.doesNotMatch(JSON.stringify(listed), /SOME_SECRET_ENV|api_key_env|base_url/)

    const emptyHome = path.join(dir, 'missing')
    const empty = cliModels('kimi', { config: { kimiHome: emptyHome } })
    assert.equal(empty.current, null)
    assert.deepEqual(empty.options, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('updates：Kimi 进入八席升级检查，并能从已装包 manifest 读出 2.11.1', async () => {
  assert.equal(UPDATE_TARGETS.kimi.package, '@moonshot-ai/kimi-code')
  assert.equal(UPDATE_TARGETS.kimi.label, 'Kimi Code')
  assert.equal(Object.keys(UPDATE_TARGETS).length, 8)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimi-update-test-'))
  try {
    const pkgDir = path.join(dir, 'node_modules', '@moonshot-ai', 'kimi-code')
    fs.mkdirSync(path.join(pkgDir, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@moonshot-ai/kimi-code', version: '2.11.1' }), 'utf8')
    const entry = path.join(pkgDir, 'dist', 'main.mjs')
    fs.writeFileSync(entry, '// entry\n', 'utf8')
    const installed = await probeInstalledVersions([{ cli: 'kimi', file: entry }])
    assert.equal(installed.kimi.version, '2.11.1')
    assert.equal(installed.kimi.from, 'manifest')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  assert.match(updatesSource, /八席升级检查/)
})

test('index.js 契约：Kimi 的默认项、对话参数、权限/思考不传旗标、spawn/stdin/解析/收尾与路由白名单', () => {
  assert.match(indexSource, /kimiPath: '',/)
  assert.match(indexSource, /kimiCwd: '',/)
  assert.match(indexSource, /if \(cli === 'kimi'\) \{[\s\S]{0,500}?const resumeArgs = resume \? \['--session', resume\] : \[\]/)
  // 对话参数：-p --stdin --output-format stream-json，--model，续会话 -S。
  assert.ok(indexSource.includes("const kimiArgs = ['-p', '--stdin', '--output-format', 'stream-json', ...modelArgs, ...(sessionId ? ['-S', sessionId] : [])]"))
  assert.ok(indexSource.includes("const modelFlag = (cli === 'claude' || cli === 'openclaw' || cli === 'pi' || cli === 'mcode' || cli === 'kimi') ? '--model' : '-m'"))
  assert.ok(indexSource.includes("cli === 'kimi' ? config.kimiPath"))
  assert.match(indexSource, /&& cli !== 'kimi'\) \{\s+res\.statusCode = 400/)
  assert.ok(indexSource.includes("'cli must be claude, codex, hermes, pi, openclaw, opencode, mcode or kimi'"))
  // 权限：kimi 分支固定为空数组，绝不传 --yolo / --auto / --plan（-p 模式会拒绝）。
  const permissionBlock = indexSource.slice(indexSource.indexOf('const permissionArgs = cli ==='), indexSource.indexOf('// Thinking depth, per CLI'))
  const kimiPermission = permissionBlock.match(/cli === 'kimi'([\s\S]*?):\s*\(permission === 'full' \? \['--dangerously-bypass-approvals-and-sandbox'\]/)
  assert.ok(kimiPermission, 'permissionArgs 里应有 kimi 分支')
  const kimiPermissionBody = kimiPermission[1].replace(/\/\/[^\n]*/g, '')
  assert.match(kimiPermissionBody, /^\s*\?\s*\[\]\s*$/, 'Kimi 在 -p 模式下不传任何权限旗标')
  assert.doesNotMatch(kimiPermissionBody, /--yolo|--auto|--plan|permission/)
  assert.doesNotMatch(indexSource, /\['-p',[^\]]*'--auto'[^\]]*\]/, 'kimi 的 -p 参数不能带 --auto')
  assert.ok(indexSource.includes("if ((!thinking || thinking === 'default') && cli !== 'mcode' && cli !== 'kimi')"), 'kimi 不继承枢纽席位档位')
  assert.match(indexSource, /: cli === 'mcode' && MCODE_EFFORTS\.includes\(thinking\) \? \['--effort', thinking\]\s*: cli === 'kimi' \? \[\]\s*: \[\]/, 'kimi 的 thinkingArgs 为空')
  assert.match(indexSource, /Kimi 无头模式没有逐轮思考档位参数/)
  // Kimi 的思维档位不走命令行旗标：起进程前把 UI 选的档位写进它 config.toml 的 [thinking] effort。
  assert.match(indexSource, /if \(cli === 'kimi'\) \{\s*if \(thinking === 'default'\) thinking = ''\s*if \(thinking\) \{\s*try \{\s*setKimiThinking\(config, thinking\)/, 'handleChat 起进程前要把 Kimi 档位落盘')
  assert.ok(indexSource.includes('export const KIMI_THINKING_EFFORTS = [\'low\', \'medium\', \'high\', \'xhigh\', \'max\']'))
  assert.match(indexSource, /path: '\/dsh-ai-panel\/kimi-thinking',\s*auth: 'required',/, 'Kimi 思维档位路由必须登录后可用')
  assert.ok(indexSource.includes('const result = setKimiThinking(config, effort)'))
  assert.ok(indexSource.includes('...readKimiThinking(config), options: KIMI_THINKING_EFFORTS'))
  // 子进程：真实 node 跑入口、stdin 管道写入、使用 kimiParser 收尾。
  assert.ok(indexSource.includes("const kimiRunnable = Boolean(kimiEntry)"))
  assert.ok(indexSource.includes('const spawnExe = mcodeRunnable || kimiRunnable ? nodeForPty() : nodeRunnable ? process.execPath : (shimTarget || exe)'))
  assert.ok(indexSource.includes('kimiRunnable ? [kimiEntry, ...args]'))
  assert.ok(indexSource.includes('!mcodeRunnable && !kimiRunnable'))
  assert.ok(indexSource.includes('const kimiStdin = cli === \'kimi\''))
  assert.match(indexSource, /else if \(kimiStdin\) \{[\s\S]{0,600}?child\.stdin\.write\(text, 'utf8'\)[\s\S]{0,120}?child\.stdin\.end\(\)/)
  assert.ok(indexSource.includes("const kimiParser = cli === 'kimi' ? createKimiParser(send, sendSession) : null"))
  assert.match(indexSource, /if \(kimiParser\) \{[\s\S]{0,600}?completeTurn\(0\)/)
  assert.ok(indexSource.includes("if (cli === 'kimi' && code !== 0) completedNormally = false"))
  assert.ok(indexSource.includes("if (cli === 'kimi' && sessionId && /Session \"[^\"]+\" not found/i.test(failureText))"))
  // 凭证只经 routerTokenEnv 注入子进程环境（优先 Kimi 自己的席位令牌，未分配时回落公共 router 令牌），不写进配置或日志。
  assert.match(indexSource, /if \(cli === 'kimi'\) \{\s*const routerKey = hubSeatToken\('kimi'\) \|\| credentialValue\(routerTokenEnv\(config\)\)/)
  // 路由：图标、模型列表、写默认模型都认识 kimi；写法与 hub 六席分开。
  assert.equal((indexSource.match(/raw === 'kimi'/g) || []).length >= 2, true, 'icon / models 路由白名单都要包含 kimi')
  assert.ok(indexSource.includes("'claude', 'codex', 'hermes', 'pi', 'openclaw', 'opencode', 'mcode', 'kimi'].includes(body.cli)"))
  assert.ok(indexSource.includes('Kimi Code 的会话由它自己管理'))
  assert.match(indexSource, /eight CLI agents \(Claude Code \/ Codex \/ Hermes \/ Pi \/ OpenClaw \/ OpenCode \/ MiniMax Code \/ Kimi Code\)/)
  assert.ok(indexSource.includes('kimi 改 ~/.kimi-code/config.toml 的 default_model'))
})

test('friendlyCliFailure：Kimi 缺模型与会话不存在的报错翻成人话', () => {
  const missing = friendlyCliFailure('error: failed to run prompt: Model "no-such-model" is not configured in config.toml.\nSee log: C:\\x\\kimi-code.log')
  assert.match(missing, /Kimi Code 找不到模型「no-such-model」/)
  assert.match(missing, /~\/\.kimi-code\/config\.toml/)
  const stale = friendlyCliFailure('error: failed to run prompt: Session "session_0000" not found.\nSee log: C:\\x\\kimi-code.log')
  assert.match(stale, /Kimi Code 这条会话已经接不上了/)
  assert.equal(friendlyCliFailure('something else entirely'), '')
})

test('client.js 契约：Kimi 面板/图标/标签/示例/存储/模型与权限选项/文案全部接入，不回落到 Codex 或 Claude', () => {
  assert.equal(pkg.version, '1.90.1')
  assert.ok(pkg.description.includes('8 个 CLI agent'))
  assert.ok(pkg.description.includes('Kimi Code'))
  assert.match(pkg.scripts.test, /tests\/kimi-seat\.test\.mjs/)
  const icon = fs.readFileSync(path.join(root, 'icons', 'kimi.png'))
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'icons/kimi.png 必须是合法 PNG')
  assert.equal(icon.readUInt32BE(16), 128, 'Kimi 图标 128px 宽')
  assert.equal(icon.readUInt32BE(20), 128, 'Kimi 图标 128px 高')
  assert.equal(icon[25], 6, 'Kimi 图标为 RGBA')
  assert.ok(clientSource.includes("const ICON_REV = '3'"))
  assert.equal(clientSource.split('/dsh-ai-panel/icon?cli=').length - 1, 1, '所有席位图标地址都经 iconUrl() 生成（带版本号，防旧缓存）')
  assert.equal(clientSource.split('src: iconUrl(').length - 1, 5, '嵌套五处图标都用 iconUrl()')

  // DrawnMark：kimi 分支必须在 Codex 回落之前。
  const kimiMarkAt = clientSource.indexOf("if (cli === 'kimi') {\n        // Kimi Code: a neutral K letter mark")
  const fallbackAt = clientSource.indexOf("return cli === 'claude' ? h(ClaudeMark) : h(CodexMark);")
  assert.ok(kimiMarkAt > 0 && fallbackAt > kimiMarkAt, 'DrawnMark 必须先拦下 kimi，不能再回落到 Codex')
  assert.ok(clientSource.includes(": cli === 'kimi' ? 'Kimi Code'"))
  assert.ok(clientSource.includes("kimi: createConversationStore('kimi')"))
  assert.match(clientSource, /kimi: \{\s*good: '[^']*Kimi[^']*'/)
  assert.ok(clientSource.includes('const KimiPanel = () => h(Boundary, null, h(Panel, { cli: \'kimi\' }));'))
  assert.ok(clientSource.includes("const KimiIcon = (props) => h(SidebarIcon, { ...props, cli: 'kimi' });"))
  assert.ok(clientSource.includes("{ id: 'ai-kimi', label: 'Kimi Code', icon: KimiIcon, panel: KimiPanel, updateCli: 'kimi' }"))
  assert.ok(clientSource.includes(": cli === 'kimi' ? ['low', 'medium', 'high', 'xhigh', 'max']\n                  : ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];"), 'Kimi 思维滑杆要放开官方五档')
  assert.ok(clientSource.includes('const writeKimiThinking = async (value) => {'))
  assert.ok(clientSource.includes("fetch('/dsh-ai-panel/kimi-thinking'"))
  assert.ok(clientSource.includes('const changeThinking = (value) => {'))
  assert.ok(clientSource.includes('if (!ok) store.set({ thinking: previous })'), 'Kimi 档位保存失败要回滚界面选择')
  assert.ok(clientSource.includes('onChange: changeThinking'), 'ThinkPicker 要接上 changeThinking')
  assert.ok(clientSource.includes("? [{ value: '', label: '默认：自动执行（遵循 Kimi 自己的权限配置）' }]"))
  assert.ok(clientSource.includes('Kimi Code 的会话由它自己管理（面板不读它的数据目录），这里只显示本面板记录的会话。'))
  assert.ok(clientSource.includes('一个界面接入 8 个 CLI agent'))
  assert.ok(clientSource.includes('一个界面调用八家 AI 编程助手'))
  assert.ok(clientSource.includes('体检：8 个 agent 是否装好'))
  assert.equal(clientSource.includes('接入 7 个 CLI agent'), false)
  assert.equal(clientSource.includes('调用七家'), false)
  assert.equal(clientSource.includes('体检：7 个 agent'), false)
})

test('panel 本地配置：Kimi Code 是枢纽第七席（走自己的 config.toml 别名表），升级检查已含 kimi', () => {
  // hub-admin 的七席清单包含 kimi；model-hub 的 HUB_CLIS 仍不含它（它的模型下拉读 config.toml 别名表）。
  const hubAdmin = fs.readFileSync(path.join(root, 'hub-admin.js'), 'utf8')
  const modelHub = fs.readFileSync(path.join(root, 'model-hub.js'), 'utf8')
  assert.match(hubAdmin, /key: 'kimi', label: 'Kimi Code', protocol: 'OpenAI Chat', prefix: 'apihub\/'/, 'Kimi 加入七席枢纽分配矩阵')
  const hubLine = modelHub.match(/export const HUB_CLIS = \[[^\]]*\]/)?.[0] || ''
  assert.equal(hubLine.includes('kimi'), false, 'HUB_CLIS 不含 kimi（下拉仍读 config.toml 别名表）')
})
