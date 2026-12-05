import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageId } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { ClaudeAdapter } from '../src/providers/claude.js'
import { AccountTokenManager } from '../src/providers/accounts.js'
import type { ClaudeSession } from '../src/auth/store.js'
import { WarmManager } from '../src/warming/controller.js'
import { inspectWarmBody, prepareWarmBody } from '../src/warming/body.js'
import type { WarmResult } from '../src/warming/types.js'

interface FakeTimer {
  fn: () => void
  at: number
  unref(): void
}

async function tick(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
}

function harness(warm: WarmResult, options: { resultAt?: WarmResult[] } = {}) {
  let now = 1_700_000_000_000
  const timers = new Set<FakeTimer>()
  const calls: string[] = []
  const results = options.resultAt ?? []
  const filePath = join(tmpdir(), 'dsh-warm-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json')
  const manager = new WarmManager({
    filePath,
    defaultMinutes: 120,
    maxMinutes: 300,
    isEligible: () => true,
    accountCount: async () => 1,
    warm: async (_body, _account, _signal) => {
      calls.push('warm')
      return results.length > 0 ? results.shift()! : warm
    },
    now: () => now,
    setTimer: ((fn: () => void, ms: number) => {
      const timer: FakeTimer = { fn, at: now + ms, unref() {} }
      timers.add(timer)
      return timer as unknown as NodeJS.Timeout
    }) as typeof setTimeout,
    clearTimer: ((timer: NodeJS.Timeout) => {
      timers.delete(timer as unknown as FakeTimer)
    }) as typeof clearTimeout,
  })
  const advance = async (ms: number): Promise<void> => {
    now += ms
    for (const timer of [...timers].sort((left, right) => left.at - right.at)) {
      if (timer.at > now) continue
      timers.delete(timer)
      timer.fn()
    }
    await tick()
  }
  const body = JSON.stringify({
    model: 'claude-opus-5-5',
    max_tokens: 1024,
    stream: true,
    system: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi', cache_control: { type: 'ephemeral', ttl: '1h' } }] }],
  })
  return {
    manager,
    filePath,
    calls,
    advance,
    capture(sessionId = 's', ttl: '1h' | '5m' = '1h'): void {
      manager.capture({ sessionId, account: 'acct', model: 'claude-opus-5-5', ttl, body, at: now })
    },
  }
}

test('prepareWarmBody preserves the cache prefix and removes output', () => {
  const body = {
    model: 'claude-opus-5-5',
    max_tokens: 1024,
    stream: true,
    thinking: undefined,
    system: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi', cache_control: { type: 'ephemeral', ttl: '1h' } }] }],
  }
  delete (body as { thinking?: unknown }).thinking
  const prepared = prepareWarmBody(JSON.stringify(body))
  assert.equal(prepared.ok, true)
  if (!prepared.ok) return
  const parsed = JSON.parse(prepared.body) as Record<string, unknown>
  assert.equal(parsed.stream, false)
  assert.equal(parsed.max_tokens, 0)
  assert.deepEqual(parsed.system, body.system)
  assert.deepEqual(parsed.messages, body.messages)
})

test('inspectWarmBody rejects the shapes the pre-warm endpoint cannot send', () => {
  const base = {
    model: 'm',
    max_tokens: 10,
    stream: true,
    system: [{ type: 'text', text: 'x', cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi', cache_control: { type: 'ephemeral' } }] }],
  }
  assert.equal(inspectWarmBody(JSON.stringify(base), '5m').supported, false)
  assert.equal(inspectWarmBody(JSON.stringify({ ...base, thinking: { type: 'enabled' } }), '1h').supported, false)
  assert.equal(inspectWarmBody(JSON.stringify({ ...base, thinking: { type: 'adaptive' } }), '1h').supported, true)
  assert.equal(inspectWarmBody(JSON.stringify({ ...base, tool_choice: { type: 'any' } }), '1h').supported, false)
  assert.equal(inspectWarmBody(JSON.stringify({ ...base, output_config: { format: {} } }), '1h').supported, false)
  const image = JSON.stringify({ ...base, messages: [{ role: 'user', content: [{ type: 'image', source: {} }] }] })
  assert.equal(inspectWarmBody(image, '1h').supported, false)
  assert.equal(inspectWarmBody(JSON.stringify(base), '1h').supported, true)
})

test('warm manager schedules at 90% of the TTL and expires at the window', async () => {
  const h = harness({ kind: 'hit', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1000, cacheWriteTokens: 0 } })
  try {
    h.capture()
    const started = await h.manager.set('s', 120)
    assert.equal(started.enabled, true)
    assert.equal(started.minutes, 120)
    assert.equal(started.visible, true)
    await tick()
    const first = await h.manager.status('s')
    assert.equal(first.state, 'warming')
    assert.equal(first.pings, 1)
    assert.equal(first.readTokens, 1000)
    assert.equal(h.calls.length, 1)
    await h.advance(54 * 60_000)
    const second = await h.manager.status('s')
    assert.equal(second.pings, 2)
    await h.advance(54 * 60_000)
    const third = await h.manager.status('s')
    assert.equal(third.pings, 3)
    assert.equal(third.state, 'expired')
    assert.equal(h.calls.length, 3)
  } finally {
    h.manager.dispose()
    await rm(h.filePath, { force: true }).catch(() => undefined)
  }
})

test('a miss stops the session instead of rebuilding the cache', async () => {
  const h = harness({ kind: 'miss', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1000 } })
  try {
    h.capture()
    await h.manager.set('s', 120)
    await tick()
    const status = await h.manager.status('s')
    assert.equal(status.state, 'miss')
    assert.equal(status.misses, 1)
    assert.equal(h.calls.length, 1)
    await h.advance(120 * 60_000)
    assert.equal(h.calls.length, 1)
  } finally {
    h.manager.dispose()
  }
})

test('the state file keeps intent across a restart', async () => {
  const h = harness({ kind: 'hit', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1000, cacheWriteTokens: 0 } })
  try {
    h.capture()
    await h.manager.set('s', 120)
    h.manager.dispose()
    const again = new WarmManager({
      filePath: h.filePath,
      defaultMinutes: 120,
      maxMinutes: 300,
      isEligible: () => true,
      warm: async () => ({ kind: 'hit', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1, cacheWriteTokens: 0 } }),
      now: () => 1_700_000_000_000 + 60_000,
    })
    const status = await again.status('s')
    assert.equal(status.enabled, true)
    assert.equal(status.state, 'armed')
    again.dispose()
    await rm(h.filePath, { force: true }).catch(() => undefined)
  } finally {
    h.manager.dispose()
  }
})

const session: ClaudeSession = { accessToken: 'at', refreshToken: 'rt', expiresAt: Date.now() + 3_600_000, scopes: 'scope' }

function tokens(): AccountTokenManager<ClaudeSession> {
  return new AccountTokenManager<ClaudeSession>({
    provider: 'claude',
    displayName: 'Test',
    makeOptions: () => ({ preemptMs: 0, refresh: s => Promise.resolve(s), isPermanent: () => false }),
    io: {
      list: () => Promise.resolve([{ key: 'acct', session }]),
      get: () => Promise.resolve(session),
      save: () => Promise.resolve(),
      remove: () => Promise.resolve(),
    },
  })
}

function adapter(onRequestBody?: (request: { sessionId: string; account: string; model: string; ttl: '1h'; body: string; at: number }) => void): ClaudeAdapter {
  return new ClaudeAdapter({
    models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }],
    streamIdleTimeoutMs: 1000,
    tokens: tokens(),
    discovery: false,
    resolveCliVersion: async () => '2.1.999',
    promptCacheTtl: '1h',
    ...onRequestBody === undefined ? {} : { onRequestBody },
  })
}

function capture(respond: (call: number) => { status: number; body: string }) {
  const calls: { body: Record<string, unknown>; accept: string; beta: string }[] = []
  const original = globalThis.fetch
  let index = 0
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers as HeadersInit)
    calls.push({ body: JSON.parse(String(init?.body)) as Record<string, unknown>, accept: headers.get('accept') ?? '', beta: headers.get('anthropic-beta') ?? '' })
    const next = respond(index++)
    return new Response(next.body, { status: next.status, headers: { 'content-type': 'application/json' } })
  }) as typeof globalThis.fetch
  return { calls, restore: () => { globalThis.fetch = original } }
}

function requestBody(): string {
  return JSON.stringify({
    model: 'claude-opus-5-5',
    max_tokens: 1024,
    stream: true,
    system: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi', cache_control: { type: 'ephemeral', ttl: '1h' } }] }],
  })
}

test('Claude prewarm sends the captured body without output and reports a hit', async () => {
  const fake = capture(() => ({ status: 200, body: JSON.stringify({ usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 } }) }))
  try {
    const result = await adapter().prewarm(requestBody(), 'acct', new AbortController().signal)
    assert.equal(result.kind, 'hit')
    assert.equal(result.kind === 'hit' ? result.usage.cacheReadTokens : 0, 1000)
    assert.equal(fake.calls.length, 1)
    assert.equal(fake.calls[0].body.stream, false)
    assert.equal(fake.calls[0].body.max_tokens, 0)
    assert.equal(fake.calls[0].accept, 'application/json')
    assert.ok(fake.calls[0].beta.includes('extended-cache-ttl'))
  } finally {
    fake.restore()
  }
})

test('Claude prewarm reports a cache miss', async () => {
  const fake = capture(() => ({ status: 200, body: JSON.stringify({ usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 900 } }) }))
  try {
    const result = await adapter().prewarm(requestBody(), 'acct', new AbortController().signal)
    assert.equal(result.kind, 'miss')
  } finally {
    fake.restore()
  }
})

test('Claude prewarm refuses a thinking body before the wire', async () => {
  const fake = capture(() => ({ status: 200, body: '{}' }))
  try {
    const body = JSON.parse(requestBody()) as Record<string, unknown>
    body.thinking = { type: 'enabled' }
    const result = await adapter().prewarm(JSON.stringify(body), 'acct', new AbortController().signal)
    assert.equal(result.kind, 'unsupported')
    assert.equal(fake.calls.length, 0)
  } finally {
    fake.restore()
  }
})

test('Claude adapter captures the one-hour body with the serving account', async () => {
  let captured: { sessionId: string; account: string; model: string; ttl: '1h'; body: string } | undefined
  const fake = capture(() => ({ status: 400, body: JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'stop here' } }) }))
  try {
    const options: GenerateOptions = {
      provider: 'claude',
      model: 'claude-opus-5-5',
      system: 'be brief',
      messages: [{ id: MessageId('m'), role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }],
      maxTokens: 1000,
      sessionId: 'session-1' as NonNullable<GenerateOptions['sessionId']>,
    }
    await assert.rejects(async () => {
      for await (const _chunk of adapter(request => { captured = request }).stream(options)) { /* drain */ }
    })
    assert.equal(captured?.account, 'acct')
    assert.equal(captured?.sessionId, 'session-1')
    assert.equal(captured?.ttl, '1h')
    const body = JSON.parse(captured?.body ?? '{}') as Record<string, unknown>
    assert.equal(body.stream, true)
    assert.ok(JSON.stringify(body).includes('"ttl":"1h"'))
  } finally {
    fake.restore()
  }
})
