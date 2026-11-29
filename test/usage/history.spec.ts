/**
 * Usage history: which snapshots are stored, what a stored line carries, how
 * corrupt and old files are handled, and the hourly series the panel draws.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { ProviderUsage, UsageWindow } from '../../src/providers/common.js'
import { UsageHistory } from '../../src/usage/history.js'
import type { HistoryPoint, HistoryRange, HistoryStats } from '../../src/usage/history.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const AT = Date.parse('2026-11-28T12:00:00Z')

/** A store in a fresh temp dir with a clock the test moves. */
async function storeIn(): Promise<{ store: UsageHistory; dir: string; clock: { now: number } }> {
  const dir = await mkdtemp(join(tmpdir(), 'usage-history-'))
  const clock = { now: AT }
  return { store: new UsageHistory(dir, () => clock.now), dir, clock }
}

/** One snapshot carrying one window. */
const snapshot = (kind: UsageWindow['kind'], usedPercent: number, extra: Partial<UsageWindow> = {}): ProviderUsage => ({
  supported: true,
  windows: [{ kind, usedPercent, ...extra }],
})

/** Every line of every day file in the store. */
async function storedLines(dir: string): Promise<Record<string, unknown>[]> {
  const directory = join(dir, 'usage-history')
  const names = (await readdir(directory).catch(() => [] as string[])).filter(name => name.endsWith('.ndjson'))
  const lines: Record<string, unknown>[] = []
  for (const name of names) {
    for (const line of (await readFile(join(directory, name), 'utf8')).split('\n')) {
      if (line !== '') lines.push(JSON.parse(line) as Record<string, unknown>)
    }
  }
  return lines
}

const dayName = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** One query against the default codex account. */
const query = (range: HistoryRange = '24h', offsetMinutes = 0) => ({ provider: 'codex', account: 'a1', window: 'session' as const, range, offsetMinutes })

const pointsOf = async (store: UsageHistory, range: HistoryRange = '24h', offsetMinutes = 0): Promise<HistoryPoint[]> =>
  (await store.series(query(range, offsetMinutes))).points

const statsOf = async (store: UsageHistory, range: HistoryRange = '24h', offsetMinutes = 0): Promise<HistoryStats> =>
  (await store.series(query(range, offsetMinutes))).stats

/** Two readings eight hours apart, so the later one measures a delta on that local day. */
async function pair(store: UsageHistory, clock: { now: number }, dayAt: number, from: number, to: number): Promise<void> {
  clock.now = dayAt
  await store.record('codex', 'a1', snapshot('session', from))
  clock.now = dayAt + 8 * HOUR
  await store.record('codex', 'a1', snapshot('session', to))
}

test('rule 1: a second reading inside the five-minute floor is skipped', async () => {
  const { store, dir, clock } = await storeIn()
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now += MINUTE
  await store.record('codex', 'a1', snapshot('session', 50))
  assert.equal((await storedLines(dir)).length, 1)
})

test('rule 1: a reading that moved at least one point after the floor is stored', async () => {
  const { store, dir, clock } = await storeIn()
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now += 6 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 10.5))
  assert.equal((await storedLines(dir)).length, 1, 'half a point is not a visible move')
  clock.now += 6 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 11))
  assert.equal((await storedLines(dir)).length, 2)
})

test('rule 1: a window that moved nothing waits for the six-hour heartbeat', async () => {
  const { store, dir, clock } = await storeIn()
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now += HOUR
  await store.record('codex', 'a1', snapshot('session', 10))
  assert.equal((await storedLines(dir)).length, 1)
  clock.now = AT + 6 * HOUR
  await store.record('codex', 'a1', snapshot('session', 10))
  assert.equal((await storedLines(dir)).length, 2)
})

test('rule 1: a window reset is stored even when the percent did not move', async () => {
  const { store, dir, clock } = await storeIn()
  const reset = AT + 5 * HOUR
  await store.record('codex', 'a1', snapshot('session', 0, { resetsAt: reset }))
  clock.now += 6 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 0, { resetsAt: reset }))
  assert.equal((await storedLines(dir)).length, 1, 'the same reset instant is not a new window')
  clock.now += 6 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 0, { resetsAt: reset + 5 * HOUR }))
  assert.equal((await storedLines(dir)).length, 2)
})

test('rule 2: a scoped or not-started window is never recorded', async () => {
  const { store, dir } = await storeIn()
  await store.record('claude', 'a1', {
    supported: true,
    windows: [
      { kind: 'session', usedPercent: 10, scope: 'Opus' },
      { kind: 'weekly', usedPercent: 20, notStarted: true },
    ],
  })
  assert.deepEqual(await storedLines(dir), [])
  assert.deepEqual(await readdir(join(dir, 'usage-history')).catch(() => []), [], 'a discarded snapshot does not even create the directory')
})

test('rule 5: the stored line carries a hashed account and no identity', async () => {
  const { store, dir } = await storeIn()
  const account = 'user@example.com'
  await store.record('codex', account, {
    supported: true,
    plan: 'plus',
    windows: [{ kind: 'session', usedPercent: 40 }, { kind: 'weekly', usedPercent: 20 }],
  })
  const text = await readFile(join(dir, 'usage-history', `${dayName(AT)}.ndjson`), 'utf8')
  assert.ok(!text.includes(account), 'the account key never reaches the file')
  const mode = (await stat(join(dir, 'usage-history', `${dayName(AT)}.ndjson`))).mode & 0o777
  assert.equal(mode, 0o600, 'the day file is owner-only')
  const lines = await storedLines(dir)
  assert.equal(lines.length, 1)
  const line = lines[0]!
  assert.equal(line.v, 1)
  assert.equal(line.h, createHash('sha256').update(`codex\0${account}`).digest('hex').slice(0, 16))
  assert.deepEqual(Object.keys(line).sort(), ['h', 't', 'v', 'w'])
  assert.deepEqual(line.w, { session: 40, weekly: 20 })
})

test('rule 7: each hour keeps its last reading and a gap stays empty', async () => {
  const { store, clock } = await storeIn()
  clock.now = AT - 4 * HOUR + 10 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now = AT - 4 * HOUR + 50 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 30))
  clock.now = AT - HOUR + 20 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 45))
  clock.now = AT
  const points = await pointsOf(store)
  assert.equal(points.length, 24)
  assert.deepEqual(
    points.filter(point => point.used !== undefined).map(point => [new Date(point.at).toISOString(), point.used]),
    [
      ['2026-11-28T08:00:00.000Z', 30],
      ['2026-11-28T11:00:00.000Z', 45],
    ],
  )
})

test('rule 7: the range picks the bucket length, the start, and the point count', async () => {
  const { store, clock } = await storeIn()
  // One reading in the first bucket of each range, then two inside the week.
  clock.now = AT - 29 * DAY
  await store.record('codex', 'a1', snapshot('session', 7))
  clock.now = Date.parse('2026-11-21T18:00:00Z')
  await store.record('codex', 'a1', snapshot('session', 5))
  clock.now = AT - 20 * HOUR
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now = AT - 8 * HOUR
  await store.record('codex', 'a1', snapshot('session', 30))
  clock.now = AT
  const week = await pointsOf(store, '7d')
  assert.equal(week.length, 28, 'a week is 28 six-hour buckets')
  assert.equal(new Date(week[0]!.at).toISOString(), '2026-11-21T18:00:00.000Z', 'the week starts 27 buckets back')
  assert.deepEqual(
    week.filter(point => point.used !== undefined).map(point => [new Date(point.at).toISOString(), point.used]),
    [
      ['2026-11-21T18:00:00.000Z', 5],
      ['2026-11-27T12:00:00.000Z', 10],
      ['2026-11-28T00:00:00.000Z', 30],
    ],
  )
  const month = await pointsOf(store, '30d')
  assert.equal(month.length, 30, 'a month is 30 one-day buckets')
  assert.equal(new Date(month[0]!.at).toISOString(), '2026-10-30T00:00:00.000Z', 'the month starts 29 days back')
  assert.deepEqual(
    month.filter(point => point.used !== undefined).map(point => [new Date(point.at).toISOString(), point.used]),
    [
      ['2026-10-30T00:00:00.000Z', 7],
      ['2026-11-21T00:00:00.000Z', 5],
      ['2026-11-27T00:00:00.000Z', 10],
      ['2026-11-28T00:00:00.000Z', 30],
    ],
  )
})

test('rule 7: another account on the same provider is not included', async () => {
  const { store, clock } = await storeIn()
  clock.now = AT - 20 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now = AT - 10 * MINUTE
  await store.record('codex', 'a2', snapshot('session', 90))
  clock.now = AT
  const points = await pointsOf(store)
  assert.deepEqual(points.filter(point => point.used !== undefined).map(point => point.used), [10])
})

test('rule 4: a truncated line between two valid readings is skipped', async () => {
  const { store, dir, clock } = await storeIn()
  clock.now = AT - 2 * HOUR
  await store.record('codex', 'a1', snapshot('session', 12))
  clock.now = AT - HOUR
  await store.record('codex', 'a1', snapshot('session', 18))
  await appendFile(join(dir, 'usage-history', `${dayName(AT)}.ndjson`), '{"v":1,"h":')
  clock.now = AT
  const points = await pointsOf(store)
  assert.deepEqual(points.filter(point => point.used !== undefined).map(point => point.used), [12, 18])
})

test('rule 1: thirty days at the floor stay near 288 lines a day and 30 day files', async () => {
  const { store, dir, clock } = await storeIn()
  const start = AT - 30 * DAY
  for (let day = 0; day < 30; day++) {
    for (let step = 0; step < 288; step++) {
      clock.now = start + day * DAY + step * 5 * MINUTE
      await store.record('codex', 'a1', snapshot('session', (step * 2) % 100))
    }
  }
  clock.now = start + 30 * DAY
  const directory = join(dir, 'usage-history')
  const names = (await readdir(directory)).filter(name => name.endsWith('.ndjson'))
  assert.ok(names.length <= 30, names.length + ' day files remain')
  for (const name of names) {
    const count = (await readFile(join(directory, name), 'utf8')).split('\n').filter(line => line !== '').length
    assert.ok(count <= 288, name + ' holds ' + count + ' lines')
  }
  const points = await pointsOf(store)
  assert.ok(points.length <= 60, 'one series has at most 60 points')
})

test('rule 10: the stats are the last-hour rate, the range average, and the peak', async () => {
  const { store, clock } = await storeIn()
  clock.now = AT - 3 * HOUR
  await store.record('codex', 'a1', snapshot('session', 0))
  clock.now = AT - 2 * HOUR
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now = AT - 50 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 12))
  clock.now = AT - 20 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 16))
  clock.now = AT
  const stats = await statsOf(store)
  assert.equal(stats.ratePerHour, 8, '4 points in the last half hour is 8 an hour')
  assert.equal(stats.averagePerHour, 6, '16 points over 2 hours 40 minutes is 6 an hour')
  assert.equal(stats.peakPercent, 16)
})

test('rule 10: a reading without the charted window does not break the readings around it', async () => {
  const { store, clock } = await storeIn()
  clock.now = AT - 30 * MINUTE
  await store.record('codex', 'a1', snapshot('weekly', 20))
  clock.now = AT - 20 * MINUTE
  await store.record('codex', 'a1', snapshot('session', 5))
  clock.now = AT - 15 * MINUTE
  await store.record('codex', 'a1', snapshot('weekly', 30))
  clock.now = AT
  const series = await store.series({ provider: 'codex', account: 'a1', window: 'weekly', range: '24h', offsetMinutes: 0 })
  assert.equal(series.stats.averagePerHour, 40, '10 points over 15 minutes')
  assert.equal(series.stats.ratePerHour, 40)
  assert.equal(series.stats.peakPercent, 30)
})

test('rule 8: a reset between readings never counts as negative consumption', async () => {
  const { store, clock } = await storeIn()
  clock.now = AT - 3 * HOUR
  await store.record('codex', 'a1', snapshot('session', 90))
  clock.now = AT - 2 * HOUR
  await store.record('codex', 'a1', snapshot('session', 0))
  clock.now = AT - HOUR
  await store.record('codex', 'a1', snapshot('session', 5))
  clock.now = AT
  const stats = await statsOf(store)
  assert.equal(stats.averagePerHour, 2.5, 'only the 5 points after the reset count')
  assert.equal(stats.peakPercent, 90)
})

test('rule 9: the week comparison uses complete local days and needs two measured days a side', async () => {
  const { store, clock } = await storeIn()
  await pair(store, clock, AT - 14 * DAY, 0, 50)
  await pair(store, clock, AT - 13 * DAY, 0, 30)
  await pair(store, clock, AT - 7 * DAY, 0, 60)
  await pair(store, clock, AT - 6 * DAY, 0, 20)
  clock.now = AT
  assert.equal((await statsOf(store)).weekPercent, 0, 'both weeks consumed 80 points over two days')
})

test('rule 9: the week comparison stays hidden without two measured days on both sides', async () => {
  const { store, clock } = await storeIn()
  clock.now = AT - 14 * DAY
  await store.record('codex', 'a1', snapshot('session', 0))
  clock.now = AT - 14 * DAY + 8 * HOUR
  await store.record('codex', 'a1', snapshot('session', 50))
  clock.now = AT - 7 * DAY
  await store.record('codex', 'a1', snapshot('session', 0))
  clock.now = AT - 7 * DAY + 8 * HOUR
  await store.record('codex', 'a1', snapshot('session', 60))
  clock.now = AT
  assert.equal((await statsOf(store)).weekPercent, undefined)
})

test('rule 9: a crossing reading belongs to the local day of its later sample', async () => {
  const { store, clock } = await storeIn()
  await pair(store, clock, AT - 14 * DAY, 0, 50)
  await pair(store, clock, AT - 13 * DAY, 0, 30)
  // The later reading is 20:00Z: last week in UTC, this week at UTC+05:30.
  await pair(store, clock, Date.parse('2026-11-20T12:00:00Z'), 0, 10)
  await pair(store, clock, AT - 7 * DAY, 0, 60)
  await pair(store, clock, AT - 6 * DAY, 0, 20)
  clock.now = AT
  assert.equal((await statsOf(store)).weekPercent, -11, 'UTC puts the crossing reading in last week')
  assert.equal((await statsOf(store, '24h', 330)).weekPercent, 13, 'UTC+05:30 puts it in this week')
})

test('rule 9: the first compared day keeps the reading that crosses into it, on every range', async () => {
  const { store, clock } = await storeIn()
  // The delta into the first compared local day starts the evening before it.
  await pair(store, clock, Date.parse('2026-11-13T20:00:00Z'), 0, 50)
  await pair(store, clock, AT - 13 * DAY, 0, 30)
  await pair(store, clock, AT - 7 * DAY, 0, 60)
  await pair(store, clock, AT - 6 * DAY, 0, 40)
  clock.now = AT
  const day = await statsOf(store)
  assert.equal(day.weekPercent, 25, 'last week 80 points, this week 100')
  assert.equal((await statsOf(store, '7d')).weekPercent, day.weekPercent, 'a week range agrees')
  assert.equal((await statsOf(store, '30d')).weekPercent, day.weekPercent, 'a month range agrees')
})

test('rule 9: a negative offset moves the crossing reading into the previous day', async () => {
  const { store, clock } = await storeIn()
  await pair(store, clock, AT - 14 * DAY, 0, 50)
  await pair(store, clock, AT - 13 * DAY, 0, 30)
  // The later reading is 21 Nov 04:00Z: this week in UTC, last week at UTC-08:00.
  await pair(store, clock, Date.parse('2026-11-20T20:00:00Z'), 0, 10)
  await pair(store, clock, AT - 7 * DAY, 0, 60)
  await pair(store, clock, AT - 6 * DAY, 0, 20)
  clock.now = AT
  assert.equal((await statsOf(store)).weekPercent, 13, 'UTC puts the crossing reading in this week')
  assert.equal((await statsOf(store, '24h', -480)).weekPercent, -11, 'UTC-08:00 puts it in last week')
})

test('rule 9: a week that consumed nothing hides the comparison', async () => {
  const { store, clock } = await storeIn()
  await pair(store, clock, AT - 14 * DAY, 0, 0)
  await pair(store, clock, AT - 13 * DAY, 0, 0)
  await pair(store, clock, AT - 7 * DAY, 0, 60)
  await pair(store, clock, AT - 6 * DAY, 0, 20)
  clock.now = AT
  assert.equal((await statsOf(store)).weekPercent, undefined, 'nothing to compare against')
})

test('rule 13: the cache share and token totals cover the selected range', async () => {
  const { store, clock } = await storeIn()
  clock.now = AT - 2 * DAY
  await store.recordTokens('codex', 'a1', { inputTokens: 50, outputTokens: 5, cacheReadTokens: 50 })
  clock.now = AT - 2 * HOUR
  await store.recordTokens('codex', 'a1', { inputTokens: 100, outputTokens: 10, cacheReadTokens: 800, cacheWriteTokens: 100 })
  clock.now = AT - HOUR
  await store.recordTokens('codex', 'a1', { inputTokens: 0, outputTokens: 5, cacheReadTokens: 200 })
  clock.now = AT
  assert.deepEqual((await statsOf(store)).cache, { percent: 83, read: 1000, write: 100 }, 'a day counts only the last day')
  assert.deepEqual((await statsOf(store, '7d')).cache, { percent: 81, read: 1050, write: 100 }, 'a week adds the older reply')
})

test('rule 13: no captured tokens leaves the cache line hidden', async () => {
  const { store } = await storeIn()
  assert.equal((await statsOf(store)).cache, undefined)
  await store.recordTokens('codex', 'a1', { inputTokens: 0, outputTokens: 12 })
  assert.equal((await statsOf(store)).cache, undefined, 'a reply with no billed input writes nothing')
})

test('rule 12: clear drops the selected account from the readings and the tokens', async () => {
  const { store, dir, clock } = await storeIn()
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now += 10 * MINUTE
  await store.record('codex', 'a2', snapshot('session', 20))
  await store.recordTokens('codex', 'a1', { inputTokens: 100, outputTokens: 5, cacheReadTokens: 900 })
  await store.recordTokens('codex', 'a2', { inputTokens: 10, outputTokens: 5 })
  await store.clear('codex', 'a1')
  assert.deepEqual((await storedLines(dir)).map(line => line.w), [{ session: 20 }], 'only the other account remains')
  const tokens = (await readFile(join(dir, 'usage-tokens', `${dayName(AT)}.ndjson`), 'utf8')).split('\n').filter(line => line !== '')
  assert.equal(tokens.length, 1, 'only the other account token line remains')
  assert.deepEqual((await store.series(query())).points.filter(point => point.used !== undefined), [], 'the cleared account has no points')
  const other = await store.series({ provider: 'codex', account: 'a2', window: 'session', range: '24h', offsetMinutes: 0 })
  assert.deepEqual(other.points.filter(point => point.used !== undefined).map(point => point.used), [20])
})

test('rule 12: a failed file is reported, the rest clears, and a retry finishes', async () => {
  const { store, dir, clock } = await storeIn()
  clock.now = AT - DAY
  await store.record('codex', 'a1', snapshot('session', 10))
  clock.now = AT
  await store.record('codex', 'a1', snapshot('session', 20))
  const broken = join(dir, 'usage-history', `${dayName(AT - DAY)}.ndjson`)
  const healthy = join(dir, 'usage-history', `${dayName(AT)}.ndjson`)
  await rm(broken, { force: true })
  await mkdir(broken)
  await assert.rejects(store.clear('codex', 'a1'), new RegExp(`failed to clear history: ${dayName(AT - DAY)}`))
  assert.equal(await readFile(healthy, 'utf8'), '', 'the readable file was cleared anyway')
  assert.equal((await stat(healthy)).mode & 0o777, 0o600, 'the rewrite keeps the file owner-only')
  await rm(broken, { recursive: true, force: true })
  await writeFile(broken, '')
  await store.clear('codex', 'a1')
  assert.equal(await readFile(broken, 'utf8'), '', 'the retry clears the rest')
})

test('rule 3: day files outside the 30-day retention are deleted, the edge day is kept', async () => {
  const { store, dir } = await storeIn()
  await mkdir(join(dir, 'usage-history'), { recursive: true })
  const kept = `${dayName(AT - 29 * DAY)}.ndjson`
  const expired = `${dayName(AT - 30 * DAY)}.ndjson`
  await writeFile(join(dir, 'usage-history', kept), '')
  await writeFile(join(dir, 'usage-history', expired), '')
  await store.record('codex', 'a1', snapshot('session', 10))
  const names = await readdir(join(dir, 'usage-history'))
  assert.ok(names.includes(kept), 'a file inside the window survives')
  assert.ok(!names.includes(expired), 'a file at the window edge is deleted')
})
