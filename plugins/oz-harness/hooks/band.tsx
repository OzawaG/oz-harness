import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, SessionContextBreakdown } from 'claude-code'

import type { ContextItem, ContextView } from '../types'

const context = atom({ plugin: 'oz-harness', key: 'context' } as const, null)
const previous = atom({ plugin: 'oz-harness', key: 'previous' } as const, null)
const progress = atom({ plugin: 'oz-harness', key: 'progress' } as const, 1)
const expanded = atom({ plugin: 'oz-harness', key: 'expanded' } as const, null)
const legendHidden = atom({ plugin: 'oz-harness', key: 'legendHidden' } as const, false)
const STORE_HIDDEN = 'band.legendHidden'

const PALETTE = ['#7aa2f7', '#9ece6a', '#bb9af7', '#ff9e64', '#7dcfff', '#e0af68', '#f7768e', '#2ac3de', '#c3e88d', '#ff79c6']
const BUFFER = '#565f89'
const FRAMES = 10
const FRAME_MS = 45
const DETAIL_ROWS = 8

export const fmt = (n: number): string =>
  n < 0 ? `-${fmt(-n)}`
  : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : `${Math.round(n)}`

/** Splits `cols` cells by weight, summing to exactly `cols` (largest remainder); nonzero weights get ≥1. */
export const allocate = (weights: number[], cols: number): number[] => {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0 || cols <= 0) return weights.map(() => 0)
  const exact = weights.map(w => (w / sum) * cols)
  const cells = exact.map((x, i) => (weights[i]! > 0 ? Math.max(1, Math.floor(x)) : 0))
  let left = cols - cells.reduce((a, b) => a + b, 0)
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0])
  for (let k = 0; left > 0; k = (k + 1) % order.length) if (weights[order[k]![1]]! > 0) (cells[order[k]![1]]! += 1), left--
  // Minimums can overshoot: take back from the widest.
  while (left < 0) {
    const i = cells.indexOf(Math.max(...cells))
    cells[i]! -= 1
    left++
  }
  return cells
}

// ponytail: details are matched to a row by its label, the breakdown has no link between them.
const itemsFor = (name: string, b: SessionContextBreakdown): ContextItem[] | undefined => {
  const n = name.toLowerCase()
  if (n.includes('skill')) return b.skills?.skillFrontmatter.map(s => ({ name: s.name, tokens: s.tokens }))
  if (n.includes('mcp') && n.includes('tool')) {
    const byServer = new Map<string, number>()
    for (const t of b.mcpTools ?? []) byServer.set(t.serverName, (byServer.get(t.serverName) ?? 0) + t.tokens)
    return [...byServer].map(([name, tokens]) => ({ name, tokens }))
  }
  if (n.includes('memory')) return (b.memoryFiles ?? []).map(f => ({ name: f.path.replace(/^.*\/(?=[^/]+\/[^/]+$)/, '…/'), tokens: f.tokens }))
  if (n.includes('agent')) return (b.agents ?? []).map(a => ({ name: a.agentType, tokens: a.tokens }))
  return undefined
}

const toView = (b: SessionContextBreakdown): ContextView => ({
  categories: b.categories.map(({ name, tokens, kind }) => ({
    name,
    tokens,
    kind,
    items: itemsFor(name, b)?.filter(i => i.tokens > 0).sort((x, y) => y.tokens - x.tokens),
  })),
  total: b.totalTokens,
  max: b.rawMaxTokens,
  percentage: b.percentage,
  compactsAt: b.autoCompactThreshold,
})

const refresh = async ($: EngineInterface, signal?: AbortSignal) => {
  const b = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  if (b === undefined) return
  const old = await read($, context)
  const view = toView(b)
  // A measure that moved nothing keeps the last turn's delta and replays nothing.
  if (old !== null && old.total === view.total) return void (await update($, context, () => view))
  await update($, previous, () => old)
  await update($, context, () => view)
  if (old === null) return
  // Per-turn effect: the bar grows from the last turn's widths and the count ticks up.
  try {
    for (let f = 0; f < FRAMES && !signal?.aborted; f++) {
      await update($, progress, () => f / FRAMES)
      await $.clock.sleep(FRAME_MS, { signal })
    }
  } finally {
    await update($, progress, () => 1)
  }
}

// The band is decoration: its failures never reach the event it rides on.
const quietly = async ($: EngineInterface, signal?: AbortSignal) => {
  try {
    await refresh($, signal)
  } catch {}
}

const setHidden = async ($: EngineInterface, hidden: boolean) => {
  await update($, legendHidden, () => hidden)
  if (hidden) await update($, expanded, () => null)
  try {
    await $.store.set(STORE_HIDDEN, hidden)
  } catch {}
}

/** `/ctx`: no args toggles the legend; a name opens that category's items; `close` folds them. */
const runCtx = async ($: EngineInterface, args: string) => {
  const q = args.trim().toLowerCase()
  if (q === '') {
    const hidden = !(await read($, legendHidden))
    await setHidden($, hidden)
    return hidden ? '凡例を隠しました（/ctx でもう一度表示）' : '凡例を表示しました'
  }
  if (q === 'close') {
    await update($, expanded, () => null)
    return '内訳を閉じました'
  }
  const ctx = await read($, context)
  const openable = ctx?.categories.filter(c => c.items?.length && c.tokens > 0 && c.kind !== 'buffer') ?? []
  const names = openable.map(c => c.name.toLowerCase())
  const hits = openable.filter(c => c.name.toLowerCase() === q)
  const found = hits.length ? hits : openable.filter(c => c.name.toLowerCase().includes(q))
  if (found.length !== 1) {
    const why = found.length === 0 ? '一致するカテゴリがありません' : '複数に一致しました'
    return `「${q}」は${why}。候補: ${names.join(', ') || 'なし'}`
  }
  const hit = found[0]!
  await setHidden($, false)
  await update($, expanded, () => hit.name)
  return `${hit.name.toLowerCase()} の内訳を開きました（画面の高さが足りないときは表示されません）`
}

const ease = (t: number) => 1 - (1 - t) ** 3
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export const registerBand = (on: On) => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    try {
      const stored = await $.store.get(STORE_HIDDEN)
      await update($, legendHidden, () => stored === true)
    } catch {}
    await $.command.register({ name: 'ctx', description: 'コンテキスト帯: 凡例の表示切替 / `/ctx skills` で内訳 / `/ctx close`' })
    await quietly($)
    return r
  })

  on('command.run', { command: 'ctx' }, async ($, e) => ({ text: await runCtx($, e.args) }))

  // ponytail: the ~0.4s animation runs inside the measure hook; move it to a timer if measures queue up.
  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    await quietly($, next.signal)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const ctx = await read($, context)
    if (ctx === null || e.props.hasSurvey || e.props.maxRows < 4) return next(e)

    const prev = await read($, previous)
    const t = ease(await read($, progress))
    const open = await read($, expanded)
    const hidden = await read($, legendHidden)
    const { Box, Button, Text } = $.ui.resolve(e)

    const before = (name: string) => prev?.categories.find(c => c.name === name)?.tokens ?? 0
    const now = (c: ContextView['categories'][number]) => (prev === null ? c.tokens : lerp(before(c.name), c.tokens, t))
    const colorOf = new Map<string, string>()
    ctx.categories.filter(c => c.kind === 'used').forEach((c, i) => colorOf.set(c.name, PALETTE[i % PALETTE.length]!))
    const color = (c: ContextView['categories'][number]) =>
      colorOf.get(c.name) ?? (c.kind === 'buffer' ? BUFFER : '#737aa2')

    // The bar: used, then buffer, then free, filling exactly the row.
    const order = { used: 0, buffer: 1, free: 2, deferred: 3 }
    const onBar = ctx.categories.filter(c => c.kind !== 'deferred').sort((a, b) => order[a.kind] - order[b.kind])
    const cols = Math.max(10, e.props.bodyColumns - 1)
    const cells = allocate(onBar.map(now), cols)

    const total = prev === null ? ctx.total : lerp(prev.total, ctx.total, t)
    const delta = prev === null ? 0 : ctx.total - prev.total
    const animating = t < 1
    const pctColor = ctx.percentage >= 80 ? '#f7768e' : ctx.percentage >= 50 ? '#e0af68' : '#9ece6a'
    const compacts = ctx.compactsAt === undefined ? '' : ` · compacts at ${fmt(ctx.compactsAt)}`
    const pct = (n: number) => `${((n / ctx.max) * 100).toFixed(n / ctx.max < 0.01 ? 1 : 0)}%`

    const legend = hidden ? [] : ctx.categories.filter(c => c.tokens > 0 && c.kind !== 'buffer')
    const openable = legend.filter(c => (c.items?.length ?? 0) > 0)
    const hotkeyOf = (c: (typeof legend)[number]) => {
      const i = openable.indexOf(c)
      return i >= 0 && i < 9 ? String(i + 1) : undefined
    }
    // Header, bar, legend rows; the detail box gets what is left (title + border 3 rows, +1 for "…他").
    const legendRows = Math.ceil(legend.length / 2)
    const showHint = openable.length > 0 && e.props.maxRows >= 2 + legendRows + 1
    const room = e.props.maxRows - 2 - legendRows - (showHint ? 1 : 0) - 4
    const detail = room >= 1 && !hidden ? legend.find(c => c.name === open && c.items?.length) : undefined
    const detailRows = Math.min(DETAIL_ROWS, room)
    const nameWidth = Math.max(12, Math.min(36, cols - 30))

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between">
          <Box>
            <Text bold>
              <Text color={animating ? '#ff9e64' : '#bb9af7'}>{animating ? '◇' : '◆'}</Text> context window{' '}
            </Text>
            <Button plain dimColor key="legend" hotkey="l" onPress={() => setHidden($, !hidden)}>
              {hidden ? '▸ 詳細' : '▾ 詳細'}
            </Button>
          </Box>
          <Text>
            {delta !== 0 && (
              <Text color={animating ? '#1a1b26' : delta > 0 ? '#e0af68' : '#9ece6a'} backgroundColor={animating ? '#e0af68' : undefined}>
                {` ${delta > 0 ? '+' : ''}${fmt(delta)} `}
              </Text>
            )}
            <Text bold> {fmt(total)}</Text>
            <Text dimColor> of {fmt(ctx.max)}{compacts} </Text>
            <Text color="#1a1b26" backgroundColor={pctColor} bold>{` ${ctx.percentage}% `}</Text>
          </Text>
        </Box>
        <Box height={1} overflow="hidden">
          {onBar.map((c, i) =>
            cells[i]! === 0 ? null : (
              <Text key={c.name} color={c.kind === 'free' ? undefined : color(c)} dimColor={c.kind === 'free'} backgroundColor={c.kind === 'used' ? color(c) : undefined}>
                {(c.kind === 'free' ? '·' : c.kind === 'buffer' ? '░' : ' ').repeat(cells[i]!)}
              </Text>
            ),
          )}
        </Box>
        <Box flexWrap="wrap">
          {legend.map(c => {
            const canOpen = (c.items?.length ?? 0) > 0
            const key = hotkeyOf(c)
            const label = (
              <Text>
                <Text color={c.kind === 'free' ? undefined : color(c)} dimColor={c.kind === 'free'}>■ </Text>
                <Text dimColor={c.kind === 'deferred'}>{c.name.toLowerCase()}</Text> <Text bold>{fmt(c.tokens)}</Text>
                <Text dimColor> {c.kind === 'free' ? '' : c.kind === 'deferred' ? 'on demand' : pct(c.tokens)}</Text>
                {canOpen && <Text color="#7aa2f7">{open === c.name ? ' ▾' : ' ▸'}</Text>}
              </Text>
            )
            return (
              <Box key={`row:${c.name}`} width="50%">
                {canOpen ? (
                  <Button plain key={`cat:${c.name}`} hotkey={key} onPress={() => update($, expanded, o => (o === c.name ? null : c.name))}>
                    {label}
                  </Button>
                ) : (
                  label
                )}
              </Box>
            )
          })}
        </Box>
        {showHint && (
          <Text dimColor>ctrl+x tab → 数字で内訳 · l で凡例を隠す · Esc で戻る（/ctx skills でも可）</Text>
        )}
        {detail && (
          <Box flexDirection="column" borderStyle="round" borderColor={color(detail)} paddingX={1}>
            <Text>
              <Text bold color={color(detail)}>{detail.name.toLowerCase()}</Text>
              <Text dimColor> · {detail.items!.length} 件 · {fmt(detail.tokens)}</Text>
            </Text>
            {detail.items!.slice(0, detailRows).map((item, i) => {
              const top = detail.items![0]!.tokens
              const w = Math.max(1, Math.round((item.tokens / top) * 16))
              return (
                <Box key={`item:${i}`}>
                  <Box width={nameWidth}>
                    <Text wrap="truncate-end">{item.name}</Text>
                  </Box>
                  <Text color={color(detail)}>{'█'.repeat(w)}</Text>
                  <Text dimColor>{' '.repeat(17 - w)}</Text>
                  <Text bold>{fmt(item.tokens)}</Text>
                </Box>
              )
            })}
            {detail.items!.length > detailRows && (
              <Text dimColor>
                …他 {detail.items!.length - detailRows} 件 ({fmt(detail.items!.slice(detailRows).reduce((a, i) => a + i.tokens, 0))})
              </Text>
            )}
          </Box>
        )}
      </Box>
    )
  })
}
