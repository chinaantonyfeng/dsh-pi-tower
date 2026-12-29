import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  KIMI_THINKING_EFFORTS, readKimiThinking, setKimiThinking,
} from '../index.js'

const BASE = [
  '# Kimi 用户配置：注释要原样保留',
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
  '[loop_control]',
  'max_steps_per_turn = 20',
  '',
].join('\n')

/** 每个测试一个临时 KIMI_CODE_HOME + 临时状态文件，绝不碰真实配置。 */
function setup(initialText = BASE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kimi-thinking-test-'))
  const home = path.join(dir, 'kimi-home')
  fs.mkdirSync(home, { recursive: true })
  const file = path.join(home, 'config.toml')
  if (initialText !== null) fs.writeFileSync(file, initialText, 'utf8')
  return {
    dir, home, file,
    stateFile: path.join(dir, 'state', 'thinking.json'),
    config: { kimiHome: home },
    backups: () => fs.readdirSync(home).filter((name) => name.startsWith('config.toml.bak-ai-panel-')),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  }
}

test('setKimiThinking：没有 [thinking] 时新建并写入，改了档位不污染原值，跟随 CLI 还原到一字不差', () => {
  const t = setup()
  try {
    assert.deepEqual(KIMI_THINKING_EFFORTS, ['low', 'medium', 'high', 'xhigh', 'max'])
    const initial = readKimiThinking(t.config)
    assert.deepEqual(initial, { file: t.file, exists: true, hasTable: false, effort: '' })

    const first = setKimiThinking(t.config, 'high', { stateFile: t.stateFile })
    assert.equal(first.ok, true)
    assert.equal(first.changed, true)
    assert.equal(first.effort, 'high')
    assert.equal(first.hasTable, true)
    assert.equal(first.applied, 'high')
    assert.equal(first.following, false)
    let text = fs.readFileSync(t.file, 'utf8')
    assert.ok(text.startsWith(BASE.trimEnd()), '原有各段与注释必须逐字保留')
    assert.match(text, /\n\[thinking\]\neffort = "high"\n$/)
    assert.equal((text.match(/^\[thinking\]$/gm) || []).length, 1)
    assert.equal(t.backups().length, 1, '写前必须留一份备份')
    assert.equal(fs.readFileSync(path.join(t.home, t.backups()[0]), 'utf8'), BASE, '备份是改动前的原文件')
    let state = JSON.parse(fs.readFileSync(t.stateFile, 'utf8'))
    assert.deepEqual(state, { file: t.file, originalEffort: null, originalHadTable: false, applied: 'high' })
    assert.doesNotMatch(JSON.stringify(first), /SOME_SECRET_ENV|api_key_env|base_url/, '返回值不能带 provider 字段')

    const second = setKimiThinking(t.config, ' LOW ', { stateFile: t.stateFile })
    assert.equal(second.changed, true)
    assert.equal(second.effort, 'low')
    text = fs.readFileSync(t.file, 'utf8')
    assert.match(text, /\n\[thinking\]\neffort = "low"\n$/)
    assert.equal((text.match(/^\[thinking\]$/gm) || []).length, 1)
    assert.equal((text.match(/^effort\s*=/gm) || []).length, 1)
    state = JSON.parse(fs.readFileSync(t.stateFile, 'utf8'))
    assert.deepEqual(state, { file: t.file, originalEffort: null, originalHadTable: false, applied: 'low' })

    const again = setKimiThinking(t.config, 'low', { stateFile: t.stateFile })
    assert.equal(again.changed, false, '档位已经一致就不该再写盘')
    assert.equal(fs.readFileSync(t.file, 'utf8'), text)
    assert.equal(JSON.parse(fs.readFileSync(t.stateFile, 'utf8')).originalEffort, null, '重复设同一档不能把当前值记成原值')

    const back = setKimiThinking(t.config, '', { stateFile: t.stateFile })
    assert.equal(back.ok, true)
    assert.equal(back.changed, true)
    assert.equal(back.effort, '')
    assert.equal(back.hasTable, false)
    assert.equal(back.following, true)
    assert.equal(back.applied, '')
    assert.equal(fs.readFileSync(t.file, 'utf8'), BASE, '跟随 CLI 应还原到第一次改之前一字不差')
    assert.equal(JSON.parse(fs.readFileSync(t.stateFile, 'utf8')).applied, '')

    const backAgain = setKimiThinking(t.config, '', { stateFile: t.stateFile })
    assert.equal(backAgain.changed, false)
    assert.equal(fs.readFileSync(t.file, 'utf8'), BASE)
  } finally {
    t.cleanup()
  }
})

test('setKimiThinking：已有 [thinking] 时保留 enabled / keep / 行尾注释与其它表，跟随 CLI 还原原值 medium', () => {
  const original = [
    'default_model = "apihub/model-b"',
    '',
    '[thinking]',
    'enabled = true',
    'effort = "medium"  # 默认保留',
    'keep = "all"',
    '',
    '[models."apihub/model-b"]',
    'provider = "apihub"',
    'model = "model-b"',
    'max_context_size = 500000',
    '',
  ].join('\n')
  const t = setup(original)
  try {
    assert.equal(readKimiThinking(t.config).effort, 'medium')
    const stepped = setKimiThinking(t.config, 'xhigh', { stateFile: t.stateFile })
    assert.equal(stepped.changed, true)
    assert.equal(stepped.effort, 'xhigh')
    const text = fs.readFileSync(t.file, 'utf8')
    assert.match(text, /^default_model = "apihub\/model-b"\n\n\[thinking\]\nenabled = true\neffort = "xhigh"  # 默认保留\nkeep = "all"\n\n\[models\."apihub\/model-b"\]\nprovider = "apihub"\nmodel = "model-b"\nmax_context_size = 500000\n$/)
    assert.deepEqual(JSON.parse(fs.readFileSync(t.stateFile, 'utf8')), {
      file: t.file, originalEffort: 'medium', originalHadTable: true, applied: 'xhigh',
    })
    const back = setKimiThinking(t.config, '', { stateFile: t.stateFile })
    assert.equal(back.changed, true)
    assert.equal(back.effort, 'medium')
    assert.equal(back.hasTable, true)
    assert.equal(back.applied, '')
    assert.equal(fs.readFileSync(t.file, 'utf8'), original, '要还原用户原来的 medium，其它键与注释都还在')
  } finally {
    t.cleanup()
  }
})

test('setKimiThinking：有 [thinking] 但没写 effort 时插入一行，还原只删这一行、保留原表（含 CRLF）', () => {
  const original = [
    'default_model = "apihub/model-b"',
    '',
    '[thinking]',
    'enabled = true',
    '',
    '[models."apihub/model-b"]',
    'provider = "apihub"',
    'model = "model-b"',
    'max_context_size = 500000',
    '',
  ].join('\r\n')
  const t = setup(original)
  try {
    const initial = readKimiThinking(t.config)
    assert.equal(initial.hasTable, true)
    assert.equal(initial.effort, '')
    const written = setKimiThinking(t.config, 'max', { stateFile: t.stateFile })
    assert.equal(written.changed, true)
    assert.equal(written.effort, 'max')
    let text = fs.readFileSync(t.file, 'utf8')
    assert.match(text, /^\[thinking\]\r\neffort = "max"\r\nenabled = true\r\n\r\n\[models\./m)
    assert.equal((text.match(/\r\n/g) || []).length, (text.match(/\n/g) || []).length, '原有 CRLF 换行风格要保留')
    const back = setKimiThinking(t.config, '', { stateFile: t.stateFile })
    assert.equal(back.changed, true)
    assert.equal(back.effort, '')
    assert.equal(back.hasTable, true, '原来就有 [thinking]，还原时表要留着')
    assert.equal(fs.readFileSync(t.file, 'utf8'), original)
  } finally {
    t.cleanup()
  }
})

test('setKimiThinking：非法档位与文件不存在要拒绝且不写盘；没有面板状态时「跟随 CLI」不动文件', () => {
  const t = setup()
  try {
    for (const bad of ['ultra', 'off', 'default', 'none', '高']) {
      assert.throws(() => setKimiThinking(t.config, bad, { stateFile: t.stateFile }), /只支持 low \/ medium \/ high \/ xhigh \/ max/, `非法档位 ${bad} 必须拒绝`)
    }
    assert.equal(fs.readFileSync(t.file, 'utf8'), BASE)
    assert.equal(t.backups().length, 0, '被拒绝的调用不能写任何东西')
    assert.equal(fs.existsSync(t.stateFile), false)

    const untouched = setKimiThinking(t.config, '', { stateFile: t.stateFile })
    assert.equal(untouched.ok, true)
    assert.equal(untouched.changed, false)
    assert.equal(untouched.following, true)
    assert.equal(fs.readFileSync(t.file, 'utf8'), BASE)
    assert.equal(fs.existsSync(t.stateFile), false, '本来就没有面板状态时不该凭空建状态文件')

    const missing = setup(null)
    try {
      const read = readKimiThinking(missing.config)
      assert.equal(read.exists, false)
      assert.equal(read.hasTable, false)
      assert.equal(read.effort, '')
      assert.throws(() => setKimiThinking(missing.config, 'high', { stateFile: missing.stateFile }), /找不到 Kimi 的配置文件/)
      assert.equal(fs.existsSync(missing.file), false, '文件不存在时不能替用户新建 config.toml')
      const follow = setKimiThinking(missing.config, '', { stateFile: missing.stateFile })
      assert.equal(follow.ok, true)
      assert.equal(follow.changed, false)
      assert.equal(follow.following, true)
    } finally {
      missing.cleanup()
    }
  } finally {
    t.cleanup()
  }
})

test('setKimiThinking：状态文件指向的是另一份配置时不可拿来还原（防止把别处的原值写进来）', () => {
  const t = setup()
  try {
    fs.mkdirSync(path.dirname(t.stateFile), { recursive: true })
    fs.writeFileSync(t.stateFile, JSON.stringify({
      file: path.join(t.dir, 'other-home', 'config.toml'),
      originalEffort: 'low', originalHadTable: true, applied: 'low',
    }), 'utf8')
    const first = setKimiThinking(t.config, 'high', { stateFile: t.stateFile })
    assert.equal(first.effort, 'high')
    let state = JSON.parse(fs.readFileSync(t.stateFile, 'utf8'))
    assert.deepEqual(state, { file: t.file, originalEffort: null, originalHadTable: false, applied: 'high' })
    const back = setKimiThinking(t.config, '', { stateFile: t.stateFile })
    assert.equal(back.effort, '')
    assert.equal(back.hasTable, false)
    assert.equal(fs.readFileSync(t.file, 'utf8'), BASE, '不能被别处状态里的 low 污染，应还原成本文件原样')
    state = JSON.parse(fs.readFileSync(t.stateFile, 'utf8'))
    assert.equal(state.file, t.file)
  } finally {
    t.cleanup()
  }
})
