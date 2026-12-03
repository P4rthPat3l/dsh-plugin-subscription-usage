import test from 'node:test'
import assert from 'node:assert/strict'
import { ResetRedemption } from '../src/providers/reset-redemption.js'
import { consumeCodexResetCredit } from '../src/providers/codex.js'
import type { ProviderUsage, ResetConsumeOutcome } from '../src/providers/common.js'

function usage(percent = 90): ProviderUsage {
  return { supported: true, windows: [{ kind: 'weekly', usedPercent: percent, resetsAt: Date.now() + 60000 }], resetCredits: [{ id: 'later', expiresAt: Date.now() + 60000 }, { id: 'first', expiresAt: Date.now() + 30000 }] }
}
const signal = new AbortController().signal

test('prepare allows calm usage and selects the earliest expiry', async () => {
  let snapshot = usage(3)
  const calls: string[] = []
  const service = new ResetRedemption(async () => snapshot, async (_, id) => { calls.push(id); return 'reset' }, () => {})
  const confirmation = await service.prepare('a', signal)
  assert.equal(confirmation.creditExpiresAt, snapshot.resetCredits?.[1]?.expiresAt)
  assert.equal(await service.redeem('a', confirmation.ticket, signal), 'reset')
  assert.deepEqual(calls, ['first'])
  await assert.rejects(service.redeem('a', confirmation.ticket, signal), /expired/)
  snapshot = { supported: true }
  await assert.rejects(service.prepare('a', signal), /No available reset credit/)
  snapshot = { supported: true, resetCreditsError: 'HTTP 403' }
  await assert.rejects(service.prepare('a', signal), /could not be verified/)
})

test('prepare binds the ticket to the account and rechecks the selected credit', async () => {
  let snapshot = usage()
  let calls = 0
  const service = new ResetRedemption(async () => snapshot, async () => { calls += 1; return 'reset' }, () => {})
  const wrongAccount = await service.prepare('a', signal)
  await assert.rejects(service.redeem('b', wrongAccount.ticket, signal), /expired/)
  const confirmation = await service.prepare('a', signal)
  snapshot.resetCredits = []
  await assert.rejects(service.redeem('a', confirmation.ticket, signal), /no longer available/)
  assert.equal(calls, 0)
})

test('known refusals return the outcome and keep the account usable', async () => {
  let outcome: ResetConsumeOutcome = 'nothing_to_reset'
  let calls = 0
  let invalidations = 0
  const service = new ResetRedemption(async () => usage(), async () => { calls += 1; return outcome }, () => { invalidations += 1 })
  const first = await service.prepare('a', signal)
  assert.equal(await service.redeem('a', first.ticket, signal), 'nothing_to_reset')
  assert.equal(invalidations, 1)
  outcome = 'no_credit'
  const second = await service.prepare('a', signal)
  assert.equal(await service.redeem('a', second.ticket, signal), 'no_credit')
  assert.equal(calls, 2)
  assert.equal(invalidations, 2)
})

test('transport failures stay unconfirmed and park the account', async () => {
  let calls = 0
  const service = new ResetRedemption(async () => usage(), async () => { calls += 1; throw new Error('timeout') }, () => {})
  const confirmation = await service.prepare('a', signal)
  await assert.rejects(service.redeem('a', confirmation.ticket, signal), /could not be confirmed/)
  await assert.rejects(service.prepare('a', signal), /uncertain/)
  assert.equal(calls, 1)
})

test('expired confirmation and removed credit never submit a reset', async t => {
  let snapshot = usage()
  let calls = 0
  const service = new ResetRedemption(async () => snapshot, async () => { calls += 1; return 'reset' }, () => {})
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  snapshot = usage()
  const expired = await service.prepare('a', signal)
  t.mock.timers.tick(60_001)
  await assert.rejects(service.redeem('a', expired.ticket, signal), /expired/)
  snapshot = usage()
  const removed = await service.prepare('a', signal)
  snapshot.resetCredits = []
  await assert.rejects(service.redeem('a', removed.ticket, signal), /no longer available/)
  assert.equal(calls, 0)
})

test('in-flight redemption blocks another confirmation and invalidates usage once', async () => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let invalidations = 0
  let calls = 0
  const service = new ResetRedemption(async () => usage(), async () => { calls += 1; await pending; return 'reset' }, () => { invalidations++ })
  const confirmation = await service.prepare('a', signal)
  const redemption = service.redeem('a', confirmation.ticket, signal)
  await assert.rejects(service.prepare('a', signal), /pending/)
  await assert.rejects(service.redeem('a', confirmation.ticket, signal), /expired/)
  release()
  assert.equal(await redemption, 'reset')
  assert.equal(calls, 1)
  assert.equal(invalidations, 1)
})

test('unexpected consume responses are not silently accepted or retried', async () => {
  let calls = 0
  await assert.rejects(consumeCodexResetCredit({ accessToken: 'fake', refreshToken: 'fake', accountId: 'a', expiresAt: 0 }, 'credit', 'request', async () => {
    calls++
    return new Response(JSON.stringify({ code: 'unknown' }), { status: 200 })
  }, signal), /unexpected response/)
  assert.equal(calls, 1)
})

test('consume maps the backend reset outcomes', async () => {
  for (const code of ['nothing_to_reset', 'no_credit', 'already_redeemed'] as const) {
    const outcome = await consumeCodexResetCredit({ accessToken: 'fake', refreshToken: 'fake', accountId: 'a', expiresAt: 0 }, 'credit', 'request', async () => {
      return new Response(JSON.stringify({ code }), { status: 200 })
    }, signal)
    assert.equal(outcome, code)
  }
})

test('consume request is single POST with explicit credit and request IDs', async () => {
  let calls = 0
  const outcome = await consumeCodexResetCredit({ accessToken: 'fake', refreshToken: 'fake', accountId: 'a', expiresAt: 0 }, 'credit', 'request', async (url, init) => {
    calls++
    assert.ok(String(url).endsWith('/rate-limit-reset-credits/consume'))
    assert.equal(init?.method, 'POST')
    assert.deepEqual(JSON.parse(String(init?.body)), { credit_id: 'credit', redeem_request_id: 'request' })
    return new Response(JSON.stringify({ code: 'reset' }), { status: 200 })
  }, signal)
  assert.equal(outcome, 'reset')
  assert.equal(calls, 1)
})
