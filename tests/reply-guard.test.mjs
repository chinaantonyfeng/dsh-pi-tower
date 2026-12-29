import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  createReplyGuard, repetitionProfile, reviewReplyText, REPLY_GUARD_CODES, REPLY_GUARD_LIMITS,
} from '../reply-guard.js'
import { createMcodeParser, openclawTurnFailure, piMessageFailure, shouldQuarantineReply } from '../index.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')
const index = read('index.js')
const client = read('client.js')
const pkg = JSON.parse(read('package.json'))
const CLIS = ['claude', 'codex', 'hermes', 'pi', 'openclaw', 'opencode', 'mcode']
const NORMAL_PROSE = read('docs/DETAIL.md').slice(0, 50000)
const BROKEN_REPLY = `分析：先把下一步也规划进去。\n\n${'好。\n\n'.repeat(15000)}`

function variedAscii(length) {
  let seed = 0xC0FFEE
  let out = ''
  for (let i = 0; i < length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    out += String.fromCharCode(97 + (seed % 26))
  }
  return out
}

test('the repository docs are a diverse control sample, not degenerate output', () => {
  assert.ok(NORMAL_PROSE.length > 20000)
  const profile = repetitionProfile(NORMAL_PROSE)
  assert.equal(profile.checked, true)
  assert.equal(profile.repetitive, false)
  assert.ok(profile.distinctRatio > 0.5, `unexpectedly low diversity: ${profile.distinctRatio}`)
})

test('the observed Codex failure shape is classified as repetition and never re-exposed raw', () => {
  const profile = repetitionProfile(BROKEN_REPLY)
  assert.equal(profile.repetitive, true)
  assert.ok(profile.distinctRatio < 0.01)
  const issue = reviewReplyText(BROKEN_REPLY)
  assert.equal(issue.code, REPLY_GUARD_CODES.repetition)
  assert.equal(issue.chars, BROKEN_REPLY.length)
  assert.equal('preview' in issue, false)
  assert.equal(JSON.stringify(issue).includes('好。'), false)
})

test('every CLI uses the same guard policy for a normal long answer and a degenerate one', () => {
  for (const cli of CLIS) {
    const normal = createReplyGuard(cli)
    for (let at = 0; at < NORMAL_PROSE.length; at += 700) {
      assert.notEqual(normal.push(NORMAL_PROSE.slice(at, at + 700)).action, 'trip', `${cli} false positive`)
    }
    const normalEnd = normal.finish({ failed: false })
    assert.equal(normalEnd.issue, null, `${cli} normal reply changed`)
    assert.equal(normal.chars, NORMAL_PROSE.length)

    const broken = createReplyGuard(cli)
    const verdict = broken.push(BROKEN_REPLY)
    assert.equal(verdict.action, 'trip', cli)
    assert.equal(verdict.issue.code, REPLY_GUARD_CODES.repetition)
    assert.equal(verdict.issue.chars, BROKEN_REPLY.length)
    assert.equal(verdict.newIssue, true)
    assert.equal(broken.push('迟到的一段正常文字').action, 'drop')
    assert.equal(broken.finish({ failed: true }).newIssue, false)
  }
})

test('incremental degeneration is caught while streaming and later chunks are dropped', () => {
  const guard = createReplyGuard('hermes')
  let trippedAt = 0
  for (let at = 0; at < BROKEN_REPLY.length; at += 300) {
    const verdict = guard.push(BROKEN_REPLY.slice(at, at + 300))
    if (verdict.action === 'trip') {
      trippedAt = at + 300
      assert.equal(verdict.issue.code, REPLY_GUARD_CODES.repetition)
      break
    }
    assert.equal(verdict.action, 'send')
  }
  assert.ok(trippedAt > 0 && trippedAt < BROKEN_REPLY.length, 'guard should stop before the end')
  assert.ok(guard.chars < BROKEN_REPLY.length, 'later text must not be accumulated')
})

test('a merely oversized but diverse reply is bounded with a short preview', () => {
  const huge = variedAscii(REPLY_GUARD_LIMITS.maxReplyChars + 50)
  assert.equal(repetitionProfile(huge).repetitive, false)
  const guard = createReplyGuard('claude')
  const verdict = guard.push(huge)
  assert.equal(verdict.action, 'trip')
  assert.equal(verdict.issue.code, REPLY_GUARD_CODES.tooLong)
  assert.equal(verdict.issue.chars, huge.length)
  assert.ok(verdict.issue.preview.length < 2600)
  assert.equal(guard.finish().newIssue, false)
})

test('a normal partial stream is quarantined when the turn later fails', () => {
  const guard = createReplyGuard('pi')
  assert.equal(guard.push('我先把结果写出来：文件已经改好，但是……').action, 'send')
  guard.markFailure('Incomplete response returned, reason: max_output_tokens')
  const end = guard.finish()
  assert.equal(end.newIssue, true)
  assert.equal(end.issue.code, REPLY_GUARD_CODES.incomplete)
  assert.ok(end.issue.chars > 0)
  assert.equal('preview' in end.issue, false)
})

test('an error with no assistant text produces no misleading output card', () => {
  const guard = createReplyGuard('opencode')
  guard.markFailure('rate limited')
  assert.equal(guard.finish({ failed: true }).issue, null)
  assert.equal(guard.finish().newIssue, false)
})

test('pure review covers repetition, failure and oversized complete messages', () => {
  assert.equal(reviewReplyText('正常的短回答'), null)
  assert.equal(reviewReplyText('', { failed: true }), null)
  assert.equal(reviewReplyText(BROKEN_REPLY, { failed: true }).code, REPLY_GUARD_CODES.repetition)
  assert.equal(reviewReplyText('做到一半，后面没了', { failed: true }).code, REPLY_GUARD_CODES.incomplete)
  const long = variedAscii(REPLY_GUARD_LIMITS.maxReplyChars + 5)
  const issue = reviewReplyText(long)
  assert.equal(issue.code, REPLY_GUARD_CODES.tooLong)
  assert.ok(issue.preview && issue.preview.length < 2200)
})

test('Codex native transcript replay cannot turn a failed AgentMessage back into a normal answer', async () => {
  const { parseCodexTranscript } = await import('../index.js')
  const rows = (assistantText, completion) => [
    { type: 'event_msg', payload: { type: 'task_started' } },
    { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'Text', text: '再写10章' }] } } },
    { type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: assistantText }] } } },
    { type: 'event_msg', payload: { type: 'task_complete', ...completion } },
  ].map((row) => JSON.stringify(row)).join('\n')
  const broken = parseCodexTranscript(rows(BROKEN_REPLY, {
    last_agent_message: null, error: { message: 'Incomplete response returned, reason: max_output_tokens' },
  }))
  assert.equal(broken.length, 2)
  assert.equal(broken[1].role, 'assistant')
  assert.equal(broken[1].text, '')
  assert.equal(broken[1].replyIssue.code, REPLY_GUARD_CODES.repetition)
  assert.equal(JSON.stringify(broken).includes('好。'), false)

  const partial = parseCodexTranscript(rows('写了一半，还没有给出结论。', {
    last_agent_message: null, error: { message: 'Incomplete response returned, reason: max_output_tokens' },
  }))
  assert.equal(partial[1].text, '')
  assert.equal(partial[1].replyIssue.code, REPLY_GUARD_CODES.incomplete)

  const good = parseCodexTranscript(rows('已完成。文件已写入。', { last_agent_message: '已完成。文件已写入。', error: null }))
  assert.equal(good[1].text, '已完成。文件已写入。')
  assert.equal(good[1].replyIssue, undefined)
})

test('Claude transcript replay also hides failed or degenerate assistant text', async () => {
  const { parseClaudeTranscript } = await import('../index.js')
  const rows = [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '正常答复。' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: BROKEN_REPLY }] } },
    { type: 'assistant', isApiErrorMessage: true, message: { role: 'assistant', content: [{ type: 'text', text: 'API Error: overloaded' }] } },
  ].map((row) => JSON.stringify(row)).join('\n')
  const messages = parseClaudeTranscript(rows)
  assert.equal(messages.length, 3)
  assert.equal(messages[0].text, '正常答复。')
  assert.equal(messages[1].text, '')
  assert.equal(messages[1].replyIssue.code, REPLY_GUARD_CODES.repetition)
  assert.equal(messages[2].text, '')
  assert.equal(messages[2].replyIssue.code, REPLY_GUARD_CODES.incomplete)
  assert.equal(JSON.stringify(messages).includes('好。'), false)
})

test('source contract: every CLI text event goes through one reply guard and the client knows both signals', () => {
  assert.match(index, /import \{ createReplyGuard, reviewReplyText \} from '\.\/reply-guard\.js'/)
  assert.match(index, /replyGuard = createReplyGuard\(cli\)/)
  assert.match(index, /const verdict = replyGuard\.push\(payload\.text\)/)
  assert.match(index, /writeEvent\(\{ kind: 'output-guard', issue \}\)/)
  assert.match(index, /failed: shouldQuarantineReply\(\{ cli, code, sawResult, completedNormally, payloadFailure \}\)/)
  assert.match(index, /event\.kind === 'output-guard'/)
  // All assistant text producers still use the shared send() sink: mcode + kimi parsers
  // (2) + opencode/pi/claude/codex/hermes/openclaw (6).
  assert.equal((index.match(/send\(\{ kind: 'text'/g) || []).length, 8)
  assert.match(client, /event\.kind === 'output-guard'/)
  assert.match(client, /h\(ReplyGuardBlock, \{ issue: message\.replyIssue \}\)/)
  assert.match(client, /normalizeReplyMessage\(/)
  assert.match(client, /max_output_tokens\|incomplete response returned/)
  assert.match(client, /模型回复出现大量重复，已隐藏异常正文/)
  assert.ok(pkg.files.includes('reply-guard.js'))
  assert.match(pkg.scripts.test, /tests\/reply-guard\.test\.mjs/)
})

test('Pi abnormal stop reasons and settled.aborted are recognized as failures', () => {
  assert.equal(piMessageFailure({ stopReason: 'error', errorMessage: 'provider overloaded' }), 'provider overloaded')
  assert.match(piMessageFailure({ stopReason: 'length' }), /上限/)
  assert.match(piMessageFailure({ stopReason: 'aborted' }), /stopReason: aborted/)
  assert.match(piMessageFailure({ stopReason: 'error' }), /stopReason: error/)
  for (const stopReason of ['stop', 'toolUse', undefined]) {
    assert.equal(piMessageFailure({ stopReason }), '')
  }
  assert.match(index, /if \(event\.aborted === true\)/)
  assert.match(index, /const piFailure = piMessageFailure\(event\.message\)/)
})

test('OpenClaw failure envelopes cannot masquerade as a normal reply', () => {
  assert.match(openclawTurnFailure({ ok: false, error: { type: 'cli_error', message: 'gateway lost' } }), /gateway lost/)
  assert.match(openclawTurnFailure({ error: 'upstream refused' }), /upstream refused/)
  assert.match(openclawTurnFailure({ status: 'timeout' }), /timeout/)
  assert.match(openclawTurnFailure({ result: { payloads: [{ text: '半截' }], meta: { aborted: true } } }), /中止/)
  assert.match(openclawTurnFailure({ payloads: [{ text: '半截' }], meta: { error: { kind: 'incomplete_turn' } } }), /incomplete_turn/)
  assert.match(openclawTurnFailure({ result: { meta: { agentMeta: { stopReason: 'length' } } } }), /length/)
  assert.match(openclawTurnFailure({ result: { status: 'error' } }), /error/)
  assert.equal(openclawTurnFailure({ result: { payloads: [{ text: '正常答复' }], meta: { durationMs: 12 } } }), '')
  assert.equal(openclawTurnFailure({ ok: true, payloads: [{ text: '正常答复' }], meta: { stopReason: 'stop', aborted: false } }), '')
})

test('explicit-end seats cannot pass exit code zero off as a normal completion', () => {
  for (const cli of ['claude', 'codex', 'pi', 'mcode', 'kimi']) {
    assert.equal(shouldQuarantineReply({ cli, code: 0, completedNormally: false }), true, cli)
    assert.equal(shouldQuarantineReply({ cli, code: 0, completedNormally: true, sawResult: cli !== 'pi' }), false, cli)
    assert.equal(shouldQuarantineReply({ cli, code: 0, completedNormally: true, payloadFailure: 'meta.error' }), true, cli)
    const guard = createReplyGuard(cli)
    guard.push('前半段已经完成，但最终答复还需要继续核对最后一组结果。')
    assert.equal(guard.finish({ failed: true }).issue.code, REPLY_GUARD_CODES.incomplete, cli)
    assert.equal(guard.finish().newIssue, false, cli)
  }
  for (const cli of ['hermes', 'openclaw', 'opencode']) {
    assert.equal(shouldQuarantineReply({ cli, code: 0 }), false, cli)
    assert.equal(shouldQuarantineReply({ cli, code: 3, sawResult: false }), true, cli)
  }
  assert.equal(shouldQuarantineReply({ cli: 'mcode', code: 1, completedNormally: true, sawResult: true }), false)
  assert.equal(shouldQuarantineReply({ cli: 'hermes', code: 0, payloadFailure: 'incomplete_turn' }), true)
})

test('mcode exposes a real success verdict and keeps an unterminated delta stream separate', () => {
  const emitted = []
  const parser = createMcodeParser((event) => emitted.push(event))
  parser.line(JSON.stringify({ type: 'exec.completed', result: { status: 'succeeded', output: '完整的最终答复。' } }))
  assert.equal(parser.succeeded, true)
  assert.equal(parser.finished, true)
  assert.ok(emitted.some((event) => event.kind === 'result' && event.ok === true))
  assert.ok(emitted.some((event) => event.kind === 'text' && event.text === '完整的最终答复。'))

  const failedEvents = []
  const failed = createMcodeParser((event) => failedEvents.push(event))
  failed.line(JSON.stringify({ type: 'exec.completed', result: { status: 'failed', error: 'budget exhausted' } }))
  assert.equal(failed.succeeded, false)
  assert.ok(failedEvents.some((event) => event.kind === 'error' && /budget exhausted/.test(event.text)))
  assert.ok(failedEvents.some((event) => event.kind === 'result' && event.ok === false))

  const deltaEvents = []
  const partial = createMcodeParser((event) => deltaEvents.push(event))
  partial.line(JSON.stringify({ type: 'item.started', item: { id: 'm1', type: 'agent_message', contentDelta: '只写了一半…' } }))
  assert.equal(partial.finished, false)
  partial.flush()
  assert.ok(deltaEvents.some((event) => event.kind === 'text' && event.text === '只写了一半…'))
  assert.equal(partial.succeeded, false)
  // No exec.completed => the caller marks the fallback deltas as an incomplete turn.
  assert.equal(shouldQuarantineReply({ cli: 'mcode', code: 0, sawResult: false, completedNormally: partial.succeeded }), true)
})

test('source contract: lifecycle edge fixes stay wired to the shared guard', () => {
  assert.match(index, /if \(mcodeParser\.succeeded\) completedNormally = true/)
  assert.match(index, /if \(!failed\) completedNormally = true/)
  assert.match(index, /if \(cli === 'codex'\) \{[\s\S]*?sawResult = true\s+completedNormally = true/)
  assert.match(index, /child\.on\('error'[\s\S]{0,700}?finalizeTurn\(1, false\)/)
  assert.match(index, /payloadFailure = openclawTurnFailure\(payload\)/)
  assert.match(index, /Array\.isArray\(payload\.followUpPayloads\)/)
  assert.match(client, /let sawDone = false;/)
  assert.match(client, /if \(!sawDone\) patchLast/)
  assert.match(client, /连接提前中断，这一轮没有收到完成确认/)
  assert.match(client, /patchLast\(\(message\) => normalizeReplyMessage\(\{ \.\.\.message, done: true \}\)\)/)
  assert.match(client, /lines\.push\(`> ⚠ \$\{issue\.title \|\| '模型输出异常'\}`/)
})

test('the actual client-side guard functions normalize legacy, live-failed and oversized messages', () => {
  // client.js is a browser IIFE, but this contiguous block is pure JS. Execute
  // the real source (not a copy) so its thresholds and messages stay in sync.
  const start = client.indexOf('const REPLY_GUARD_LIMITS')
  const end = client.indexOf('function createConversationStore', start)
  assert.ok(start > 0 && end > start)
  const ui = new Function(`${client.slice(start, end)}; return { normalizeReplyMessage, mergeTranscriptMessages, reviewReplyTextForUi };`)()
  const normal = { role: 'assistant', text: '正常答复，文件已经写好。', done: true }
  assert.equal(ui.normalizeReplyMessage(normal), normal)
  const broken = ui.normalizeReplyMessage({ role: 'assistant', text: BROKEN_REPLY, done: true })
  assert.equal(broken.text, '')
  assert.equal(broken.replyIssue.code, REPLY_GUARD_CODES.repetition)
  assert.equal(broken.replyIssue.chars, BROKEN_REPLY.length)
  assert.equal(JSON.stringify(broken).includes('好。'), false)
  const failed = ui.normalizeReplyMessage({ role: 'assistant', text: '一段看似正常的未完成答复', error: 'exit 1', done: true })
  assert.equal(failed.text, '')
  assert.equal(failed.replyIssue.code, REPLY_GUARD_CODES.incomplete)
  const live = ui.normalizeReplyMessage({ role: 'assistant', text: '正在输出', error: '', done: false })
  assert.equal(live.text, '正在输出')
  const oversized = ui.normalizeReplyMessage({ role: 'assistant', text: variedAscii(200050), done: true })
  assert.equal(oversized.text, '')
  assert.equal(oversized.replyIssue.code, REPLY_GUARD_CODES.tooLong)
  assert.ok(oversized.replyIssue.preview.length < 2600)
  // A guarded canonical message dedupes by code + size against the local one.
  const thread = { messages: [broken] }
  const same = ui.mergeTranscriptMessages(thread, [{
    role: 'assistant', text: '', done: true, replyIssue: { code: REPLY_GUARD_CODES.repetition, chars: BROKEN_REPLY.length },
  }])
  assert.equal(same, thread)
  assert.equal(same.messages.length, 1)
})
