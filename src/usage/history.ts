/**
 * Usage history: an append-only NDJSON store of quota readings, one file per
 * UTC day, and the series the Usage page draws from it.
 *
 * A line carries the provider, a hash of the account key (never the key,
 * email, token, or API key), the sample time, and each unscoped window's used
 * percent. The sampling rule bounds one account to about 288 lines a day.
 */
import { createHash } from 'node:crypto'
import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { ProviderUsage, UsageWindow } from '../providers/common.js'

/** One window kind the chart shows. */
export type HistoryWindowKind = UsageWindow['kind']

/** Two readings closer together than this are never both written. */
const SAMPLE_FLOOR_MS = 5 * 60_000
/** A window that moved nothing is still written this often, so a flat line stays visible. */
const SAMPLE_HEARTBEAT_MS = 6 * 60 * 60_000
/** A window must move this far, in percentage points, to count as a change. */
const SAMPLE_MOVE_PERCENT = 1
/** Readings older than this are deleted and never returned. */
const RETENTION_DAYS = 30
const DAY_MS = 24 * 60 * 60_000
const HOUR_MS = 60 * 60_000

/** Ranges the panel can chart. */
export type HistoryRange = '24h' | '7d' | '30d'

/** What the panel asks for: one account and window over one range. */
export interface HistoryQuery {
  provider: string
  account: string
  window: HistoryWindowKind
  range: HistoryRange
  /** Local time minus UTC, in minutes, so consumption lands on the user's days. */
  offsetMinutes: number
}

/** Bucket length and point count per range: a day of hours, a week of 6-hour buckets, a month of days. */
const RANGE_STEPS: Record<HistoryRange, { step: number; points: number }> = {
  '24h': { step: HOUR_MS, points: 24 },
  '7d': { step: 6 * HOUR_MS, points: 28 },
  '30d': { step: DAY_MS, points: 30 },
}

const WINDOW_KINDS: readonly HistoryWindowKind[] = ['session', 'weekly', 'other']

/** One column of the chart, or an empty slot when no reading landed in its bucket. */
export interface HistoryPoint {
  /** Epoch ms of the bucket's start. */
  at: number
  /** The last used percent recorded in the bucket; absent for a gap. */
  used?: number
  /** Epoch ms of the reading that set the bucket's value. */
  sampleAt?: number
}

/** The statistics shown beside the chart, in quota points. */
export interface HistoryStats {
  /** Points consumed per hour over the last hour of readings. */
  ratePerHour?: number
  /** Points consumed per hour since the first reading in the range. */
  averagePerHour?: number
  /** The highest used percent in the range. */
  peakPercent?: number
  /** Change in points consumed over the 7 complete local days against the 7 before. */
  weekPercent?: number
  /** Cache share and token totals over the range; absent when nothing was captured. */
  cache?: { percent: number; read: number; write: number }
}

/** One `history` read: the chart's points and the stats beside them. */
export interface HistorySeries {
  points: HistoryPoint[]
  stats: HistoryStats
}

/** One NDJSON line. The keys are short because the file holds thousands of them. */
interface StoredLine {
  v: 1
  /** 16-hex hash of the provider and account key. */
  h: string
  /** Epoch ms of the sample. */
  t: number
  /** Used percent by window kind. */
  w: Partial<Record<HistoryWindowKind, number>>
}

/** One reading of the charted window, with the value it carried. */
interface Reading {
  at: number
  used: number
}

/** One reply's token accounting, as stored for the cache line. */
interface StoredTokens {
  v: 1
  /** 16-hex hash of the provider and account key. */
  h: string
  /** Epoch ms of the reply. */
  t: number
  /** Uncached input, cache read, and cache write tokens. */
  u: { i: number; cr: number; cw: number }
}

/** One reading kept in memory for the sampling rule. */
interface Sample {
  at: number
  used: Partial<Record<HistoryWindowKind, number>>
  /** Reset instant by kind, so a reset can be told from an unchanged window. */
  resets: Partial<Record<HistoryWindowKind, number>>
}

/** A reading's identity in the file: the provider and account key, hashed. */
function accountHash(provider: string, account: string): string {
  return createHash('sha256').update(`${provider}\0${account}`).digest('hex').slice(0, 16)
}

/** The UTC day a reading belongs to, as `YYYY-MM-DD`. */
function dayName(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

/**
 * The recordable windows of a snapshot: unscoped, started, with a readable
 * percent. A per-model lane is not a quota the chart can compare over time.
 */
function sampleOf(windows: readonly UsageWindow[] | undefined, at: number): Sample | undefined {
  const used: Sample['used'] = {}
  const resets: Sample['resets'] = {}
  for (const window of windows ?? []) {
    if (window.scope !== undefined || window.notStarted === true || !Number.isFinite(window.usedPercent)) continue
    used[window.kind] = window.usedPercent
    if (window.resetsAt !== undefined) resets[window.kind] = window.resetsAt
  }
  return Object.keys(used).length === 0 ? undefined : { at, used, resets }
}

/**
 * Whether a reading joins the store: never inside the floor, then only when a
 * window moved, a window reset, or the heartbeat came due.
 */
function shouldSample(previous: Sample | undefined, next: Sample): boolean {
  if (previous === undefined) return true
  const elapsed = next.at - previous.at
  if (elapsed < SAMPLE_FLOOR_MS) return false
  if (elapsed >= SAMPLE_HEARTBEAT_MS) return true
  return WINDOW_KINDS.some(kind => {
    const used = next.used[kind]
    if (used === undefined) return false
    const before = previous.used[kind]
    if (before === undefined || Math.abs(used - before) >= SAMPLE_MOVE_PERCENT) return true
    const reset = next.resets[kind]
    const earlier = previous.resets[kind]
    return reset !== undefined && earlier !== undefined && reset > earlier
  })
}

/** A stored line, or undefined when it is partial, foreign, or malformed. */
function parseLine(line: string): StoredLine | undefined {
  if (line === '') return undefined
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (record.v !== 1 || typeof record.h !== 'string' || typeof record.t !== 'number' || !Number.isFinite(record.t)) return undefined
  if (typeof record.w !== 'object' || record.w === null) return undefined
  const used: StoredLine['w'] = {}
  for (const kind of WINDOW_KINDS) {
    const value = (record.w as Record<string, unknown>)[kind]
    if (typeof value === 'number' && Number.isFinite(value)) used[kind] = value
  }
  return { v: 1, h: record.h, t: record.t, w: used }
}

/** A stored token line, or undefined when it is partial, foreign, or malformed. */
function parseTokenLine(line: string): StoredTokens | undefined {
  if (line === '') return undefined
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Record<string, unknown>
  if (record.v !== 1 || typeof record.h !== 'string' || typeof record.t !== 'number' || !Number.isFinite(record.t)) return undefined
  if (typeof record.u !== 'object' || record.u === null) return undefined
  const input = (record.u as Record<string, unknown>).i
  const read = (record.u as Record<string, unknown>).cr
  const write = (record.u as Record<string, unknown>).cw
  if (typeof input !== 'number' || typeof read !== 'number' || typeof write !== 'number') return undefined
  if (![input, read, write].every(value => Number.isFinite(value) && value >= 0)) return undefined
  return { v: 1, h: record.h, t: record.t, u: { i: input, cr: read, cw: write } }
}

/** The account hash a stored line carries, or undefined when it carries none. */
function lineHash(line: string): string | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  const hash = (raw as Record<string, unknown>).h
  return typeof hash === 'string' ? hash : undefined
}

/** The stats row: consumption, rate, and peak from the readings the query parsed. */
function statistics(readings: readonly Reading[], options: { at: number; first: number; offsetMinutes: number }): HistoryStats {
  const { at, first, offsetMinutes } = options
  const deltas = consumption(readings)
  const stats: HistoryStats = {}
  const last = readings[readings.length - 1]
  let peak: number | undefined
  for (const reading of readings) {
    if (reading.at < first) continue
    if (peak === undefined || reading.used > peak) peak = reading.used
  }
  if (peak !== undefined) stats.peakPercent = peak
  const rangeStart = readings.find(reading => reading.at >= first)
  if (last !== undefined && rangeStart !== undefined && last.at > rangeStart.at) {
    stats.averagePerHour = consumedSince(deltas, rangeStart.at) / ((last.at - rangeStart.at) / HOUR_MS)
  }
  const recentStart = readings.find(reading => reading.at >= at - HOUR_MS)
  if (last !== undefined && recentStart !== undefined && last.at > recentStart.at) {
    stats.ratePerHour = consumedSince(deltas, recentStart.at) / ((last.at - recentStart.at) / HOUR_MS)
  }
  const weekPercent = weekChange(deltas, at, offsetMinutes)
  if (weekPercent !== undefined) stats.weekPercent = weekPercent
  return stats
}

/** Consumption between consecutive readings; a reset never counts negative. */
function consumption(readings: readonly Reading[]): { at: number; points: number }[] {
  const deltas: { at: number; points: number }[] = []
  for (let index = 1; index < readings.length; index++) {
    deltas.push({ at: readings[index]!.at, points: Math.max(0, readings[index]!.used - readings[index - 1]!.used) })
  }
  return deltas
}

const consumedSince = (deltas: readonly { at: number; points: number }[], at: number): number =>
  deltas.filter(delta => delta.at > at).reduce((sum, delta) => sum + delta.points, 0)

/**
 * Consumption over the 7 complete local days before today against the 7 before
 * those, as a percent change. Hidden until both halves have two measured days
 * and last week consumed something.
 */
function weekChange(deltas: readonly { at: number; points: number }[], at: number, offsetMinutes: number): number | undefined {
  const offsetMs = offsetMinutes * 60_000
  const today = Math.floor((at + offsetMs) / DAY_MS)
  const perDay = new Map<number, number>()
  const measured = new Set<number>()
  for (const delta of deltas) {
    const day = Math.floor((delta.at + offsetMs) / DAY_MS)
    if (day < today - 14 || day >= today) continue
    perDay.set(day, (perDay.get(day) ?? 0) + delta.points)
    measured.add(day)
  }
  let thisWeek = 0
  let lastWeek = 0
  let thisDays = 0
  let lastDays = 0
  for (let day = today - 7; day < today; day++) {
    thisWeek += perDay.get(day) ?? 0
    if (measured.has(day)) thisDays += 1
  }
  for (let day = today - 14; day < today - 7; day++) {
    lastWeek += perDay.get(day) ?? 0
    if (measured.has(day)) lastDays += 1
  }
  if (thisDays < 2 || lastDays < 2 || lastWeek <= 0) return undefined
  return Math.round((thisWeek - lastWeek) / lastWeek * 100)
}

const isMissingFile = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

/**
 * The account's readings on disk, and the sampled series the panel draws.
 * The directory is created on the first write; reads never touch a provider.
 */
export class UsageHistory {
  private readonly last = new Map<string, Sample>()
  private prunedDay: string | undefined
  /** Serializes store writes, so a clear never interleaves with an append. */
  private writes: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly subscriptionsDir: string = dshHomePath('plugins', 'subscriptions'),
    private readonly now: () => number = Date.now,
  ) {}

  private get historyDir(): string { return join(this.subscriptionsDir, 'usage-history') }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.writes.then(work)
    this.writes = result.catch(() => undefined)
    return result
  }
  private get tokenDir(): string { return join(this.subscriptionsDir, 'usage-tokens') }

  /**
   * Append one snapshot's readings when the sampling rule allows it.
   * A snapshot with no recordable window writes nothing.
   */
  async record(provider: string, account: string, snapshot: ProviderUsage, at = this.now()): Promise<void> {
    const sample = sampleOf(snapshot.windows, at)
    if (sample === undefined) return
    const hash = accountHash(provider, account)
    if (!shouldSample(this.last.get(hash), sample)) return
    // Kept before the first await, so two snapshots for one account cannot both write.
    this.last.set(hash, sample)
    const line: StoredLine = { v: 1, h: hash, t: at, w: sample.used }
    await this.enqueue(async () => {
      await this.pruneStale(at)
      await mkdir(this.historyDir, { recursive: true })
      await appendFile(join(this.historyDir, `${dayName(at)}.ndjson`), `${JSON.stringify(line)}\n`, { mode: 0o600 })
    })
  }

  /**
   * Append one reply's token accounting. Counts are disjoint: input is
   * uncached, plus cache read and cache write.
   */
  async recordTokens(provider: string, account: string, usage: TokenUsage, at = this.now()): Promise<void> {
    const input = Math.max(0, usage.inputTokens)
    const read = Math.max(0, usage.cacheReadTokens ?? 0)
    const write = Math.max(0, usage.cacheWriteTokens ?? 0)
    if (![input, read, write].every(Number.isFinite) || input + read + write === 0) return
    const line: StoredTokens = { v: 1, h: accountHash(provider, account), t: at, u: { i: input, cr: read, cw: write } }
    await this.enqueue(async () => {
      await this.pruneStale(at)
      await mkdir(this.tokenDir, { recursive: true })
      await appendFile(join(this.tokenDir, `${dayName(at)}.ndjson`), `${JSON.stringify(line)}\n`, { mode: 0o600 })
    })
  }

  /**
   * One window over the requested range, in that range's buckets, oldest first.
   * A bucket with no reading carries no value, so the chart draws a gap. The
   * stats come from the same readings, plus two weeks for the comparison.
   */
  async series(query: HistoryQuery): Promise<HistorySeries> {
    const { step, points: count } = RANGE_STEPS[query.range]
    const at = this.now()
    const last = Math.floor(at / step) * step
    const first = last - (count - 1) * step
    // The week comparison needs 14 local days even when the chart shows one.
    const offsetMs = query.offsetMinutes * 60_000
    const today = Math.floor((at + offsetMs) / DAY_MS)
    const weekStart = (today - 14) * DAY_MS - offsetMs
    const points: HistoryPoint[] = Array.from({ length: count }, (_, index) => ({ at: first + index * step }))
    // A day before the week window, so the first compared day's crossing
    // reading still has its predecessor.
    const hash = accountHash(query.provider, query.account)
    const [samples, cache] = await Promise.all([
      this.read(hash, Math.min(first, weekStart - DAY_MS), at),
      this.cachedTokens(hash, first, at),
    ])
    const readings: Reading[] = []
    for (const sample of samples) {
      const used = sample.w[query.window]
      if (used === undefined) continue
      readings.push({ at: sample.t, used })
      const point = points[Math.floor((sample.t - first) / step)]
      if (point === undefined) continue
      point.used = used
      point.sampleAt = sample.t
    }
    const stats = statistics(readings, { at, first, offsetMinutes: query.offsetMinutes })
    if (cache !== undefined) stats.cache = cache
    return { points, stats }
  }

  /** Every stored reading for one account inside the range, oldest first. */
  private async read(hash: string, from: number, to: number): Promise<StoredLine[]> {
    const lines: StoredLine[] = []
    const firstDay = Math.floor(from / DAY_MS) * DAY_MS
    for (let day = firstDay; day <= to; day += DAY_MS) {
      for (const line of await this.readDay(day)) {
        if (line.h === hash && line.t >= from && line.t <= to) lines.push(line)
      }
    }
    return lines.sort((a, b) => a.t - b.t)
  }

  /** One day file's valid lines; a missing file is an empty day. */
  private async readDay(day: number): Promise<StoredLine[]> {
    let text: string
    try {
      text = await readFile(join(this.historyDir, `${dayName(day)}.ndjson`), 'utf8')
    } catch (error) {
      if (isMissingFile(error)) return []
      throw error
    }
    const lines: StoredLine[] = []
    for (const line of text.split('\n')) {
      const parsed = parseLine(line)
      if (parsed !== undefined) lines.push(parsed)
    }
    return lines
  }

  /** Every stored token line for one account inside the range. */
  private async readTokens(hash: string, from: number, to: number): Promise<StoredTokens[]> {
    const lines: StoredTokens[] = []
    const firstDay = Math.floor(from / DAY_MS) * DAY_MS
    for (let day = firstDay; day <= to; day += DAY_MS) {
      let text: string
      try {
        text = await readFile(join(this.tokenDir, `${dayName(day)}.ndjson`), 'utf8')
      } catch (error) {
        if (isMissingFile(error)) continue
        throw error
      }
      for (const line of text.split('\n')) {
        const parsed = parseTokenLine(line)
        if (parsed !== undefined && parsed.h === hash && parsed.t >= from && parsed.t <= to) lines.push(parsed)
      }
    }
    return lines
  }

  /** Cache share and token totals over the range, or undefined when nothing was captured. */
  private async cachedTokens(hash: string, from: number, to: number): Promise<HistoryStats['cache']> {
    let input = 0
    let read = 0
    let write = 0
    for (const line of await this.readTokens(hash, from, to)) {
      input += line.u.i
      read += line.u.cr
      write += line.u.cw
    }
    const total = input + read + write
    return total === 0 ? undefined : { percent: Math.round(read / total * 100), read, write }
  }

  /**
   * Delete day files outside the retention window. The plugin runs it once at
   * startup; a record runs it again when the UTC day changes.
   */
  async pruneStale(at = this.now()): Promise<void> {
    const day = dayName(at)
    if (this.prunedDay === day) return
    this.prunedDay = day
    const keep = new Set<string>()
    for (let age = 0; age < RETENTION_DAYS; age++) keep.add(dayName(at - age * DAY_MS))
    for (const directory of [this.historyDir, this.tokenDir]) {
      let names: string[]
      try {
        names = await readdir(directory)
      } catch (error) {
        if (isMissingFile(error)) continue
        throw error
      }
      for (const name of names) {
        if (!name.endsWith('.ndjson')) continue
        const day = name.slice(0, -'.ndjson'.length)
        // A file dated after this reading stays: the system clock can step back.
        if (keep.has(day) || day > dayName(at)) continue
        await rm(join(directory, name), { force: true })
      }
    }
  }

  /**
   * Drop one account's readings and token lines from every day file of both
   * stores. A file that cannot be rewritten is reported after the rest are done.
   */
  async clear(provider: string, account: string): Promise<void> {
    const hash = accountHash(provider, account)
    const failed: string[] = []
    await this.enqueue(async () => {
      for (const directory of [this.historyDir, this.tokenDir]) {
        let names: string[]
        try {
          names = await readdir(directory)
        } catch (error) {
          if (isMissingFile(error)) continue
          throw error
        }
        for (const name of names) {
          if (!name.endsWith('.ndjson')) continue
          try {
            await this.removeAccountLines(join(directory, name), hash)
          } catch (error) {
            failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      }
    })
    // The next snapshot starts a new series instead of waiting out the floor
    // against a sample the user just deleted.
    this.last.delete(hash)
    if (failed.length > 0) throw new Error(`failed to clear history: ${failed.join(', ')}`)
  }

  /** Rewrite one file without the hash's lines; a file with none is left as it is. */
  private async removeAccountLines(path: string, hash: string): Promise<void> {
    const lines = (await readFile(path, 'utf8')).split('\n').filter(line => line !== '')
    const kept = lines.filter(line => lineHash(line) !== hash)
    if (kept.length === lines.length) return
    const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`
    try {
      await writeFile(tmp, kept.length === 0 ? '' : `${kept.join('\n')}\n`, { mode: 0o600 })
      await rename(tmp, path)
    } catch (error) {
      await rm(tmp, { force: true })
      throw error
    }
  }
}
