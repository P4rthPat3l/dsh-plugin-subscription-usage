/**
 * Plan-usage windows carried on ordinary model responses. Reading them after
 * every reply keeps meters current without calling the usage endpoints.
 *
 * Shapes observed on 2026-11-08 (docs/features/FEAT-001, ASM-002):
 * - Codex: `x-codex-{primary,secondary}-used-percent` (0..100),
 *   `-window-minutes`, `-reset-at`. Sent on 2xx and 429.
 * - Claude: `anthropic-ratelimit-unified-{5h,7d}-utilization` (0..1),
 *   `-reset`. Both providers have sent the reset as epoch seconds; the shared
 *   parser also accepts milliseconds, ISO dates and seconds-until-reset, so a
 *   shape change cannot turn a weekly reset into 1970 and read "in 1m".
 * Only these fields are read; nothing else from the response is kept.
 */
import type { UsageWindow } from '../providers/common.js'
import { resetInstantFromValue } from '../providers/rate-limit.js'

/** Providers whose replies carry usage headers. */
export type LiveUsageProvider = 'codex' | 'claude'

const MINUTE_MS = 60_000
const FIVE_HOURS_MS = 5 * 60 * MINUTE_MS
const SEVEN_DAYS_MS = 7 * 24 * 60 * MINUTE_MS

/** Read a finite number header, or undefined. */
function numberHeader(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name)
  if (raw === null || raw.trim() === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

/**
 * A reset header as epoch milliseconds, or undefined when it is absent,
 * unreadable or already in the past. A past instant is not this window's next
 * reset, and showing it would count down from 1970 ("in 1m").
 */
function resetHeader(headers: Headers, name: string, now: number): number | undefined {
  const raw = headers.get(name)
  if (raw === null || raw.trim() === '') return undefined
  const resetsAt = resetInstantFromValue(raw, now)
  return resetsAt === undefined || resetsAt <= now ? undefined : resetsAt
}

/** Kind from a window length, matching the endpoint parsers' session/weekly split. */
function kindOf(durationMs: number | undefined, fallback: UsageWindow['kind']): UsageWindow['kind'] {
  if (durationMs === undefined) return fallback
  if (durationMs <= 24 * 60 * MINUTE_MS) return 'session'
  if (durationMs <= 8 * 24 * 60 * MINUTE_MS) return 'weekly'
  return 'other'
}

function codexWindow(headers: Headers, slot: 'primary' | 'secondary', now: number): UsageWindow | undefined {
  const usedPercent = numberHeader(headers, `x-codex-${slot}-used-percent`)
  if (usedPercent === undefined) return undefined
  const minutes = numberHeader(headers, `x-codex-${slot}-window-minutes`)
  const durationMs = minutes !== undefined && minutes > 0 ? minutes * MINUTE_MS : undefined
  const resetsAt = resetHeader(headers, `x-codex-${slot}-reset-at`, now)
  return {
    kind: kindOf(durationMs, slot === 'primary' ? 'session' : 'weekly'),
    usedPercent,
    ...durationMs === undefined ? {} : { durationMs },
    ...resetsAt === undefined ? {} : { resetsAt },
  }
}

function claudeWindow(headers: Headers, slot: '5h' | '7d', now: number): UsageWindow | undefined {
  const utilization = numberHeader(headers, `anthropic-ratelimit-unified-${slot}-utilization`)
  if (utilization === undefined) return undefined
  const resetsAt = resetHeader(headers, `anthropic-ratelimit-unified-${slot}-reset`, now)
  return {
    kind: slot === '5h' ? 'session' : 'weekly',
    usedPercent: utilization * 100,
    durationMs: slot === '5h' ? FIVE_HOURS_MS : SEVEN_DAYS_MS,
    ...resetsAt === undefined ? {} : { resetsAt },
  }
}

/**
 * Parse the usage windows a reply carries.
 * @param provider - the provider that answered.
 * @param headers - the reply headers.
 * @param now - the reply's receipt time, used to reject a reset already past.
 * @returns the windows in session-then-weekly order; empty when the reply carries none.
 */
export function usageWindowsFromHeaders(provider: LiveUsageProvider, headers: Headers, now = Date.now()): UsageWindow[] {
  const windows = provider === 'codex'
    ? [codexWindow(headers, 'primary', now), codexWindow(headers, 'secondary', now)]
    : [claudeWindow(headers, '5h', now), claudeWindow(headers, '7d', now)]
  return windows.filter(window => window !== undefined)
}
