/**
 * Startup cleanup for the provider removed in 0.7.0: a stored Antigravity
 * session and its cached model list must not survive the upgrade, because the
 * refresh token would keep talking to a service that prohibits third-party
 * clients.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createFakeConnection } from './fake-connection.js'

const home = mkdtempSync(join(tmpdir(), 'removed-provider-'))
process.env.DSH_HOME = home
const plugin = await import('../src/index.js')

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function untilGone(path: string): Promise<string> {
  let text = readFileSync(path, 'utf8')
  for (let i = 0; i < 200 && text.includes('antigravity'); i++) {
    await pause(5)
    text = readFileSync(path, 'utf8')
  }
  return text
}

test('plugin startup deletes a removed provider session and cached catalog', async () => {
  mkdirSync(join(home, 'plugins', 'subscriptions'), { recursive: true })
  const authPath = join(home, 'plugins', 'subscriptions', 'auth.json')
  const modelsPath = join(home, 'plugins', 'subscriptions', 'models.json')
  writeFileSync(authPath, JSON.stringify({
    codex: { default: 'c', accounts: { c: { accessToken: 'at', refreshToken: 'rt', expiresAt: Date.now() + 3600_000, accountId: 'c' } } },
    antigravity: { default: 'gone', accounts: { gone: { accessToken: 'ga', refreshToken: 'gr', expiresAt: Date.now() + 3600_000, projectId: 'p' } } },
  }))
  writeFileSync(modelsPath, JSON.stringify({
    codex: { at: 1, models: [{ id: 'c', name: 'C' }] },
    antigravity: { at: 2, models: [{ id: 'g', name: 'G' }] },
    accounts: { antigravity: { gone: { at: 3, models: [{ id: 'g', name: 'G' }] } } },
  }))
  const ctx = new Context()
  ctx.provide('llm', {
    registerAdapter: () => Object.assign(() => {}, { replace: () => {} }),
    registerConfigurableProviders: () => Object.assign(() => {}, { replace: () => {} }),
  })
  ctx.provide('connection', createFakeConnection().connection)
  const runtime = ctx.plugin(plugin, { providers: ['codex'] })
  try {
    const auth = JSON.parse(await untilGone(authPath)) as Record<string, unknown>
    const models = JSON.parse(await untilGone(modelsPath)) as Record<string, unknown> & { accounts?: Record<string, unknown> }
    assert.equal(Object.hasOwn(auth, 'antigravity'), false)
    assert.equal((auth.codex as { accounts: Record<string, { accessToken: string }> }).accounts.c.accessToken, 'at', 'other providers keep their session')
    assert.equal(Object.hasOwn(models, 'antigravity'), false)
    assert.equal(Object.hasOwn(models.accounts ?? {}, 'antigravity'), false)
    assert.deepEqual(models.codex, { at: 1, models: [{ id: 'c', name: 'C' }] })
  } finally {
    await runtime.dispose()
    rmSync(home, { recursive: true, force: true })
  }
})
