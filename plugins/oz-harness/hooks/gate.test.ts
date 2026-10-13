import { expect, test } from 'claude-code/testing'

import { classify, reviewFor } from './gate'

test('classify finds commit/push at the start of a segment only', async () => {
  expect(classify('git commit -m "x"')).toEqual(['commit'])
  expect(classify('git -C ../repo push origin main')).toEqual(['push'])
  expect(classify('git add . && git commit -m x && git push')).toEqual(['commit', 'push'])
  expect(classify('git commit-tree abc')).toEqual([])
  expect(classify('echo "git push"')).toEqual([])
  expect(classify('git status')).toEqual([])
})

test('reviewFor maps review skills to gates', async () => {
  expect(reviewFor('code-review')).toBe('commit')
  expect(reviewFor('code-review:code-review')).toBe('commit')
  expect(reviewFor('review')).toBe('commit')
  expect(reviewFor('security-review')).toBe('push')
  expect(reviewFor('requesting-code-review')).toBe(null)
})

test('commit is denied until code-review ran, then the flag resets', async ($, on) => {
  on('tool.call', ($, e) => ({ result: {} as never, text: 'ok' }))

  const first = await $.tool.call({ tool: 'Bash', command: 'git commit -m x' })
  expect(first.deny).toMatch(/code-review/)

  await $.tool.call({ tool: 'Skill', skill: 'code-review' })
  const second = await $.tool.call({ tool: 'Bash', command: 'git commit -m x' })
  expect(second.deny).toBeUndefined()

  const third = await $.tool.call({ tool: 'Bash', command: 'git commit -m y' })
  expect(third.deny).toMatch(/code-review/)

  const push = await $.tool.call({ tool: 'Bash', command: 'git push' })
  expect(push.deny).toMatch(/security-review/)
})

test('reviewGate=false lets everything through', { options: { reviewGate: false } }, async ($, on) => {
  on('tool.call', ($, e) => ({ result: {} as never, text: 'ok' }))
  const ran = await $.tool.call({ tool: 'Bash', command: 'git push' })
  expect(ran.deny).toBeUndefined()
})
