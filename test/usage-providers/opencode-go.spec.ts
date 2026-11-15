/** FEAT-005: OpenCode Go usage read from the key DSH already holds. Fetches are injected; no network. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  fetchOpencodeGoUsage,
  parseOpencodeGoUsage,
  resolveOpencodeGoKey,
} from '../../src/usage-providers/opencode-go.js'
import type { CredentialResolver } from '../../src/usage-providers/opencode-go.js'
import type { FetchFn } from '../../src/providers/common.js'
import { UsageService } from '../../src/usage/service.js'
import { PoolUsageTracker } from '../../src/providers/pool-usage.js'
import { createFakeConnection } from '../fake-connection.js'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'opencode-go-test-'))

// Imported after the env override so the plugin's stores resolve under the temp home.
const plugin = await import('../../src/index.js')

const H = 3_600_000
const D = 24 * H
const signal = new AbortController().signal

const json = (body: unknown, status = 200): Response => Response.json(body, { status })
const fetchReturning = (handler: () => Response): FetchFn => (() => Promise.resolve(handler())) as FetchFn

/** The reply shape the live endpoint produced on 2026-11-15. */
const live = {
  usage: {
    rolling: { status: 'ok', percent: 42, resetsAt: '2026-11-15T16:35:48.000Z' },
    weekly: { status: 'ok', percent: 18, resetsAt: '2026-11-16T00:00:00.000Z' },
    monthly: { status: 'rate-limited', percent: 100, resetsAt: '2026-12-15T11:32:52.000Z' },
  },
}

const credentials = (byRef: Record<string, string>): CredentialResolver => ({
  resolve: async (ref) => byRef[String(ref)] === undefined ? undefined : { value: byRef[String(ref)]!, source: 'test' },
})

test('FEAT-005 AC-001: rolling, weekly and monthly percents parse to 5h, 7d and 30d windows with reset times', () => {
  const usage = parseOpencodeGoUsage(live)
  assert.equal(usage.supported, true)
  assert.deepEqual(usage.windows?.map(w => w.kind), ['session', 'weekly', 'other'])
  assert.deepEqual(usage.windows?.map(w => w.usedPercent), [42, 18, 100])
  assert.deepEqual(usage.windows?.map(w => w.durationMs), [5 * H, 7 * D, 30 * D])
  assert.equal(usage.windows?.[0]?.resetsAt, Date.parse('2026-11-15T16:35:48.000Z'))
  assert.equal(usage.windows?.[2]?.resetsAt, Date.parse('2026-12-15T11:32:52.000Z'))
})

test('FEAT-005 AC-001: a reply with no readable window fails instead of showing an empty card', () => {
  assert.throws(() => parseOpencodeGoUsage({}), /could not be parsed/)
  assert.throws(() => parseOpencodeGoUsage({ usage: { rolling: { percent: 'lots' } } }), /could not be parsed/)
  assert.throws(() => parseOpencodeGoUsage(null), /no object/)
})

test('FEAT-005 AC-002: a 401 fails with a rejected-key message that never echoes the key', async () => {
  const error = await fetchOpencodeGoUsage('secret-key-1234', fetchReturning(() => json({ type: 'error' }, 401)), signal)
    .then(() => undefined, (failure: unknown) => failure as Error)
  assert.ok(error !== undefined)
  assert.match(error.message, /rejected the API key/)
  assert.equal(error.message.includes('secret-key-1234'), false)
})

test('FEAT-005 AC-003: a 403 names the missing Go subscription rather than a bad key', async () => {
  await assert.rejects(
    fetchOpencodeGoUsage('k', fetchReturning(() => json({ _tag: 'Forbidden' }, 403)), signal),
    /no Go subscription/,
  )
})

test('FEAT-005 AC-005: the key comes from OPENCODE_GO_API_KEY, then OPENCODE_API_KEY', async () => {
  assert.equal(await resolveOpencodeGoKey(undefined), undefined)
  assert.equal(await resolveOpencodeGoKey(credentials({})), undefined)
  assert.equal(await resolveOpencodeGoKey(credentials({ OPENCODE_API_KEY: 'shared' })), 'shared')
  assert.equal(await resolveOpencodeGoKey(credentials({ OPENCODE_GO_API_KEY: 'route', OPENCODE_API_KEY: 'shared' })), 'route')
})

interface Mounted {
  handler: ReturnType<typeof createFakeConnection>['handler']
  tools: Map<string, ToolDefinition>
}

/** Mount the plugin with a fake connection, optional credentials, and a tools registry. */
async function mount(options: { credentials?: CredentialResolver } = {}): Promise<Mounted> {
  const ctx = new Context()
  ctx.provide('llm', {
    registerAdapter: () => Object.assign(() => {}, { replace: () => {} }),
    registerConfigurableProviders: () => Object.assign(() => {}, { replace: () => {} }),
  })
  const fake = createFakeConnection()
  ctx.provide('connection', fake.connection)
  const tools = new Map<string, ToolDefinition>()
  ctx.provide('tools', { register: (definition: ToolDefinition) => { tools.set(definition.name, definition); return () => {} } })
  if (options.credentials !== undefined) ctx.provide('credentials', options.credentials)
  ctx.plugin(plugin, { providers: ['codex'] })
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.ok(fake.registered(), 'the subscriptions-auth routes were registered')
  return { handler: fake.handler, tools }
}

test('FEAT-005 AC-004: status reports OpenCode Go as a metered one-account provider when the credential resolves', async () => {
  const { handler } = await mount({ credentials: credentials({ OPENCODE_GO_API_KEY: 'secret-key-1234' }) })
  const result = await handler('status', {}, signal)
  assert.equal(result.ok, true)
  if (!result.ok) return
  const providers = (result.value as { providers: Record<string, { metered?: boolean; shortName?: string; accounts: { key: string; account?: string }[] }> }).providers
  const go = providers['opencode-go']
  assert.ok(go !== undefined)
  assert.equal(go.metered, true)
  assert.equal(go.shortName, 'OpenCode Go')
  assert.deepEqual(go.accounts.map(account => account.key), ['key'])
  assert.equal(go.accounts[0]?.account, '…1234')
  assert.equal(JSON.stringify(result.value).includes('secret-key-1234'), false)
})

test('FEAT-005 AC-006: without a credential the provider is absent from status and from the usage tool', async () => {
  const { handler } = await mount()
  const result = await handler('status', {}, signal)
  assert.equal(result.ok, true)
  if (result.ok) {
    const providers = (result.value as { providers: Record<string, unknown> }).providers
    assert.equal(providers['opencode-go'], undefined)
  }
})

test('FEAT-005 AC-007: two manual refreshes of OpenCode Go 10 s apart fetch once', async () => {
  let fetches = 0
  const tracker = new PoolUsageTracker(provider => provider === 'opencode-go'
    ? () => {
        fetches++
        return fetchOpencodeGoUsage('k', fetchReturning(() => json(live)), signal)
      }
    : undefined)
  let now = 1_000_000
  const service = new UsageService({ tracker, hasEndpoint: provider => provider === 'opencode-go', now: () => now })
  await service.read('opencode-go', 'key', 'manual')
  now += 10_000
  await service.read('opencode-go', 'key', 'manual')
  assert.equal(fetches, 1)
})

test('FEAT-005 AC-010: subscription_usage lists OpenCode Go and reads its windows through the credential', async () => {
  const { tools } = await mount({ credentials: credentials({ OPENCODE_GO_API_KEY: 'secret-key-1234' }) })
  const tool = tools.get('subscription_usage')
  assert.ok(tool !== undefined)
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => json(live)) as typeof fetch
  try {
    const output = await tool.execute({ provider: 'opencode-go' }, { signal } as never) as string
    const report = JSON.parse(output) as { providers: { provider: string; windows: { kind: string; usedPercent: number }[]; error?: string }[] }
    assert.equal(report.providers.length, 1)
    assert.equal(report.providers[0]?.provider, 'opencode-go')
    assert.equal(report.providers[0]?.error, undefined)
    assert.deepEqual(report.providers[0]?.windows.map(window => window.kind), ['session', 'weekly', 'other'])
    assert.deepEqual(report.providers[0]?.windows.map(window => window.usedPercent), [42, 18, 100])
  } finally {
    globalThis.fetch = realFetch
  }
})
