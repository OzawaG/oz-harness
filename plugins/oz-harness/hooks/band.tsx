import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { ContextView } from '../types'
import { allocate, fmt, toView } from './context-view'

type Category = ContextView['categories'][number]

const view = atom({ plugin: 'oz-harness', key: 'context' } as const, null)
const before = atom({ plugin: 'oz-harness', key: 'previous' } as const, null)
const progress = atom({ plugin: 'oz-harness', key: 'progress' } as const, 1)
const opened = atom({ plugin: 'oz-harness', key: 'expanded' } as const, null)
const folded = atom({ plugin: 'oz-harness', key: 'legendHidden' } as const, false)
const FOLDED_KEY = 'band.legendHidden'

const PALETTE = ['#7aa2f7', '#9ece6a', '#bb9af7', '#ff9e64', '#7dcfff', '#e0af68', '#f7768e', '#2ac3de', '#c3e88d', '#ff79c6']
const BUFFER = '#565f89'
const INK = '#1a1b26'
const FRAMES = 10
const FRAME_MS = 45
const ITEMS_SHOWN = 8

const openable = (c: Category) => (c.items?.length ?? 0) > 0 && c.tokens > 0 && c.kind !== 'buffer'

// ── state changes, shared by clicks and /ctx ──

const setFolded = async ($: EngineInterface, value: boolean) => {
  await update($, folded, () => value)
  if (value) await update($, opened, () => null)
  try {
    await $.store.set(FOLDED_KEY, value)
  } catch {}
}

const toggleOpen = async ($: EngineInterface, name: string) => {
  const next = (await read($, opened)) === name ? null : name
  await update($, opened, () => next)
}

/** `/ctx`: no args folds/unfolds the legend; a name opens that category; `close` closes it. */
const runCtx = async ($: EngineInterface, args: string) => {
  const q = args.trim().toLowerCase()
  if (q === '') {
    const value = !(await read($, folded))
    await setFolded($, value)
    return value ? '凡例を隠しました（/ctx でもう一度表示）' : '凡例を表示しました'
  }
  if (q === 'close') {
    await update($, opened, () => null)
    return '内訳を閉じました'
  }
  const cats = (await read($, view))?.categories.filter(openable) ?? []
  const exact = cats.filter(c => c.name.toLowerCase() === q)
  const found = exact.length ? exact : cats.filter(c => c.name.toLowerCase().includes(q))
  if (found.length !== 1) {
    const why = found.length ? '複数に一致しました' : '一致するカテゴリがありません'
    return `「${q}」は${why}。候補: ${cats.map(c => c.name.toLowerCase()).join(', ') || 'なし'}`
  }
  await update($, opened, () => found[0]!.name)
  await setFolded($, false)
  return `${found[0]!.name.toLowerCase()} の内訳を開きました`
}

// ── measuring, with the per-turn grow animation ──

const refresh = async ($: EngineInterface, signal?: AbortSignal) => {
  const b = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  if (b === undefined) return
  const old = await read($, view)
  const now = toView(b)
  if (old === null || old.total === now.total) return void (await update($, view, () => now))
  // `before` first, so no frame pairs the new view with a stale origin.
  await update($, progress, () => 0)
  await update($, before, () => old)
  await update($, view, () => now)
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

const ease = (t: number) => 1 - (1 - t) ** 3
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export const registerBand = (on: On) => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    try {
      const stored = await $.store.get(FOLDED_KEY)
      await update($, folded, () => stored === true)
    } catch {}
    await $.command.register({ name: 'ctx', description: 'コンテキスト帯: 凡例の表示切替 / `/ctx skills` で内訳 / `/ctx close`' })
    await quietly($)
    return r
  })

  on('command.run', { command: 'ctx' }, async ($, e) => ({ text: await runCtx($, e.args) }))

  // shortcut: the ~0.4s animation runs inside the measure hook; move it to a timer if measures queue up.
  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    await quietly($, next.signal)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const ctx = await read($, view)
    if (ctx === null || e.props.hasSurvey || e.props.maxRows < 3) return next(e)

    const prev = await read($, before)
    const t = ease(await read($, progress))
    const open = await read($, opened)
    const isFolded = await read($, folded)
    const { Box, Button, Text } = $.ui.resolve(e)

    const colors = new Map(ctx.categories.filter(c => c.kind === 'used').map((c, i) => [c.name, PALETTE[i % PALETTE.length]!]))
    const colorOf = (c: Category) => colors.get(c.name) ?? (c.kind === 'buffer' ? BUFFER : '#737aa2')
    const tokensAt = (c: Category) => {
      const was = prev?.categories.find(p => p.name === c.name)?.tokens ?? 0
      return prev === null ? c.tokens : lerp(was, c.tokens, t)
    }
    const pct = (n: number) => `${((n / ctx.max) * 100).toFixed(n / ctx.max < 0.01 ? 1 : 0)}%`

    const cols = Math.max(10, e.props.bodyColumns - 1)
    // Two columns only when a cell fits its longest label; otherwise one per row.
    const perRow = cols >= 64 ? 2 : 1
    const cellWidth = Math.floor(cols / perRow)
    const rank = { used: 0, buffer: 1, free: 2, deferred: 3 }
    const bar = ctx.categories.filter(c => c.kind !== 'deferred').sort((a, b) => rank[a.kind] - rank[b.kind])
    const cells = allocate(bar.map(tokensAt), cols)

    const animating = t < 1
    const total = prev === null ? ctx.total : lerp(prev.total, ctx.total, t)
    const delta = prev === null ? 0 : ctx.total - prev.total
    const pctColor = ctx.percentage >= 80 ? '#f7768e' : ctx.percentage >= 50 ? '#e0af68' : '#9ece6a'

    const legend = isFolded ? [] : ctx.categories.filter(c => c.tokens > 0 && c.kind !== 'buffer')
    const pairs = Array.from({ length: Math.ceil(legend.length / perRow) }, (_, i) => legend.slice(i * perRow, (i + 1) * perRow))
    const detail = isFolded ? undefined : legend.find(c => c.name === open && openable(c))
    // Items get what maxRows leaves after header, bar, legend and the box's title + borders + "…他".
    const itemsShown = Math.max(1, Math.min(ITEMS_SHOWN, e.props.maxRows - 2 - pairs.length - 4))

    // One legend cell: a swatch, then the name as a Button when it has items. Button labels stay
    // plain strings, short enough to draw whole, so a click always lands on a pressable control.
    const cell = (c: Category) => (
      <Box key={`cell:${c.name}`} width={cellWidth} overflow="hidden">
        <Text color={c.kind === 'free' ? undefined : colorOf(c)} dimColor={c.kind === 'free'}>■ </Text>
        {openable(c) ? (
          <Button plain key={`cat:${c.name}`} label={`${c.name.toLowerCase()} ${fmt(c.tokens)} ${open === c.name ? '▾' : '▸'}`} onPress={() => toggleOpen($, c.name)} />
        ) : (
          <Text dimColor={c.kind === 'deferred'}>
            {c.name.toLowerCase()} {fmt(c.tokens)}
          </Text>
        )}
        <Text dimColor> {c.kind === 'free' ? '' : c.kind === 'deferred' ? 'on demand' : pct(c.tokens)}</Text>
      </Box>
    )

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between">
          <Box>
            <Text bold color={animating ? '#ff9e64' : '#bb9af7'}>{animating ? '◇ ' : '◆ '}</Text>
            <Text bold>context window </Text>
            <Button plain key="fold" label={isFolded ? '詳細 ▸' : '詳細 ▾'} onPress={() => setFolded($, !isFolded)} />
          </Box>
          <Box>
            {delta !== 0 && (
              <Text color={animating ? INK : delta > 0 ? '#e0af68' : '#9ece6a'} backgroundColor={animating ? '#e0af68' : undefined}>
                {` ${delta > 0 ? '+' : ''}${fmt(delta)} `}
              </Text>
            )}
            <Text bold> {fmt(total)}</Text>
            <Text dimColor>
              {' '}of {fmt(ctx.max)}
              {ctx.compactsAt === undefined ? '' : ` · compacts at ${fmt(ctx.compactsAt)}`}{' '}
            </Text>
            <Text bold color={INK} backgroundColor={pctColor}>{` ${ctx.percentage}% `}</Text>
          </Box>
        </Box>
        <Box height={1} overflow="hidden">
          {bar.map((c, i) =>
            cells[i] ? (
              <Text key={`bar:${c.name}`} color={c.kind === 'free' ? undefined : colorOf(c)} dimColor={c.kind === 'free'} backgroundColor={c.kind === 'used' ? colorOf(c) : undefined}>
                {(c.kind === 'free' ? '·' : c.kind === 'buffer' ? '░' : ' ').repeat(cells[i]!)}
              </Text>
            ) : null,
          )}
        </Box>
        {pairs.map((p, i) => (
          <Box key={`pair:${i}`}>{p.map(cell)}</Box>
        ))}
        {detail && (
          <Box flexDirection="column" borderStyle="round" borderColor={colorOf(detail)} paddingX={1}>
            <Box justifyContent="space-between">
              <Text>
                <Text bold color={colorOf(detail)}>{detail.name.toLowerCase()}</Text>
                <Text dimColor> · {detail.items!.length} 件 · {fmt(detail.tokens)}</Text>
              </Text>
              <Button plain key="close" label="閉じる ×" onPress={() => update($, opened, () => null)} />
            </Box>
            {detail.items!.slice(0, itemsShown).map((item, i) => {
              const w = Math.max(1, Math.round((item.tokens / detail.items![0]!.tokens) * 16))
              return (
                <Box key={`item:${i}`}>
                  <Box width={Math.max(12, Math.min(36, cols - 30))}>
                    <Text wrap="truncate-end">{item.name}</Text>
                  </Box>
                  <Text color={colorOf(detail)}>{'█'.repeat(w)}</Text>
                  <Text>{' '.repeat(17 - w)}</Text>
                  <Text bold>{fmt(item.tokens)}</Text>
                </Box>
              )
            })}
            {detail.items!.length > itemsShown && (
              <Text dimColor>
                …他 {detail.items!.length - itemsShown} 件 ({fmt(detail.items!.slice(itemsShown).reduce((a, x) => a + x.tokens, 0))})
              </Text>
            )}
          </Box>
        )}
      </Box>
    )
  })
}
