import { expect, mock, test } from 'claude-code/testing'

import { allocate, fmt } from './context-view'

test('allocate fills exactly the row, nonzero rows keep a cell', async () => {
  // The screenshot's numbers, which overflowed with per-row rounding.
  const w = [3800, 29000, 881, 65, 380, 9900, 102000, 33000, 822000]
  for (const cols of [10, 37, 80, 157, 200]) {
    const cells = allocate(w, cols)
    expect(cells.reduce((a, b) => a + b, 0)).toBe(cols)
    expect(cells.every(c => c >= 1) || cols < w.length).toBe(true)
  }
  expect(allocate([0, 5, 0], 10)).toEqual([0, 10, 0])
  expect(allocate([0, 0], 10)).toEqual([0, 0])
})

const breakdown = (messages: number) => ({
  categories: [
    { name: 'System prompt', tokens: 3_800, color: 'x', kind: 'used', isDeferred: false },
    { name: 'Skills', tokens: 9_900, color: 'x', kind: 'used', isDeferred: false },
    { name: 'Messages', tokens: messages, color: 'x', kind: 'used', isDeferred: false },
    { name: 'Free space', tokens: 1_000_000 - 13_700 - 33_000 - messages, color: 'x', kind: 'free', isDeferred: false },
    { name: 'Autocompact buffer', tokens: 33_000, color: 'x', kind: 'buffer', isDeferred: false },
  ],
  totalTokens: 13_700 + messages,
  rawMaxTokens: 1_000_000,
  percentage: Math.round(((13_700 + messages) / 1_000_000) * 100),
  autoCompactThreshold: 967_000,
  skills: {
    totalSkills: 2,
    includedSkills: 2,
    tokens: 9_900,
    skillFrontmatter: [
      { name: 'brainstorming', source: 'plugin', tokens: 2_100 },
      { name: 'ponytail', source: 'plugin', tokens: 7_800 },
    ],
  },
  mcpTools: [],
  memoryFiles: [],
  agents: [],
})

test('band draws, expands a category on click, and shows the turn delta', async ($, on) => {
  let messages = 50_000
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { window: 1_000_000, breakdown: breakdown(messages) } } }) as never)
  on('session.measure', () => ({ changed: [] }))
  const measure = () => $.session.measure({ context: { window: 1_000_000 }, rateLimits: [], changed: [] } as never)

  await measure()
  messages = 62_000
  await measure()

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'oz-harness',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 30, bodyColumns: 80 } as never,
    })
    expect(await ui.find({ type: 'Text', text: /context window/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\+12k/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /ponytail/ })).toBeUndefined()

    await ui.press({ key: 'cat:Skills' })
    expect(await ui.find({ type: 'Text', text: /ponytail/ })).toBeDefined()
    await ui.press({ key: 'cat:Skills' })
    expect(await ui.find({ type: 'Text', text: /ponytail/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('fmt shows a shrinking context in units', async () => {
  expect(fmt(-780_000)).toBe('-780k')
  expect(fmt(12_000)).toBe('12k')
})

test('the fold button and /ctx hide the legend, leaving the bar', async ($, on) => {
  mock.store(on)
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { window: 1_000_000, breakdown: breakdown(50_000) } } }) as never)
  on('session.measure', () => ({ changed: [] }))
  await $.session.measure({ context: { window: 1_000_000 }, rateLimits: [], changed: [] } as never)
  const mount = () =>
    $.ui.mount({
      plugin: 'oz-harness',
      surface: 'terminal',
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 30, bodyColumns: 80 } as never,
    })

  let ui = await mount()
  expect(await ui.find({ type: 'Text', text: /messages/ })).toBeDefined()
  await ui.press({ key: 'fold' })
  expect(await ui.find({ type: 'Text', text: /messages/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /context window/ })).toBeDefined()
  await ui.unmount()

  const opened = await $.command.run({ command: 'ctx', args: 'skills' } as never)
  expect(JSON.stringify(opened)).toMatch(/内訳を開きました/)
  ui = await mount()
  expect(await ui.find({ type: 'Text', text: /ponytail/ })).toBeDefined()
  await ui.unmount()
})
