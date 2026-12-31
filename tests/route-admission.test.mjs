import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// These are contract tests for the Host admission boundary. They run without a
// DSH install so they can also be used in a release checkout with no
// node_modules. The HTTP behaviour itself is checked against a live DSH host.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8')

const index = read('index.js')
const artifacts = read('artifacts.js')
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))

const registration = /ctx\.webServer\.register\(\{\s+kind: 'exact',\s+path: ([^\n]+),\r?\n([\s\S]*?)(?:handler:|\}\))/g

test('panel hard-depends on the authenticated Host transport', () => {
  assert.match(index, /export const inject = \['webServer', 'connection'\]/)
})

test('every panel route explicitly states its admission policy', () => {
  const rows = [...index.matchAll(registration)].map((m) => ({
    path: m[1].trim().replace(/^['"]|['"]$/g, ''),
    policy: (m[2].match(/auth:\s*'([^']+)'/) || [])[1] ?? null,
  }))
  assert.equal(rows.length, 27)
  assert.equal(new Set(rows.map((r) => r.path)).size, 27)

  const anonymous = rows.filter((r) => r.policy === 'anonymous').map((r) => r.path)
  assert.deepEqual(anonymous, ['/dsh-ai-panel/mcp'])
  assert.equal(rows.filter((r) => r.policy === 'required').length, 26)
  assert.ok(rows.some((r) => r.path === '/dsh-ai-panel/kimi-thinking' && r.policy === 'required'), 'Kimi 思维档位路由必须登录后可用')
  assert.ok(rows.every((r) => r.policy === 'required' || r.policy === 'anonymous'))
})

test('artifact routes cannot be registered without Host authentication', () => {
  for (const route of ['/dsh-ai-panel/file', '/dsh-ai-panel/artifacts', '/dsh-ai-panel/open']) {
    assert.ok(artifacts.includes(`['${route}'`))
  }
  assert.match(
    artifacts,
    /ctx\.webServer\.register\(\{ kind: 'exact', path: routePath, handler, auth: 'required' \}\)/,
  )
})

test('the only anonymous route is the loopback, capability-scoped Claude MCP callback', () => {
  const start = index.indexOf("path: '/dsh-ai-panel/mcp'")
  const handler = index.slice(start, start + 1200)
  assert.match(handler, /auth: 'anonymous'/)
  assert.match(handler, /if \(!loopback\) \{/)
  assert.match(handler, /remote === '127\.0\.0\.1' \|\| remote === '::1' \|\| remote === '::ffff:127\.0\.0\.1'/)
  assert.match(handler, /error: 'loopback only'/)
  // The browser-only routes must never inherit the anonymous policy.
  for (const browserRoute of ['/chat', '/pty', '/stop', '/hub', '/im', '/shared-threads', '/open', '/file']) {
    const pos = index.indexOf(`path: '/dsh-ai-panel/${browserRoute.replace(/^\//, '')}'`)
    if (pos >= 0) assert.doesNotMatch(index.slice(pos, pos + 250), /auth:\s*'anonymous'/)
  }
})

test('DSH prerelease compatibility is declared at the Host contract', () => {
  // node-semver only admits a prerelease when a comparator on the same major.
  // minor.patch tuple carries one; the running DSH is 0.4.0-rc.2.
  assert.equal(pkg.engines?.dsh, '>=0.4.0-rc.2')
  assert.equal(lock.packages?.['']?.engines?.dsh, '>=0.4.0-rc.2')
})

test('internal Feishu turns still call the chat handler directly, not through HTTP', () => {
  assert.match(index, /await handleChat\(request, response\)/)
  assert.match(index, /runTurn: runHeadlessChat/)
})
