import type { SessionContextBreakdown } from 'claude-code'

import type { ContextItem, ContextView } from '../types'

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

// shortcut: details are matched to a row by its label, the breakdown has no link between them.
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

export const toView = (b: SessionContextBreakdown): ContextView => ({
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
