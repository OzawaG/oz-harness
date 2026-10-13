import { expect, test } from 'claude-code/testing'

test('prompt.compose appends the conventions section', async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  const r = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)
  expect(r.sections.at(-1)?.id).toBe('oz-harness:conventions')
  expect(r.sections.at(-1)?.text).toMatch(/AskUserQuestion/)
})

test('Stop blocks a turn ending on a prose question, once', async ($, on) => {
  on('classic.Stop', () => ({}))
  const asked = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'どちらにしますか？' })
  expect(asked.block).toMatch(/AskUserQuestion/)

  const retried = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'どちらにしますか？' })
  expect(retried.block).toBeUndefined()

  const done = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: '完了しました。' })
  expect(done.block).toBeUndefined()
})
