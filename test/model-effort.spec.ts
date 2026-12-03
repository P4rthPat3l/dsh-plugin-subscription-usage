import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carryEffort, installEffortCarry } from '../src/client/model-effort.js'
import type { ModelEffortSelection, ModelEffortState } from '../src/client/model-effort.js'

const DEEPSEEK: ModelEffortState['groups'][number]['models'][number] = {
  id: 'deepseek-v4.1-flash',
  reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'max' }], defaultEffort: 'medium' },
}
const SOL: ModelEffortState['groups'][number]['models'][number] = {
  id: 'gpt-6.1-sol',
  reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }, { id: 'max' }], defaultEffort: 'low' },
}
const LIMITED: ModelEffortState['groups'][number]['models'][number] = {
  id: 'claude-limited',
  reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }], defaultEffort: 'low' },
}
const PLAIN = { id: 'no-reasoning' } as const

function state(over: Partial<ModelEffortState> = {}): ModelEffortState {
  return {
    current: { provider: 'ollama', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' },
    groups: [
      { id: 'ollama', models: [DEEPSEEK] },
      { id: 'codex', models: [SOL, LIMITED, PLAIN] },
    ],
    ...over,
  }
}

test('a model switch keeps the session effort when the new model advertises it', () => {
  assert.deepEqual(carryEffort(state(), { provider: 'codex', model: 'gpt-6.1-sol' }), {
    provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'max',
  })
})

test('the /model popup default for the new model does not win over the carried effort', () => {
  assert.deepEqual(carryEffort(state(), { provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'low' }), {
    provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'max',
  })
})

test('an untouched switch uses the default the session was running at', () => {
  const untouched = state({ current: { provider: 'ollama', model: 'deepseek-v4.1-flash' } })
  assert.deepEqual(carryEffort(untouched, { provider: 'codex', model: 'gpt-6.1-sol' }), {
    provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'medium',
  })
})

test('a target that does not offer the level keeps its own default', () => {
  assert.deepEqual(carryEffort(state(), { provider: 'codex', model: 'claude-limited' }), {
    provider: 'codex', model: 'claude-limited',
  })
})

test('an explicit level for the new model is not overridden', () => {
  assert.deepEqual(carryEffort(state(), { provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'high' }), {
    provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'high',
  })
})

test('an effort edit on the same model passes through', () => {
  assert.deepEqual(
    carryEffort(state(), { provider: 'ollama', model: 'deepseek-v4.1-flash', reasoningEffort: 'low' }),
    { provider: 'ollama', model: 'deepseek-v4.1-flash', reasoningEffort: 'low' },
  )
  assert.deepEqual(
    carryEffort(state(), { provider: 'ollama', model: 'deepseek-v4.1-flash' }),
    { provider: 'ollama', model: 'deepseek-v4.1-flash' },
  )
})

test('a target without reasoning levels, or no current selection, is left alone', () => {
  assert.deepEqual(carryEffort(state(), { provider: 'codex', model: 'no-reasoning' }), {
    provider: 'codex', model: 'no-reasoning',
  })
  assert.deepEqual(carryEffort(state({ current: null }), { provider: 'codex', model: 'gpt-6.1-sol' }), {
    provider: 'codex', model: 'gpt-6.1-sol',
  })
})

class FakeDirectory {
  readonly selections: ModelEffortSelection[] = []
  constructor(private readonly current: ModelEffortState) {}
  get store(): { getSnapshot(): ModelEffortState } {
    return { getSnapshot: () => this.current }
  }
  async select(selection: ModelEffortSelection): Promise<unknown> {
    this.selections.push(selection)
    return { ok: true }
  }
}

class FakeService {
  constructor(private readonly stateOf: (sessionId: string) => ModelEffortState) {}
  directoryFor(sessionId: string): FakeDirectory {
    return new FakeDirectory(this.stateOf(sessionId))
  }
}

test('the installer carries each session directory\'s own effort and restores on dispose', async () => {
  const service = new FakeService(sessionId => sessionId === 'session-2'
    ? state({ current: { provider: 'codex', model: 'claude-limited', reasoningEffort: 'high' } })
    : state())
  const dispose = installEffortCarry(service)
  try {
    const first = service.directoryFor('session-1')
    await first.select({ provider: 'codex', model: 'gpt-6.1-sol' })
    assert.deepEqual(first.selections, [{ provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'max' }])

    const second = service.directoryFor('session-2')
    await second.select({ provider: 'codex', model: 'gpt-6.1-sol' })
    assert.deepEqual(second.selections, [{ provider: 'codex', model: 'gpt-6.1-sol', reasoningEffort: 'high' }])
  } finally {
    dispose()
  }

  const third = service.directoryFor('session-3')
  await third.select({ provider: 'codex', model: 'gpt-6.1-sol' })
  assert.deepEqual(third.selections, [{ provider: 'codex', model: 'gpt-6.1-sol' }], 'the original select is back')
})
