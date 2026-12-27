/**
 * Long-task output guard shared by all seven seats.
 *
 * A CLI can finish its real work and still end with unusable assistant text:
 * the model may leak its planning into the answer, repeat one token forever
 * until it hits max_output_tokens, or die half-way through a sentence. A raw
 * transcript is useful for diagnosis, but rendering it as a normal answer
 * makes the panel look broken. This module classifies that text without
 * knowing which CLI produced it.
 *
 * It is deliberately conservative: ordinary long prose/code with diverse
 * n-grams passes untouched. Only clearly low-diversity trailing output is
 * treated as degenerate. No raw rejected text is placed in an issue object;
 * the UI gets a short explanation and, for a merely oversized answer, a
 * bounded head/tail preview.
 */

export const REPLY_GUARD_LIMITS = Object.freeze({
  minSampleChars: 4000,
  windowChars: 16000,
  ngram: 8,
  minDistinctRatio: 0.22,
  maxReplyChars: 200000,
})

export const REPLY_GUARD_CODES = Object.freeze({
  repetition: 'REPLY_REPETITION',
  incomplete: 'REPLY_INCOMPLETE',
  tooLong: 'REPLY_TOO_LONG',
})

export function compactForRepetition(text) {
  return String(text ?? '').replace(/\s+/gu, '')
}

/** How many distinct 8-grams survive in the trailing window of an answer? */
export function repetitionProfile(text, limits = REPLY_GUARD_LIMITS) {
  const compact = compactForRepetition(text)
  if (compact.length < limits.minSampleChars) {
    return { checked: false, repetitive: false, chars: compact.length }
  }
  const window = compact.slice(-limits.windowChars)
  const total = window.length - limits.ngram + 1
  const seen = new Set()
  for (let index = 0; index < total; index += 1) {
    seen.add(window.slice(index, index + limits.ngram))
  }
  const distinctRatio = total > 0 ? seen.size / total : 1
  return {
    checked: true,
    chars: compact.length,
    sampleChars: window.length,
    distinctNgrams: seen.size,
    totalNgrams: total,
    distinctRatio,
    repetitive: total > 0 && distinctRatio < limits.minDistinctRatio,
  }
}

function tailPreview(head, tail, chars) {
  if (!head && !tail) return ''
  if (chars <= 2200) return `${head}${tail}`.slice(0, 2200)
  return `${head}\n\n…（中间 ${Math.max(0, chars - head.length - tail.length)} 字符未展开）…\n\n${tail}`
}

/** A user-facing warning. It contains no rejected raw answer text. */
export function makeReplyIssue(code, options = {}) {
  const chars = Math.max(0, Number(options.chars) || 0)
  const base = { code, chars }
  if (code === REPLY_GUARD_CODES.repetition) {
    return {
      ...base,
      title: '模型回复出现大量重复，已隐藏异常正文',
      message: '这次回复在生成时陷入重复循环，已不能作为正常答复阅读。异常原文不再铺在对话里，避免看起来像派塔台排版坏了。',
      hint: '这不是你的操作造成的，也不会撤销已经完成的工具操作和文件。请新开对话，或从出错前那一条正常回复处分叉后再试。',
      ...(Number.isFinite(options.distinctRatio) ? { distinctRatio: Number(options.distinctRatio.toFixed(4)) } : {}),
    }
  }
  if (code === REPLY_GUARD_CODES.incomplete) {
    return {
      ...base,
      title: '本轮没有正常完成，未完成的回复已隐藏',
      message: '智能体在给出最终答复前中断或报错，刚才产生的文字只是半成品，不能当作最终结果。',
      hint: '已完成的操作仍保留在上面的过程记录里。可以重发一次；如果这条线程反复失败，请新开对话或从出错前的正常回复处分叉。',
    }
  }
  if (code === REPLY_GUARD_CODES.tooLong) {
    return {
      ...base,
      title: '回复过长，完整正文未直接展开',
      message: `这次回复超过安全展示上限（${chars.toLocaleString('en-US')} 字符），为了避免页面卡顿，没有把全文铺进气泡。`,
      hint: '可以新开对话把任务拆小，或到该 CLI 自己的会话记录里查看完整输出。下面的只是开头与结尾片段，不代表全文。',
      ...(options.preview ? { preview: String(options.preview).slice(0, 2600) } : {}),
    }
  }
  throw new Error(`unknown reply guard code: ${code}`)
}

/**
 * Inspect one finished/synthetic assistant text. Used by transcript replay
 * where the whole message is already available.
 */
export function reviewReplyText(text, options = {}) {
  const raw = String(text ?? '')
  if (!raw.trim()) return null
  const limits = options.limits ?? REPLY_GUARD_LIMITS
  const profile = repetitionProfile(raw, limits)
  if (profile.repetitive) {
    return makeReplyIssue(REPLY_GUARD_CODES.repetition, {
      chars: raw.length,
      distinctRatio: profile.distinctRatio,
    })
  }
  if (options.failed) return makeReplyIssue(REPLY_GUARD_CODES.incomplete, { chars: raw.length })
  if (raw.length > limits.maxReplyChars) {
    return makeReplyIssue(REPLY_GUARD_CODES.tooLong, {
      chars: raw.length,
      preview: `${raw.slice(0, 1400)}\n\n…（中间未展开）…\n\n${raw.slice(-500)}`,
    })
  }
  return null
}

/**
 * Stateful guard for one live turn. It is transport-agnostic: index.js feeds
 * every `kind:'text'` chunk from every CLI into push(). Once tripped, later
 * text is dropped and the caller emits one `output-guard` event to replace any
 * chunks that were already shown.
 */
export function createReplyGuard(cli = '', options = {}) {
  const limits = { ...REPLY_GUARD_LIMITS, ...(options.limits ?? {}) }
  const tailLimit = Math.max(64000, limits.windowChars * 4)
  let totalChars = 0
  let head = ''
  let tail = ''
  let lastChecked = 0
  let issue = null
  let failed = false
  let sawVisibleText = false
  let lastFailure = ''

  const inspect = () => {
    if (issue) return issue
    const profile = repetitionProfile(tail, limits)
    if (profile.repetitive) {
      issue = makeReplyIssue(REPLY_GUARD_CODES.repetition, {
        chars: totalChars,
        distinctRatio: profile.distinctRatio,
      })
      return issue
    }
    if (totalChars > limits.maxReplyChars) {
      issue = makeReplyIssue(REPLY_GUARD_CODES.tooLong, {
        chars: totalChars,
        preview: tailPreview(head, tail.slice(-600), totalChars),
      })
      return issue
    }
    return null
  }

  return {
    cli,
    limits,
    get chars() { return totalChars },
    get issue() { return issue },
    get failed() { return failed },
    get lastFailure() { return lastFailure },
    get sawVisibleText() { return sawVisibleText },
    push(value) {
      const chunk = String(value ?? '')
      if (!chunk) return { action: 'drop' }
      if (issue) return { action: 'drop', issue }
      totalChars += chunk.length
      if (/\S/u.test(chunk)) sawVisibleText = true
      if (head.length < 1600) head += chunk.slice(0, 1600 - head.length)
      tail = `${tail}${chunk}`.slice(-tailLimit)
      if (totalChars - lastChecked >= 512 || chunk.length >= 2048) {
        lastChecked = totalChars
        const found = inspect()
        if (found) return { action: 'trip', issue: found, newIssue: true }
      }
      return { action: 'send' }
    },
    markFailure(detail = '') {
      failed = true
      const text = String(detail ?? '').trim()
      if (text) lastFailure = `${lastFailure}${lastFailure ? '\n' : ''}${text}`.slice(-1000)
    },
    finish(options = {}) {
      if (options.failed) failed = true
      if (issue) return { issue, newIssue: false }
      const found = inspect()
      if (found) return { issue: found, newIssue: true }
      if (failed && sawVisibleText) {
        issue = makeReplyIssue(REPLY_GUARD_CODES.incomplete, { chars: totalChars })
        return { issue, newIssue: true }
      }
      return { issue: null, newIssue: false }
    },
  }
}
