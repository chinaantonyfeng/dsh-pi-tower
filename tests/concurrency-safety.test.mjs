import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { onClientDisconnect } from '../turn-lifecycle.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')

test('a disconnect listener attached after the body was read still notices a browser leaving early', async () => {
  const fired = { early: 0, normal: 0 }
  const server = http.createServer((req, res) => {
    // Consume the body first, exactly like readBody(req) does in handleChat.
    req.resume()
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      res.write(': open\n\n')
      onClientDisconnect(res, () => {
        if (req.url === '/early') fired.early += 1
        else fired.normal += 1
      })
      const timer = setTimeout(() => { try { res.end('data: {"kind":"done"}\n\n') } catch { /* gone */ } }, 120)
      timer.unref()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()

  // 1) A client that reads the whole response is NOT a disconnect.
  await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: '/normal', method: 'POST',
      headers: { 'content-type': 'application/json' },
    }, (res) => { res.resume(); res.on('end', resolve) })
    req.on('error', reject)
    req.end('{"cli":"x"}')
  })

  // 2) A client that walks away mid-turn IS a disconnect.
  await new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/early', method: 'POST' }, (res) => {
      res.once('data', () => {
        req.destroy()
        setTimeout(resolve, 80)
      })
    })
    req.on('error', () => { /* expected after destroy */ })
    req.end('{"cli":"x"}')
  })
  await new Promise((resolve) => setTimeout(resolve, 200))
  await new Promise((resolve) => server.close(resolve))

  assert.equal(fired.normal, 0, 'normal completion must not be treated as a disconnect')
  assert.equal(fired.early, 1, 'early disconnect must trigger exactly once')
})

test('chat turns arm a real orphan cap; scheduled runs stop their own child at the 5 minute cap', () => {
  const index = read('index.js')
  // Scope to the shared chat handler: the PTY stream route intentionally listens on req
  // (it never consumes a body, so req close there means the socket went away).
  const chatStart = index.indexOf('const handleChat = async')
  const chatEnd = index.indexOf("'ai-panel: chat route'", chatStart)
  assert.ok(chatStart > 0 && chatEnd > chatStart, 'chat handler region not found')
  const chat = index.slice(chatStart, chatEnd)
  assert.match(index, /import \{ onClientDisconnect \} from '\.\/turn-lifecycle\.js'/)
  assert.equal(chat.includes("req.on('close', () => {"), false,
    'req close fires when the body was read, long before the turn ends; the chat handler must not rely on it')
  assert.equal(chat.split('onClientDisconnect(res, () => {').length - 1, 1,
    'the shared chat handler arms the orphan watchdog through the response')
  assert.match(chat, /orphanTimer = setTimeout\(\(\) => \{[\s\S]{0,220}killTree\(child\)[\s\S]{0,220}\}, capMs\)/)
  assert.match(chat, /if \(orphanTimer\) \{ clearTimeout\(orphanTimer\); orphanTimer = null \}/,
    'the orphan cap must be cleared when the turn finalizes normally')
  // Scheduled runs: the 5-minute cap must both stop the child and refuse a late spawn.
  assert.match(index, /const BOT_ABORTED = new Set\(\)/)
  assert.match(index, /function stopBotRun\(cli, token\) \{[\s\S]{0,220}panelRunToken === token[\s\S]{0,100}killTree\(child\)/)
  assert.match(index, /const runToken = randomUUID\(\)/)
  assert.match(index, /timedOut = true[\s\S]{0,200}BOT_ABORTED\.add\(runToken\)[\s\S]{0,200}controller\.abort\(\)\s+stopBotRun\(job\.cli, runToken\)/)
  assert.match(index, /body: JSON\.stringify\(\{ cli: job\.cli, prompt: job\.prompt, permission: botPermission\(job\.cli\), runToken \}\)/)
  assert.match(index, /if \(botRunToken && BOT_ABORTED\.has\(botRunToken\)\) \{[\s\S]{0,180}这一轮没有启动/)
  assert.match(index, /child\.panelRunToken = botRunToken/)
  assert.match(index, /if \(botRunToken && BOT_ABORTED\.has\(botRunToken\)\) \{[\s\S]{0,140}killTree\(child\)/)
  assert.match(index, /定时任务超过 5 分钟，已停止这一轮/)
})

test('Feishu queueing is visible, bounded and reports a timeout instead of waiting silently', () => {
  const feishu = read('feishu-im.js')
  assert.match(feishu, /const WAIT_FOR_IDLE_MS = 10 \* 60 \* 1000/)
  assert.match(feishu, /async function waitForIdle\(cli\) \{[\s\S]{0,420}return !\(typeof options\.isBusy === 'function' && options\.isBusy\(cli\)\)/)
  assert.match(feishu, /if \(!\(await waitForIdle\(cli\)\)\) \{ waitTimedOut = true; break \}/)
  assert.match(feishu, /if \(waitTimedOut\) \{[\s\S]{0,260}已等了 \$\{Math\.round\(WAIT_FOR_IDLE_MS \/ 60000\)\} 分钟还没结束/)
  assert.match(feishu, /const seatWaiting = new Map\(\)/)
  assert.match(feishu, /这一席前面还有 \$\{aheadFeishu\} 条飞书消息在排队/)
  assert.match(feishu, /电脑端这一席正在运行/)
  assert.match(feishu, /seatWaiting\.set\(cli, Math\.max\(0, \(seatWaiting\.get\(cli\) \|\| 1\) - 1\)\)/)
})

test('the browser queue survives refresh and is shared across tabs; silent streams get a heartbeat warning', () => {
  const client = read('client.js')
  assert.match(client, /const QUEUE_KEY = `dsh-ai-panel-queue:\$\{cli\}`/)
  assert.match(client, /window\.addEventListener\('storage', \(event\) => \{[\s\S]{0,220}api\.adoptSharedQueue/)
  assert.match(client, /adoptSharedQueue: \(items\) => \{[\s\S]{0,420}state = \{ \.\.\.state, queue: clean \}/)
  assert.match(client, /const PANEL_TAB_ID = /)
  assert.match(client, /const QUEUE_CLAIM_KEY = `dsh-ai-panel-claim:\$\{cli\}`/)
  assert.match(client, /const drainQueue = async \(\) => \{/)
  assert.equal(client.includes('running = data.ok ? Boolean(data.running && data.running.running) : true;'), true,
    'drainQueue must reconcile with the server running state before sending')
  assert.match(client, /void drainQueue\(\)\.catch\(\(\) => \{\}\)/, 'send finally must hand off to drainQueue')
  assert.match(client, /\[modelsLoaded, busy, restoredRunning, queue\]\)/, 'idle + pending queue must auto-resume after refresh')
  assert.match(client, /stallTimer = setTimeout\(\(\) => \{ setModelNote\(STALL_NOTE\); \}, 45000\)/)
  assert.match(client, /45 秒没收到面板服务的心跳/)
  assert.match(client, /armStallTimer\(\);\s+for \(;;\)/)
})
