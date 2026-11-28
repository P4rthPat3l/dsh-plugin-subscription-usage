import { test } from 'node:test'
import assert from 'node:assert/strict'
import { usageWindowsFromHeaders } from '../../src/usage/headers.js'

/** Before the fixtures' reset stamps, so they are still in the future. */
const NOW = 1_794_000_000_000

test('AC-004: Codex primary used-percent 34 with a 300-minute window parses to a 5 h session window at 34%', () => {
  const windows = usageWindowsFromHeaders('codex', new Headers({
    'x-codex-primary-used-percent': '34',
    'x-codex-primary-window-minutes': '300',
    'x-codex-primary-reset-at': '1794160602',
    'x-codex-secondary-used-percent': '100',
    'x-codex-secondary-window-minutes': '10080',
    'x-codex-secondary-reset-at': '1794373058',
  }), NOW)
  assert.deepEqual(windows, [
    { kind: 'session', usedPercent: 34, durationMs: 5 * 3_600_000, resetsAt: 1794160602_000 },
    { kind: 'weekly', usedPercent: 100, durationMs: 7 * 24 * 3_600_000, resetsAt: 1794373058_000 },
  ])
})

test('AC-005: Claude 7d utilization 0.46 parses to a weekly window at 46%', () => {
  const windows = usageWindowsFromHeaders('claude', new Headers({
    'anthropic-ratelimit-unified-5h-utilization': '0.56',
    'anthropic-ratelimit-unified-5h-reset': '1794144000',
    'anthropic-ratelimit-unified-7d-utilization': '0.46',
    'anthropic-ratelimit-unified-7d-reset': '1794542400',
  }), NOW)
  assert.equal(windows.length, 2)
  assert.equal(windows[1]?.kind, 'weekly')
  assert.ok(Math.abs((windows[1]?.usedPercent ?? 0) - 46) < 1e-9)
  assert.equal(windows[1]?.resetsAt, 1794542400_000)
  assert.equal(windows[0]?.durationMs, 5 * 3_600_000)
})

test('SEC-003: headers without usage fields produce no windows', () => {
  assert.deepEqual(usageWindowsFromHeaders('codex', new Headers({ 'x-codex-turn-state': 'opaque', 'x-codex-plan-type': 'plus' })), [])
  assert.deepEqual(usageWindowsFromHeaders('claude', new Headers({ 'anthropic-ratelimit-unified-5h-utilization': 'n/a' })), [])
})

test('BR-012: a reset header in seconds-until-reset is a delay, not an epoch stamp in 1970', () => {
  const windows = usageWindowsFromHeaders('claude', new Headers({
    'anthropic-ratelimit-unified-7d-utilization': '0.5',
    'anthropic-ratelimit-unified-7d-reset': '86400',
  }), NOW)
  assert.equal(windows[0]?.resetsAt, NOW + 86_400_000)
})

test('BR-012: a reset header in epoch milliseconds or an ISO date parses to the same instant', () => {
  const at = '2026-12-04T04:00:00Z'
  const millis = String(Date.parse(at))
  for (const reset of [at, millis]) {
    const windows = usageWindowsFromHeaders('claude', new Headers({
      'anthropic-ratelimit-unified-7d-utilization': '0.5',
      'anthropic-ratelimit-unified-7d-reset': reset,
    }), NOW)
    assert.equal(windows[0]?.resetsAt, Date.parse(at), reset)
  }
})

test('BR-012: a reset header already in the past is ignored rather than counted down', () => {
  const past = String(Math.floor(NOW / 1000) - 3600)
  const windows = usageWindowsFromHeaders('claude', new Headers({
    'anthropic-ratelimit-unified-7d-utilization': '0.5',
    'anthropic-ratelimit-unified-7d-reset': past,
  }), NOW)
  assert.equal(windows[0]?.resetsAt, undefined)
})
