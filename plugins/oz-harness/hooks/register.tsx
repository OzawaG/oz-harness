import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Gate } from '../types'
import { registerBand } from './band'
import { REVIEW, classify, reviewFor } from './gate'

const CONVENTIONS = [
  '# Conventions (oz-harness)',
  '- ユーザーへの回答・説明・報告は常に日本語で書く。コード、コマンド、識別子は原文のままでよい。',
  '- ユーザーに質問・確認・選択を求めるときは本文に書かず、必ず AskUserQuestion ツールを使う。',
].join('\n')

const reviewed = atom({ plugin: 'oz-harness', key: 'reviewed' } as const, { commit: false, push: false })
const mark = ($: EngineInterface, gates: Gate[], value: boolean) =>
  update($, reviewed, r => ({ ...r, ...Object.fromEntries(gates.map(g => [g, value])) }))

export const register: Register = (on, options) => {
  // ── Review gate: commit needs /code-review, push needs /security-review ──
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const gates = options.reviewGate === false ? [] : classify(e.command)
    if (gates.length === 0) return next(e)

    const state = await read($, reviewed)
    const missing = gates.filter(g => !state[g])
    if (missing.length > 0) {
      const steps = missing.map(g => REVIEW[g]).join(' と ')
      return {
        deny: `oz-harness: ${missing.join('/')} の前にレビューが必要です。Skill ツールで ${steps} を実行し、指摘を修正してから同じコマンドを再実行してください。`,
      }
    }

    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true) await mark($, gates, false)
    return ran
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'oz-harness: review gate failed.' }))

  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    const ran = await next(e)
    const gate = reviewFor(e.skill)
    if (gate && ran.deny === undefined && ran.isError !== true) await mark($, [gate], true)
    return ran
  }).catch(($, e, next) => next(e))

  // The person typing /code-review or /security-review counts too.
  on('prompt.submit', async ($, e, next) => {
    const gate = reviewFor(/^\/(\S+)/.exec(e.text.trim())?.[1] ?? '')
    if (gate) await mark($, [gate], true)
    return next(e)
  }).catch(($, e, next) => next(e))

  // ── Conventions: 日本語で答え、質問は AskUserQuestion で ──
  on('prompt.compose', async ($, e, next) => {
    const r = await next(e)
    return { sections: [...r.sections, { id: 'oz-harness:conventions', text: CONVENTIONS, scope: 'session' }] }
  }).catch(($, e, next) => next(e))

  // A turn that ends on a question in prose goes back once to ask it properly.
  on('classic.Stop', ($, e, next) =>
    !e.stop_hook_active && /[?？]\s*$/.test(e.last_assistant_message ?? '')
      ? { block: 'oz-harness: 回答が質問で終わっています。ユーザーへの質問は本文に書かず、AskUserQuestion ツールで出し直してください。' }
      : next(e),
  ).catch(($, e, next) => next(e))

  registerBand(on)
}
