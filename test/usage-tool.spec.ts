import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { buildUsageReport, USAGE_PROMPT_REMINDER } from '../src/tools/usage.js'
import type { UsageTarget, UsageToolSource } from '../src/tools/usage.js'
import { pace } from '../src/usage/pace.js'
import type { ProviderUsage, UsageWindow } from '../src/providers/common.js'
import { accountModelId } from '../src/providers/account-preferences.js'
import { listAccounts, saveAccountSession } from '../src/auth/store.js'
import type { CodexSession } from '../src/auth/store.js'

process.env.DSH_HOME ??= mkdtempSync(join(tmpdir(), 'usage-tool-spec-'))
const plugin = await import('../src/index.js')

const H = 3_600_000
const NOW = Date.parse('2026-11-08T12:00:00Z')
const signal = new AbortController().signal

const codex: UsageTarget = { provider: 'codex', key: 'a', label: 'me@example.com' }
const claude: UsageTarget = { provider: 'claude', key: 'b', label: 'me@example.org' }
const zai: UsageTarget = { provider: 'zai', key: 'key', label: 'Z.ai' }

function window(usedPercent: number, elapsed: number): UsageWindow {
  return { kind: 'session', usedPercent, durationMs: 5 * H, resetsAt: NOW + (1 - elapsed) * 5 * H }
}

function source(targets: UsageTarget[], reads: Record<string, ProviderUsage | Error>, calls: boolean[] = []): UsageToolSource {
  return {
    targets: async () => targets,
    async read(target, refresh) {
      calls.push(refresh)
      const result = reads[target.key]!
      if (result instanceof Error) throw result
      return result
    },
  }
}

const run = (s: UsageToolSource, args: { provider?: string; refresh?: boolean } = {}) =>
  buildUsageReport({ source: s, now: () => NOW }, args, signal)

test('AC-001: returns one entry per signed-in provider with windows and ISO reset', async () => {
  const report = await run(source([codex, claude], {
    a: { supported: true, plan: 'plus', windows: [window(40, 0.5)] },
    b: { supported: true, windows: [window(10, 0.5)] },
  }))
  assert.deepEqual(report.providers.map(entry => entry.provider), ['codex', 'claude'])
  const first = report.providers[0]!.windows![0]!
  assert.equal(first.usedPercent, 40)
  assert.equal(first.leftPercent, 60)
  assert.equal(first.resetsAt, new Date(NOW + 2.5 * H).toISOString())
  assert.equal(report.providers[0]!.plan, 'plus')
})

test('AC-002: pace matches pace() and emptyAt is set only when over', async () => {
  const over = window(71, 0.28)
  const calm = window(10, 0.5)
  const report = await run(source([codex, claude], {
    a: { supported: true, windows: [over] },
    b: { supported: true, windows: [calm] },
  }))
  const overReport = report.providers[0]!.windows![0]!
  const expected = pace(over, NOW)
  assert.equal(overReport.pace, 'over')
  assert.equal(expected.state, 'over')
  if (expected.state === 'over') assert.equal(overReport.emptyAt, new Date(expected.emptyAt).toISOString())
  const calmReport = report.providers[1]!.windows![0]!
  assert.equal(calmReport.pace, 'calm')
  assert.equal(calmReport.emptyAt, undefined)
})

test('AC-003: provider filter narrows the answer and an unknown id names the valid ones', async () => {
  const s = source([codex, claude], {
    a: { supported: true, windows: [] },
    b: { supported: true, windows: [] },
  })
  const one = await run(s, { provider: 'claude' })
  assert.deepEqual(one.providers.map(entry => entry.provider), ['claude'])
  await assert.rejects(run(s, { provider: 'nope' }), /Available: codex, claude/)
})

test('AC-004: refresh is passed to the read and defaults to false', async () => {
  const calls: boolean[] = []
  const s = source([codex], { a: { supported: true, windows: [] } }, calls)
  await run(s)
  await run(s, { refresh: true })
  assert.deepEqual(calls, [false, true])
})

test('AC-005: one failing provider reports an error and the others still return', async () => {
  const report = await run(source([codex, claude], {
    a: new Error('boom'),
    b: { supported: true, windows: [window(5, 0.5)] },
  }))
  assert.equal(report.providers[0]!.error, 'boom')
  assert.equal(report.providers[1]!.windows!.length, 1)
})

test('AC-006: no accounts gives an empty list with a note, and an unsupported provider has no windows', async () => {
  const empty = await run(source([], {}))
  assert.deepEqual(empty.providers, [])
  assert.match(empty.note!, /No subscription/)
  const grok = await run(source([{ provider: 'grok', key: 'g', label: 'g@example.com' }], { g: { supported: false } }))
  assert.equal(grok.providers[0]!.windows, undefined)
  assert.match(grok.providers[0]!.note!, /no usage/)
})

test('AC-007: the report holds only the account label, never a key or token field', async () => {
  const report = await run(source([zai], {
    key: { supported: true, windows: [window(1, 0.5)] },
  }))
  const text = JSON.stringify(report)
  assert.ok(text.includes('"account":"Z.ai"'))
  assert.doesNotMatch(text, /token|secret|apiKey|"key"|tail/i)
})

test('AC-011: two accounts of one provider report separately with their routing prefixes', async () => {
  const work: UsageTarget = { provider: 'codex', key: 'work', label: 'work@example.com', modelIdPrefix: '~account:work:' }
  const personal: UsageTarget = { provider: 'codex', key: 'personal', label: 'personal@example.com', modelIdPrefix: '~account:personal:' }
  const report = await run(source([work, personal], {
    work: { supported: true, plan: 'plus', windows: [window(20, 0.5)] },
    personal: { supported: true, windows: [window(80, 0.5)] },
  }))
  assert.deepEqual(report.providers.map(entry => ({
    provider: entry.provider,
    account: entry.account,
    modelIdPrefix: entry.modelIdPrefix,
    plan: entry.plan,
    leftPercent: entry.windows![0]!.leftPercent,
  })), [
    { provider: 'codex', account: 'work@example.com', modelIdPrefix: '~account:work:', plan: 'plus', leftPercent: 80 },
    { provider: 'codex', account: 'personal@example.com', modelIdPrefix: '~account:personal:', plan: undefined, leftPercent: 20 },
  ])
})

test('AC-012: one account failure leaves the sibling account report intact', async () => {
  const work: UsageTarget = { provider: 'codex', key: 'work', label: 'work@example.com', modelIdPrefix: '~account:work:' }
  const personal: UsageTarget = { provider: 'codex', key: 'personal', label: 'personal@example.com', modelIdPrefix: '~account:personal:' }
  const report = await run(source([work, personal], {
    work: new Error('usage endpoint down'),
    personal: { supported: true, windows: [window(30, 0.5)] },
  }))
  assert.equal(report.providers[0]!.error, 'usage endpoint down')
  assert.equal(report.providers[1]!.windows![0]!.leftPercent, 70)
})

/** Mount the plugin with a tools registry and no connection, for the usage tool's real wiring. */
async function mountUsageTool(home: string): Promise<{ tool: ToolDefinition; dispose: () => Promise<void> }> {
  process.env.DSH_HOME = home
  const ctx = new Context()
  ctx.provide('llm', {
    registerAdapter: () => Object.assign(() => {}, { replace: () => {} }),
    registerConfigurableProviders: () => Object.assign(() => {}, { replace: () => {} }),
  })
  const tools = new Map<string, ToolDefinition>()
  ctx.provide('tools', {
    register: (definition: ToolDefinition) => {
      tools.set(definition.name, definition)
      return () => {}
    },
  })
  const runtime = ctx.plugin(plugin, {
    providers: ['codex'],
    codexClientVersion: '1.2.3',
    models: { codex: [{ id: 'm1', name: 'Model 1', inputModalities: ['text'] }] },
  })
  await new Promise(resolve => setTimeout(resolve, 50))
  const tool = tools.get('subscription_usage')
  if (tool === undefined) throw new Error('subscription_usage did not register')
  return { tool, dispose: () => runtime.dispose() }
}

test('AC-011: the mounted tool reports every signed-in account, not only the default one', async () => {
  const home = await mkdtemp(join(tmpdir(), 'usage-tool-accounts-'))
  const previousHome = process.env.DSH_HOME
  const previousFetch = globalThis.fetch
  const seen: string[] = []
  const resetAt = Math.floor((Date.now() + 3_600_000) / 1000)
  globalThis.fetch = async (_input, init) => {
    seen.push(new Headers(init?.headers).get('authorization') ?? '')
    return new Response(JSON.stringify({
      plan_type: 'plus',
      rate_limit: {
        primary_window: { used_percent: 25, limit_window_seconds: 18_000, reset_at: resetAt },
        secondary_window: { used_percent: 5, limit_window_seconds: 604_800, reset_at: resetAt + 604_800 },
      },
      credits: [],
    }), { status: 200 })
  }
  try {
    process.env.DSH_HOME = home
    const accounts = [
      { key: 'work@example.com', accessToken: 'token-work', accountId: 'acct-work' },
      { key: 'personal@example.com', accessToken: 'token-personal', accountId: 'acct-personal' },
    ].map(({ key, accessToken, accountId }): { key: string; session: CodexSession } => ({
      key,
      session: { accessToken, refreshToken: `${accessToken}-refresh`, expiresAt: Date.now() + 3_600_000, accountId, emailAddress: key },
    }))
    for (const { key, session } of accounts) await saveAccountSession('codex', key, session)
    const stored = await listAccounts('codex')
    const { tool, dispose } = await mountUsageTool(home)
    try {
      const output = await tool.execute({}, { signal } as never) as string
      const report = JSON.parse(output) as { providers: { provider: string; account?: string; modelIdPrefix?: string }[] }
      assert.deepEqual(report.providers.map(entry => [entry.provider, entry.account, entry.modelIdPrefix]), stored.map(({ key, session }) => [
        'codex',
        session.emailAddress,
        accountModelId(key, ''),
      ]))
      assert.deepEqual([...new Set(seen)].sort(), ['Bearer token-personal', 'Bearer token-work'])
    } finally {
      await dispose()
    }
  } finally {
    globalThis.fetch = previousFetch
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
})

test('AC-010: the prompt reminder names the tool', () => {
  assert.match(USAGE_PROMPT_REMINDER, /subscription_usage/)
})
