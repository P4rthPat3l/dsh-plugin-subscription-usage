import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { CapturedWarmRequest, WarmController, WarmResult, WarmState, WarmStatusValue } from './types.js'
import { inspectWarmBody } from './body.js'

/** A body larger than this is not kept warm: it is not worth the memory or the rewrite. */
/** The number of sessions whose last body is held for later warming. */
const MAX_BODIES = 6
/** Consecutive transport failures before a session pauses. */
const MAX_FAILURES = 3
/** A warm request that has not answered by this point is abandoned. */
const PING_TIMEOUT_MS = 30_000
/** The shortest useful warm window. */
const MIN_MINUTES = 30
/** A body older than this starts the window at the enable time, not in the past. */
const RECENT_REQUEST_MS = 5 * 60_000

interface Body {
  body: string
  account: string
  model: string
  ttlMs: number
  at: number
  supported: boolean
  reason?: string
}

interface Entry {
  enabled: true
  account: string
  model: string
  minutes: number
  enabledAt: number
  warmUntil: number
  intervalMs: number
  ttlMs: number
  lastRequestAt: number
  lastPingAt?: number
  nextPingAt?: number
  pingCount: number
  readTokens: number
  writeTokens: number
  misses: number
  failures: number
  state: WarmState
  reason?: string
  epoch: number
}

interface StoredFile {
  version: 1
  sessions: Record<string, Entry>
}

export interface WarmManagerOptions {
  filePath: string
  defaultMinutes: number
  maxMinutes: number
  isEligible: (sessionId: string) => boolean
  accountCount?: () => Promise<number>
  accountLabel?: (account: string) => Promise<string | undefined>
  modelLabel?: (model: string) => string | undefined
  warm: (body: string, account: string, signal: AbortSignal) => Promise<WarmResult>
  onWarn?: (message: string) => void
  now?: () => number
  setTimer?: typeof setTimeout
  clearTimer?: typeof clearTimeout
}

/**
 * Keeps selected Claude sessions warm by reading their captured prompt prefix
 * before the 1-hour cache expires. The manager owns intent, timers, the bounded
 * body cache and the durable state file; the adapter owns the wire request.
 */
export class WarmManager implements WarmController {
  private readonly bodies = new Map<string, Body>()
  private readonly sessions = new Map<string, Entry>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly inflight = new Map<string, AbortController>()
  private readonly ready: Promise<void>
  private writes = Promise.resolve()
  private disposed = false
  private accountCache: { at: number; value: number } | undefined
  private readonly accountLabels = new Map<string, { at: number; value: string | undefined }>()

  constructor(private readonly options: WarmManagerOptions) {
    this.ready = this.load()
  }

  async status(sessionId: string): Promise<WarmStatusValue> {
    await this.ready
    const entry = this.sessions.get(sessionId)
    const body = this.bodies.get(sessionId)
    const accounts = await this.countAccounts()
    const reason = entry?.reason ?? body?.reason
    const accountLabel = entry?.account === undefined ? undefined : await this.accountName(entry.account)
    const modelLabel = entry?.model === undefined ? undefined : this.options.modelLabel?.(entry.model)
    return {
      visible: entry !== undefined || body?.supported === true,
      supported: body?.supported ?? false,
      enabled: entry !== undefined,
      state: entry?.state ?? 'armed',
      minutes: entry?.minutes ?? this.options.defaultMinutes,
      defaultMinutes: this.options.defaultMinutes,
      maxMinutes: this.options.maxMinutes,
      pings: entry?.pingCount ?? 0,
      readTokens: entry?.readTokens ?? 0,
      writeTokens: entry?.writeTokens ?? 0,
      misses: entry?.misses ?? 0,
      ...(entry === undefined ? {} : {
        warmUntil: entry.warmUntil,
        ...(entry.nextPingAt === undefined ? {} : { nextPingAt: entry.nextPingAt }),
        account: entry.account,
        ...(accountLabel === undefined ? {} : { accountLabel }),
        model: entry.model,
        ...(modelLabel === undefined ? {} : { modelLabel }),
      }),
      ...(reason === undefined ? {} : { reason }),
      accounts,
    }
  }

  async set(sessionId: string, minutes: number): Promise<WarmStatusValue> {
    await this.ready
    if (!Number.isInteger(minutes) || minutes < MIN_MINUTES) {
      throw new Error('Warm duration must be a whole number of at least 30 minutes')
    }
    const window = Math.min(minutes, this.options.maxMinutes)
    const body = this.bodies.get(sessionId)
    if (body === undefined) throw new Error('Send one message in this session before keeping it warm')
    if (!body.supported) throw new Error(body.reason ?? 'This session cannot be kept warm')
    const now = this.now()
    const base = now - body.at <= RECENT_REQUEST_MS ? body.at : now
    const warmUntil = Math.max(base + window * 60_000, now + 60_000)
    const previous = this.sessions.get(sessionId)
    this.bump(sessionId)
    const entry: Entry = {
      enabled: true,
      account: body.account,
      model: body.model,
      minutes: window,
      enabledAt: previous?.enabledAt ?? now,
      warmUntil,
      intervalMs: Math.max(30_000, Math.floor(body.ttlMs * 0.9)),
      ttlMs: body.ttlMs,
      lastRequestAt: base,
      pingCount: 0,
      readTokens: 0,
      writeTokens: 0,
      misses: 0,
      failures: 0,
      state: 'armed',
      epoch: (previous?.epoch ?? 0) + 1,
    }
    this.sessions.set(sessionId, entry)
    await this.persist()
    // Check once immediately so the user learns whether the cache is still
    // readable, instead of waiting a full interval for the first signal.
    void this.ping(sessionId, entry.epoch)
    return this.status(sessionId)
  }

  async clear(sessionId: string): Promise<WarmStatusValue> {
    await this.ready
    this.sessions.delete(sessionId)
    this.cancel(sessionId)
    this.inflight.get(sessionId)?.abort()
    this.inflight.delete(sessionId)
    await this.persist()
    return this.status(sessionId)
  }

  capture(request: CapturedWarmRequest): void {
    if (this.disposed || !this.options.isEligible(request.sessionId)) return
    const inspection = inspectWarmBody(request.body, request.ttl)
    const body: Body = {
      body: request.body,
      account: request.account,
      model: request.model,
      ttlMs: request.ttl === '1h' ? 3_600_000 : 300_000,
      at: request.at,
      supported: inspection.supported,
      ...(inspection.reason === undefined ? {} : { reason: inspection.reason }),
    }
    this.bodies.delete(request.sessionId)
    this.bodies.set(request.sessionId, body)
    while (this.bodies.size > MAX_BODIES) {
      const oldest = this.bodies.keys().next()
      if (oldest.done === true) break
      this.bodies.delete(oldest.value)
    }
    const entry = this.sessions.get(request.sessionId)
    if (entry === undefined || !entry.enabled) return
    this.bump(request.sessionId)
    this.cancel(request.sessionId)
    this.inflight.get(request.sessionId)?.abort()
    this.inflight.delete(request.sessionId)
    entry.account = body.account
    entry.model = body.model
    entry.ttlMs = body.ttlMs
    entry.lastRequestAt = request.at
    entry.warmUntil = Math.max(request.at + entry.minutes * 60_000, request.at + 60_000)
    entry.failures = 0
    if (body.reason === undefined) delete entry.reason
    else entry.reason = body.reason
    entry.state = body.supported ? 'armed' : 'paused'
    this.persist()
    if (body.supported) this.arm(request.sessionId)
  }

  dispose(): void {
    this.disposed = true
    for (const timer of this.timers.values()) {
      const clear = this.options.clearTimer
      if (clear === undefined) clearTimeout(timer)
      else clear(timer)
    }
    this.timers.clear()
    for (const controller of this.inflight.values()) controller.abort()
    this.inflight.clear()
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  private async accountName(account: string): Promise<string | undefined> {
    if (this.options.accountLabel === undefined) return undefined
    const now = this.now()
    const cached = this.accountLabels.get(account)
    if (cached !== undefined && now - cached.at < 30_000) return cached.value
    const value = await this.options.accountLabel(account).catch(() => undefined)
    this.accountLabels.set(account, { at: now, value })
    return value
  }

  private async countAccounts(): Promise<number> {
    if (this.options.accountCount === undefined) return 0
    const now = this.now()
    if (this.accountCache !== undefined && now - this.accountCache.at < 30_000) return this.accountCache.value
    const value = await this.options.accountCount().catch(() => 0)
    this.accountCache = { at: now, value }
    return value
  }

  private bump(sessionId: string): void {
    const entry = this.sessions.get(sessionId)
    if (entry !== undefined) entry.epoch += 1
  }

  private cancel(sessionId: string): void {
    const timer = this.timers.get(sessionId)
    if (timer === undefined) return
    const clear = this.options.clearTimer
    if (clear === undefined) clearTimeout(timer)
    else clear(timer)
    this.timers.delete(sessionId)
    const entry = this.sessions.get(sessionId)
    if (entry !== undefined) delete entry.nextPingAt
  }

  private arm(sessionId: string): void {
    const entry = this.sessions.get(sessionId)
    const body = this.bodies.get(sessionId)
    this.cancel(sessionId)
    if (entry === undefined || !entry.enabled || body === undefined || !body.supported) return
    if (entry.state === 'miss' || entry.state === 'paused' || entry.state === 'expired') return
    const now = this.now()
    if (now >= entry.warmUntil) {
      entry.state = 'expired'
      this.persist()
      return
    }
    const base = entry.lastPingAt ?? entry.lastRequestAt
    const due = Math.max(base + entry.intervalMs, now)
    if (due >= entry.warmUntil) {
      entry.state = 'expired'
      this.persist()
      return
    }
    entry.nextPingAt = due
    const timer = (this.options.setTimer ?? setTimeout)(() => {
      this.timers.delete(sessionId)
      void this.ping(sessionId, entry.epoch)
    }, Math.max(0, due - now))
    timer.unref?.()
    this.timers.set(sessionId, timer)
  }

  private async ping(sessionId: string, epoch: number): Promise<void> {
    const entry = this.sessions.get(sessionId)
    const body = this.bodies.get(sessionId)
    if (this.disposed || entry === undefined || body === undefined || !entry.enabled) return
    if (entry.epoch !== epoch) return
    if (this.now() >= entry.warmUntil) {
      entry.state = 'expired'
      this.persist()
      return
    }
    delete entry.nextPingAt
    const controller = new AbortController()
    this.inflight.set(sessionId, controller)
    const timeout = setTimeout(() => controller.abort(), PING_TIMEOUT_MS)
    timeout.unref?.()
    let result: WarmResult
    try {
      result = await this.options.warm(body.body, entry.account, controller.signal)
    } catch (error) {
      result = { kind: 'error', message: error instanceof Error ? error.message : String(error) }
    } finally {
      clearTimeout(timeout)
      this.inflight.delete(sessionId)
    }
    if (this.disposed || this.sessions.get(sessionId) !== entry || entry.epoch !== epoch) return
    const at = this.now()
    entry.lastPingAt = at
    const usage = result.kind === 'hit' || result.kind === 'miss' ? result.usage : undefined
    if (usage !== undefined) {
      entry.readTokens += usage.cacheReadTokens ?? 0
      entry.writeTokens += usage.cacheWriteTokens ?? 0
    }
    switch (result.kind) {
      case 'hit':
        entry.state = 'warming'
        entry.pingCount += 1
        entry.failures = 0
        delete entry.reason
        this.persist()
        this.arm(sessionId)
        return
      case 'miss':
        entry.state = 'miss'
        entry.pingCount += 1
        entry.misses += 1
        entry.reason = 'the last check rebuilt the cache'
        this.persist()
        return
      case 'unsupported':
        entry.state = 'paused'
        entry.reason = result.reason
        this.persist()
        return
      case 'rate-limited':
        entry.state = 'paused'
        entry.reason = result.retryAfterMs === undefined
          ? 'rate limited'
          : 'rate limited for ' + Math.ceil(result.retryAfterMs / 1000) + ' seconds'
        this.persist()
        return
      case 'auth':
        entry.state = 'paused'
        entry.reason = result.message
        this.persist()
        return
      case 'error':
        entry.failures += 1
        entry.reason = result.message
        if (entry.failures >= MAX_FAILURES) {
          entry.state = 'paused'
        } else {
          this.persist()
          this.arm(sessionId)
          return
        }
        this.persist()
        return
      default:
        return
    }
  }

  private async load(): Promise<void> {
    try {
      const text = await readFile(this.options.filePath, 'utf8')
      const parsed = JSON.parse(text) as Partial<StoredFile>
      if (parsed.version !== 1 || parsed.sessions === null || typeof parsed.sessions !== 'object') return
      const now = this.now()
      for (const [sessionId, raw] of Object.entries(parsed.sessions)) {
        if (raw === null || typeof raw !== 'object' || raw.enabled !== true) continue
        if (!Number.isFinite(raw.warmUntil) || raw.warmUntil <= now) continue
        this.sessions.set(sessionId, {
          enabled: true,
          account: String(raw.account ?? ''),
          model: String(raw.model ?? ''),
          minutes: Number(raw.minutes) || this.options.defaultMinutes,
          enabledAt: Number(raw.enabledAt) || now,
          warmUntil: Number(raw.warmUntil),
          intervalMs: Number(raw.intervalMs) || 54 * 60_000,
          ttlMs: Number(raw.ttlMs) || 3_600_000,
          lastRequestAt: Number(raw.lastRequestAt) || now,
          ...(Number.isFinite(raw.lastPingAt) ? { lastPingAt: Number(raw.lastPingAt) } : {}),
          pingCount: Number(raw.pingCount) || 0,
          readTokens: Number(raw.readTokens) || 0,
          writeTokens: Number(raw.writeTokens) || 0,
          misses: Number(raw.misses) || 0,
          failures: 0,
          state: 'armed',
          epoch: 0,
        })
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.options.onWarn?.('session warming state could not be read: ' + (error instanceof Error ? error.message : String(error)))
      }
    }
  }

  private persist(): Promise<void> {
    const sessions: Record<string, Entry> = {}
    for (const [sessionId, entry] of this.sessions) {
      if (!entry.enabled) continue
      sessions[sessionId] = entry
    }
    const payload = JSON.stringify({ version: 1, sessions } satisfies StoredFile)
    this.writes = this.writes.then(async () => {
      await mkdir(dirname(this.options.filePath), { recursive: true })
      const tmp = this.options.filePath + '.' + process.pid + '.tmp'
      await writeFile(tmp, payload, { encoding: 'utf8', mode: 0o600 })
      await rename(tmp, this.options.filePath)
    }).catch((error: unknown) => {
      this.options.onWarn?.('session warming state could not be saved: ' + (error instanceof Error ? error.message : String(error)))
    })
    return this.writes
  }
}
