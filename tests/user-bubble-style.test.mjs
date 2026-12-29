import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

const userRules = [...client.matchAll(/\.ap-bubble\.is-user\{([^}]*)\}/g)].map((match) => match[1])

test('the right-side gutter is enforced on the user column, not the shrink-to-fit bubble', () => {
  // A percentage max-width on the flex-shrunk bubble shrinks its intrinsic
  // width too: 92% there wrapped a 43-character sentence at 517px. Put the
  // single 92% cap on the column (whose parent has a definite width), and
  // let the bubble expand to its natural 534px until that cap is reached.
  assert.ok(userRules.length > 0, 'user-bubble CSS rule is missing')
  const widths = userRules.flatMap((body) => [...body.matchAll(/max-width\s*:\s*([\d.]+)%/g)].map((m) => Number(m[1])))
  assert.deepEqual(widths, [100], 'the bubble itself must fill the capped column')
  const cols = [...client.matchAll(/\.ap-turn\.is-user \.ap-col\{([^}]*)\}/g)].map((match) => match[1])
  assert.deepEqual(cols, ['align-items:flex-end;max-width:92%'])
  const cap = Number(cols[0].match(/max-width:([\d.]+)%/)[1])
  assert.ok(cap >= 90 && cap <= 95, 'short user messages need most of the column but not the full row')
})

test('user bubbles remain content-sized and preserve normal wrapping and colors', () => {
  const css = userRules.join(';')
  assert.match(css, /white-space\s*:\s*pre-wrap/)
  assert.match(css, /background\s*:\s*var\(--ap-tint-soft\)/)
  assert.match(css, /border\s*:\s*1px solid var\(--ap-tint-line\)/)
  assert.doesNotMatch(css, /(?:^|;)width\s*:/, 'the bubble must stay shrink-to-fit, not become fixed-width')
  assert.match(client, /\.ap-bubble\{[^}]*word-break:break-word;overflow-wrap:anywhere/)
  assert.match(client, /\.ap-turn\.is-user\{justify-content:flex-end\}/)
  assert.match(client, /\.ap-turn\.is-user \.ap-col\{align-items:flex-end;max-width:92%\}/)
})

test('the fix does not alter assistant canvas styling or duplicate user bubbles', () => {
  assert.match(client, /\.ap-bubble\.is-assistant\{background:transparent;border:none;border-radius:0;padding:2px 0;max-width:100%;font-size:13\.5px;line-height:1\.72\}/)
  assert.equal((client.match(/className: `ap-bubble \$\{message\.role === 'user' \? 'is-user' : 'is-assistant'\}`/g) || []).length, 1)
})

test('package metadata declares the new UI iteration and includes this regression', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.version, '1.90.0')
  assert.match(pkg.scripts.test, /tests\/user-bubble-style\.test\.mjs/)
  assert.match(client, /className: 'ap-ver'[^\n]*'v92'/)
})
