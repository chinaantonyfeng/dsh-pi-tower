import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createUpdateChecker, UPDATE_CHECK_TTL_MS } from '../updates.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')

const INSTALLED = {
  claude: { version: '1.0.0' }, codex: { version: '1.0.0' }, hermes: { version: '1.0.0' },
  pi: { version: '1.0.0' }, openclaw: { version: '1.0.0' }, opencode: { version: '1.0.0' }, mcode: { version: '1.0.0' },
  kimi: { version: '1.0.0' },
}

test('version checks are cached for two hours and a manual force still refreshes immediately', async () => {
  assert.equal(UPDATE_CHECK_TTL_MS, 2 * 60 * 60 * 1000)
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    const target = String(url)
    calls.push(target)
    if (target.includes('registry.npmmirror.com')) return { ok: true, status: 200, json: async () => ({ version: '1.0.0' }) }
    if (target.endsWith('/releases/latest')) {
      return { ok: true, status: 200, json: async () => ({ tag_name: 'v1.0.0', published_at: '2026-01-01T00:00:00Z', html_url: 'https://example.invalid/r' }) }
    }
    if (target.endsWith('/commits/main')) {
      return { ok: true, status: 200, json: async () => ({ sha: 'abcdef1234567890', commit: { committer: { date: '2026-01-01T00:00:00Z' } } }) }
    }
    throw new Error(`unexpected request: ${target}`)
  }
  try {
    let now = 1_000_000
    const checker = createUpdateChecker({ getInstalled: async () => INSTALLED, now: () => now })

    const first = await checker.get()
    assert.equal(first.ok, true)
    assert.equal(calls.length, 9, 'one round is seven npm packages plus two GitHub endpoints')
    assert.equal(first.updatable.length, 0)

    // Within two hours: served from memory, no upstream traffic at all.
    now += 60 * 60 * 1000
    const second = await checker.get()
    assert.equal(calls.length, 9)
    assert.equal(second, first)

    // Just after two hours: exactly one fresh round.
    now += 60 * 60 * 1000 + 1
    const third = await checker.get()
    assert.equal(calls.length, 18)
    assert.notEqual(third.checkedAt, first.checkedAt)

    // An explicit refresh (?refresh=1) still ignores the cache.
    now += 1000
    await checker.get({ force: true })
    assert.equal(calls.length, 27)
  } finally {
    globalThis.fetch = original
  }
})

test('the panel checks once on startup, then every two hours only while visible', () => {
  const client = read('client.js')
  assert.ok(client.includes('const UPDATE_POLL_MS = 2 * 60 * 60 * 1000'))
  assert.ok(client.includes('timer = setInterval(() => { void tick() }, UPDATE_POLL_MS)'))
  assert.equal(client.includes('setInterval(tick, 5 * 60 * 1000)'), false, 'the old 5-minute poll must be gone')
  assert.ok(client.includes("if (typeof document !== 'undefined' && document.hidden) return"))
  assert.ok(client.includes('if (lastCheckedAt && Date.now() - lastCheckedAt < UPDATE_POLL_MS) return'))
  assert.ok(client.includes('onVisible = () => { if (!document.hidden) void tick() }'))
  assert.ok(client.includes("document.addEventListener('visibilitychange', onVisible)"))
  assert.ok(client.includes("document.removeEventListener('visibilitychange', onVisible)"))

  const index = read('index.js')
  assert.equal(index.split('void updateChecker.get().catch(() => {})').length - 1, 1, 'plugin startup triggers exactly one read-only check')
  assert.ok(index.includes('void updateChecker.get().catch(() => {})'))

  const detail = read('docs/DETAIL.md')
  assert.ok(detail.includes('成功 TTL **2 小时**'))
  assert.ok(detail.includes('每 **2 小时**一轮'))
})
