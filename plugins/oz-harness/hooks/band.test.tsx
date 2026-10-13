import { expect, test } from 'claude-code/testing'

test('band draws header, bar and legend on each surface', async ($, on) => {
  const breakdown = {
    total: 95_000,
    max: 1_000_000,
    percentage: 10,
    compactsAt: 987_000,
    categories: [
      { name: 'System prompt', tokens: 4_200, color: 'promptBorder', kind: 'used' },
      { name: 'Messages', tokens: 90_800, color: 'permission', kind: 'used' },
      { name: 'Skills', tokens: 0, color: 'warning', kind: 'used' },
      { name: 'Free space', tokens: 892_000, color: 'inactive', kind: 'free' },
      { name: 'Autocompact buffer', tokens: 13_000, color: 'inactive', kind: 'buffer' },
    ],
  }
  on('session.usage', () => ({ value: {
    startedAt: 0,
    rateLimits: [],
    context: {
      window: 1_000_000,
      breakdown: {
        categories: breakdown.categories.map(c => ({ ...c, isDeferred: false })),
        totalTokens: breakdown.total,
        rawMaxTokens: breakdown.max,
        percentage: breakdown.percentage,
        autoCompactThreshold: breakdown.compactsAt,
      },
    },
  } }) as never)
  on('session.measure', (_$, e) => ({ changed: [] }))
  await $.session.measure({ context: { window: 1_000_000 }, rateLimits: [], changed: [] } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'oz-harness',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 20, bodyColumns: 80 } as never,
    })
    expect(await ui.find({ type: 'Text', text: /context window/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /compacts at 987k/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /messages/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^skills/ })).toBeUndefined()
    await ui.unmount()
  }
})
