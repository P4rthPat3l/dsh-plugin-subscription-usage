/**
 * Account-scoped replay: opaque provider replay must follow the account and
 * model that produced it, never another pool member's request.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LlmAdapter, MessageId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, Message, RequestMessage, StreamChunk } from '@deepseek-ai/dsh-llm'
import { streamAccountWithReplay } from '../src/providers/replay.js'

class Raw extends LlmAdapter {
  seen: RequestMessage[] = []
  async listOwnModels() { return [] }
  async resolveOwnModel(provider: string, model: string) { return { provider, id: model, name: model } }
  clearAccountCatalog() {}
  async *stream(): AsyncIterable<StreamChunk> { throw new Error('default path forbidden') }
  async *streamAccount(options: GenerateOptions, account: string): AsyncIterable<StreamChunk> {
    this.seen = options.messages
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'finish', reason: { kind: 'stop' }, replayState: { response: { account } } }
  }
}

async function finishState(raw: Raw, account: string, model = 'm', messages: RequestMessage[] = []) {
  let finish: StreamChunk | undefined
  for await (const chunk of streamAccountWithReplay(raw, { provider: 'codex', model, messages }, account, model)) {
    if (chunk.type === 'finish') finish = chunk
  }
  if (finish === undefined || finish.type !== 'finish' || finish.replayState === undefined) {
    throw new Error('the adapter did not emit a replay state')
  }
  return finish.replayState
}

test('a reply reports its token accounting to the listener', async () => {
  const metered = new Raw()
  metered.streamAccount = async function* () {
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 90 } }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
  const seen: { provider: string; account: string; read: number }[] = []
  for await (const _chunk of streamAccountWithReplay(metered, { provider: 'codex', model: 'm', messages: [] }, 'a1', 'm', (provider, account, usage) => {
    seen.push({ provider, account, read: usage.cacheReadTokens ?? 0 })
  })) { /* drain the stream */ }
  assert.deepEqual(seen, [{ provider: 'codex', account: 'a1', read: 90 }])
})

test('account replay stays with the account and model that produced it', async () => {
  const raw = new Raw()
  const state = await finishState(raw, 'a')
  const history: Message[] = [{
    role: 'assistant',
    id: MessageId('reply'),
    source: { kind: 'model', provider: 'codex', model: 'm', replayState: state },
    content: [{ type: 'text', text: 'ok' }],
  }]
  const saved = structuredClone(history)

  await finishState(raw, 'a', 'm', history)
  const same = raw.seen.at(-1)
  assert.equal(same?.role, 'assistant')
  if (same?.role !== 'assistant') throw new Error('expected the assistant history message')
  assert.deepEqual(same.source.replayState, { response: { account: 'a' } }, 'the producing account keeps its state')

  await finishState(raw, 'b', 'm', history)
  const otherAccount = raw.seen.at(-1)
  assert.equal(otherAccount?.role, 'assistant')
  if (otherAccount?.role !== 'assistant') throw new Error('expected the assistant history message')
  assert.equal(otherAccount.source.replayState, undefined, 'another account must not inherit the state')

  await finishState(raw, 'a', 'other', history)
  const otherModel = raw.seen.at(-1)
  assert.equal(otherModel?.role, 'assistant')
  if (otherModel?.role !== 'assistant') throw new Error('expected the assistant history message')
  assert.equal(otherModel.source.replayState, undefined, 'another model must not inherit the state')
  assert.deepEqual(history, saved, 'the durable history is unchanged')
})
