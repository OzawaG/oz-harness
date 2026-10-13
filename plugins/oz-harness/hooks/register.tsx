import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Gate } from '../types'
import { REVIEW, classify, reviewFor } from './gate'

const CONVENTIONS = [
  '# Conventions (oz-harness)',
  '- ユーザーへの回答・説明・報告は常に日本語で書く。コード、コマンド、識別子は原文のままでよい。',
  '- ユーザーに質問・確認・選択を求めるときは本文に書かず、必ず AskUserQuestion ツールを使う。',
].join('\n')

const reviewed = atom({ plugin: 'oz-harness', key: 'reviewed' } as const, { commit: false, push: false })
const context = atom({ plugin: 'oz-harness', key: 'context' } as const, null)

const mark = ($: EngineInterface, gates: Gate[], value: boolean) =>
  update($, reviewed, r => ({ ...r, ...Object.fromEntries(gates.map(g => [g, value])) }))

const fmt = (n: number) =>
  n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : `${n}`

const refresh = async ($: EngineInterface) => {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const b = usage.context.breakdown
  await update($, context, () =>
    b === undefined
      ? null
      : {
          categories: b.categories.map(({ name, tokens, color, kind }) => ({ name, tokens, color, kind })),
          total: b.totalTokens,
          max: b.rawMaxTokens,
          percentage: b.percentage,
          compactsAt: b.autoCompactThreshold,
        },
  )
}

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

  // ── Context band ──
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await refresh($)
    return r
  })

  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    await refresh($)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const ctx = await read($, context)
    if (ctx === null || e.props.hasSurvey || e.props.maxRows < 4) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const max = ctx.max
    const cols = Math.max(10, e.props.bodyColumns)
    const shown = ctx.categories.filter(c => c.kind !== 'deferred' && c.tokens > 0)
    const legend = shown.filter(c => c.kind !== 'buffer')
    const pct = (n: number) => `${Math.round((n / max) * 100)}%`
    const compacts = ctx.compactsAt === undefined ? '' : ` · compacts at ${fmt(ctx.compactsAt)}`

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between">
          <Text bold><Text color="claude">◆</Text> context window</Text>
          <Text>
            <Text bold>{fmt(ctx.total)}</Text>
            <Text dimColor> of {fmt(max)}{compacts} </Text>
            <Text inverse color={ctx.percentage >= 80 ? 'error' : ctx.percentage >= 50 ? 'warning' : 'success'}> {ctx.percentage}% </Text>
          </Text>
        </Box>
        <Box>
          {shown.map(c => (
            <Text key={c.name} backgroundColor={c.kind === 'free' ? undefined : c.color}>
              {(c.kind === 'free' ? '·' : ' ').repeat(Math.max(1, Math.round((c.tokens / max) * cols)))}
            </Text>
          ))}
        </Box>
        <Box flexWrap="wrap">
          {legend.map(c => (
            <Box key={c.name} width="50%">
              <Text>
                <Text color={c.kind === 'free' ? 'inactive' : c.color}>■ </Text>
                {c.name.toLowerCase()} <Text bold>{fmt(c.tokens)}</Text>
                <Text dimColor> {c.kind === 'free' ? '' : pct(c.tokens)}</Text>
              </Text>
            </Box>
          ))}
        </Box>
      </Box>
    )
  })
}
