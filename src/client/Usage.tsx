/**
 * The Usage settings page (`settings.section`): one block per signed-in
 * provider that reports usage, plus the display options. Accounts and models
 * stay on the Models page.
 */
import { useEffect, useRef, useState } from 'react'
import { displayPercent, pace } from '../usage/pace.js'
import type { QuotaDisplay } from '../usage/pace.js'
import { call, KEY_PROVIDERS } from './rpc.js'
import type { AccountStatus, DisplayUsage, HistoryPoint, HistoryRange, HistorySeries, HistoryWindowKind, KeyProviderId, ResetConfirmation, ResetConsumeOutcome } from './rpc.js'
import { splitAccounts, usageKey } from './store.js'
import type { StoreSnapshot } from './store.js'
import { Account, usageOf } from './ProviderCard.js'
import { Icon, kindLabel, tf } from './meter.js'
import type { T } from './meter.js'
import { useNow } from './hooks.js'
import { usePrefs, useStore } from './context.js'
import type { SurfaceInjected } from './context.js'
import type { UsageProviderId as ProviderId, ProviderStatus } from './rpc.js'
import { isMetered, USAGE_PROVIDERS, shortName } from './rpc.js'

/** The Usage row's icon in the settings nav; the shell passes the edge size. */
export function UsageNavIcon({ size }: { size: number }) {
  return <Icon name="meter" size={size} />
}

export type UsageProps = Partial<SurfaceInjected>

export function Usage(props: UsageProps) {
  const { store, prefs, rpc, t } = props
  if (store === undefined || prefs === undefined || rpc === undefined || t === undefined) return null
  return <UsageBody store={store} prefs={prefs} rpc={rpc} t={t} />
}

function Segmented<V extends string>({ label, value, options, disabled, onChange, testId }: {
  label: string; value: V; options: readonly (readonly [V, string])[]; disabled: boolean; onChange: (value: V) => void; testId?: string
}) {
  return (
    <span className="dsm-seg" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button key={option} type="button" aria-pressed={value === option} disabled={disabled}
          data-testid={testId === undefined ? undefined : `${testId}-${option}`} onClick={() => { onChange(option) }}>{text}</button>
      ))}
    </span>
  )
}

function maxManualReady(snapshot: StoreSnapshot, provider: ProviderId, status: ProviderStatus): number | undefined {
  const times = status.accounts.map(a => {
    const entry = snapshot.usage.get(usageKey(provider, a.key))
    return entry?.kind === 'ready' ? entry.usage.manualReadyAt : undefined
  }).filter(at => at !== undefined)
  return times.length === 0 ? undefined : Math.max(...times)
}

function UsageBody({ store, prefs, rpc, t }: Omit<SurfaceInjected, never>) {
  const snapshot = useStore(store)
  const view = usePrefs(prefs)
  const now = useNow(30_000)
  const readOnly = !view.writable
  /** The provider whose History panel is open, and the window it charts; one at a time. */
  const [openHistory, setOpenHistory] = useState<{ provider: ProviderId; kind: HistoryWindowKind } | undefined>()
  const [keyError, setKeyError] = useState<{ provider: KeyProviderId; message: string } | undefined>()
  const providers = USAGE_PROVIDERS.filter(provider => {
    const status = snapshot.status?.providers[provider]
    return status !== undefined && status.accounts.length > 0 && isMetered(snapshot.status, provider)
  })
  const removeKey = (provider: KeyProviderId): void => {
    if (!window.confirm(tf(t, 'removeKeyConfirm', { provider: shortName(snapshot.status, provider) }))) return
    setKeyError(undefined)
    void call(rpc, 'keysRemove', { provider }).then(
      () => store.refreshStatus(),
      (failure: unknown) => {
        setKeyError({ provider, message: tf(t, 'removeKeyFailed', { message: failure instanceof Error ? failure.message : String(failure) }) })
      },
    )
  }
  return (
    <section className="dsm-footer-block dsm-usage" aria-labelledby="dsm-usage-title" style={{ marginTop: 0, borderTop: 'none', paddingTop: 0 }}>
      <h3 id="dsm-usage-title">{t('usage')}</h3>
      <div className="dsm-row">
        <span className="dsm-grow">{t('showQuotaAs')}</span>
        <Segmented label={t('showQuotaAs')} value={view.display} disabled={readOnly}
          options={[['left', t('displayLeft')], ['used', t('displayUsed')]] as const}
          onChange={display => { void prefs.set({ display }) }} />
      </div>
      <div className="dsm-row">
        <span className="dsm-grow">{t('paceWarnings')}</span>
        <button type="button" role="switch" className="dsm-switch" aria-checked={view.paceWarnings} aria-label={t('paceWarnings')} disabled={readOnly}
          onClick={() => { void prefs.set({ paceWarnings: !view.paceWarnings }) }} />
      </div>
      <div className="dsm-row">
        <span className="dsm-grow">{t('composerUsage')} <span className="dsm-note">{t('composerUsageNote')}</span></span>
        <button type="button" role="switch" className="dsm-switch" aria-checked={view.composer} aria-label={t('composerUsage')} disabled={readOnly}
          onClick={() => { void prefs.set({ composer: !view.composer }) }} />
      </div>
      {providers.length === 0 ? <p className="dsm-muted" style={{ margin: '12px 0 0' }}>{t('usageEmpty')}</p> : null}
      {providers.map(provider => {
        const status = snapshot.status?.providers[provider]
        const split = status === undefined ? undefined : splitAccounts(status)
        if (status === undefined || split === undefined) return null
        const activeUsage = usageOf(snapshot, provider, split.active.key)
        const historyWindow = activeUsage?.windows?.find(window => window.scope === undefined)
        const pinned = view.pinned.includes(provider)
        const pinLabel = pinned ? t('unpin') : t('pin')
        const refreshing = status.accounts.some(a => snapshot.refreshing.has(usageKey(provider, a.key)))
        const readyAt = maxManualReady(snapshot, provider, status)
        const cooling = readyAt !== undefined && readyAt > now
        return (
          <div key={provider} className="dsm-usage-block" style={{ borderTop: '.5px solid var(--dsw-alias-border-l1)', padding: '10px 0' }}>
            <div className="dsm-row" style={{ minHeight: 28 }}>
              <span className="dsm-grow" style={{ fontWeight: 500 }}>{shortName(snapshot.status, provider)}</span>
              {historyWindow !== undefined || openHistory?.provider === provider ? (
                <button type="button" className="dsm-btn dsm-ghost dsm-history-btn" aria-expanded={openHistory?.provider === provider}
                  aria-controls={openHistory?.provider === provider ? `dsm-history-${provider}` : undefined} aria-label={t('history')}
                  data-testid={`usage-history-toggle-button-${provider}`} onClick={() => {
                    if (openHistory?.provider === provider) setOpenHistory(undefined)
                    else if (historyWindow !== undefined) setOpenHistory({ provider, kind: historyWindow.kind })
                  }}>
                  <Icon name="history" size={12} /><span className="dsm-history-btn-label">{t('history')}</span>
                </button>
              ) : null}
              <button type="button" className="dsm-btn dsm-icon dsm-pin" aria-pressed={pinned} title={pinLabel} aria-label={pinLabel} disabled={readOnly}
                onClick={() => { void prefs.togglePinned(provider) }}>
                <Icon name={pinned ? 'pinFilled' : 'pin'} />
              </button>
              {isKey(provider) ? (
                <button type="button" className="dsm-btn dsm-ghost dsm-danger"
                  onClick={() => { removeKey(provider) }}>{t('removeKey')}</button>
              ) : null}
              <button type="button" className={`dsm-btn dsm-icon${refreshing ? ' dsm-spinning' : ''}`} disabled={refreshing || cooling}
                title={cooling ? tf(t, 'refreshedWait', { seconds: Math.ceil((readyAt - now) / 1000) }) : t('refreshUsage')}
                aria-label={tf(t, 'refreshUsageNamed', { name: provider })}
                onClick={() => { void store.refreshUsage('manual', provider) }}>
                <Icon name="refresh" />
              </button>
            </div>
            {keyError?.provider === provider ? <span className="dsm-card-error" role="alert" style={{ display: 'block' }}>{keyError.message}</span> : null}
            <Account t={t} provider={provider} account={split.active} status={status} snapshot={snapshot} prefs={view} now={now} compact
              footer={provider === 'codex' ? <ResetCredits t={t} rpc={rpc} store={store} provider={provider} account={split.active.key} snapshot={snapshot} now={now} /> : undefined} />
            {split.rest.map(account => <Account key={account.key} t={t} provider={provider} account={account} status={status} snapshot={snapshot} prefs={view} now={now} compact
              footer={provider === 'codex' ? <ResetCredits t={t} rpc={rpc} store={store} provider={provider} account={account.key} snapshot={snapshot} now={now} /> : undefined} />)}
            {openHistory?.provider === provider ? (
              <HistoryPanel t={t} rpc={rpc} provider={provider} accounts={status.accounts} activeAccount={split.active.key}
                defaultKind={openHistory.kind} snapshot={snapshot} display={view.display}
                revision={snapshot.status?.usageRevision ?? 0} now={now} />
            ) : null}
          </div>
        )
      })}
      <AddProvider t={t} store={store} rpc={rpc} unconfigured={KEY_PROVIDERS.filter(id => snapshot.status?.keyProviders?.find(v => v.id === id)?.configured !== true)} names={snapshot.status?.keyProviders ?? []} />
    </section>
  )
}

/** The date a reset expires, in the browser's locale. */
function resetDate(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

/**
 * The Codex reset row under one account's meters. It is rendered only when the
 * usage read disclosed a usable credit; prepare and consume are the only calls
 * that can spend one.
 */
function ResetCredits({ t, rpc, store, provider, account, snapshot, now }: {
  t: T; rpc: SurfaceInjected['rpc']; store: SurfaceInjected['store']
  provider: ProviderId; account: string; snapshot: StoreSnapshot; now: number
}) {
  const usage = usageOf(snapshot, provider, account)
  const [confirm, setConfirm] = useState<ResetConfirmation | undefined>()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<ResetConsumeOutcome | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [applied, setApplied] = useState<{ count: number } | undefined>()
  const fetchedAt = usage?.fetchedAt
  const credits = (usage?.resetCredits ?? []).filter(credit => credit.expiresAt === undefined || credit.expiresAt > now)
  const expiries = credits.map(credit => credit.expiresAt).filter((at): at is number => at !== undefined)
  const expiresAt = expiries.length === 0 ? undefined : Math.min(...expiries)

  // A refusal clears on the next usage read. A success note is time-boxed so
  // the refreshed row can take over after the confirmation is read.
  useEffect(() => { setOutcome(undefined) }, [fetchedAt])
  useEffect(() => {
    if (applied === undefined) return
    const timer = setTimeout(() => { setApplied(undefined) }, 10_000)
    return () => { clearTimeout(timer) }
  }, [applied])

  const start = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      setConfirm(await call(rpc, 'prepareReset', { account }))
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const redeem = async (): Promise<void> => {
    if (confirm === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      const result = await call(rpc, 'consumeReset', { account, ticket: confirm.ticket })
      setConfirm(undefined)
      if (result === 'reset' || result === 'already_redeemed') {
        setApplied({ count: credits.length })
        void store.refreshUsage('manual', provider)
      } else {
        setOutcome(result)
      }
    } catch (failure) {
      // The ticket is spent even when the outcome is unknown. Drop the panel
      // and show the Host's warning instead of inviting a blind retry.
      setConfirm(undefined)
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  if (usage === undefined) return null
  if (usage.resetCreditsError !== undefined) {
    return (
      <div className="dsm-reset">
        <p className="dsm-reset-status dsm-warn" role="status">
          <Icon name="alert" size={12} />
          <span>{t('resetUnavailable')} {t('resetRetry')}</span>
        </p>
      </div>
    )
  }
  if (applied !== undefined) {
    const left = Math.max(0, applied.count - 1)
    const leftText = left === 0 ? t('resetNoneLeft') : left === 1 ? t('resetOneLeft') : tf(t, 'resetCountLeft', { count: left })
    return (
      <div className="dsm-reset">
        <p className="dsm-reset-status dsm-ok" role="status">
          <Icon name="check" size={12} />
          <span>{t('resetApplied')}</span>
          <span className="dsm-note">· {leftText}</span>
        </p>
      </div>
    )
  }
  if (outcome === 'nothing_to_reset' || outcome === 'no_credit') {
    const refused = outcome === 'nothing_to_reset'
    return (
      <div className="dsm-reset">
        <p className="dsm-reset-status dsm-warn" role="status">
          <Icon name="alert" size={12} />
          <span>{refused ? t('resetRefused') : t('resetNoCredit')}</span>
          <span className="dsm-note">{refused ? t('resetRefusedNote') : t('resetNoCreditNote')}</span>
        </p>
      </div>
    )
  }
  if (error !== undefined && confirm === undefined && credits.length === 0) {
    return <div className="dsm-reset"><span className="dsm-card-error" role="alert">{error}</span></div>
  }
  if (confirm !== undefined) {
    const body = confirm.creditExpiresAt === undefined
      ? tf(t, 'resetConfirmBodyNoExpiry', { count: credits.length })
      : tf(t, 'resetConfirmBody', { count: credits.length, date: resetDate(confirm.creditExpiresAt) })
    return (
      <div className="dsm-reset">
        <div className="dsm-panel dsm-reset-confirm">
          <span className="dsm-reset-title">{t('resetConfirmTitle')}</span>
          <span className="dsm-note">{body}</span>
          <span className="dsm-note dsm-reset-warning">{t('resetConfirmWarn')}</span>
          <div className="dsm-panel-foot">
            <button type="button" className="dsm-btn dsm-ghost" disabled={busy}
              onClick={() => { setConfirm(undefined); setError(undefined) }}>{t('cancel')}</button>
            <button type="button" className="dsm-btn dsm-primary" disabled={busy}
              onClick={() => { void redeem() }}>{busy ? t('resetBusy') : t('resetUse')}</button>
          </div>
        </div>
      </div>
    )
  }
  if (credits.length === 0) return null
  const note = expiresAt === undefined ? t('resetRowNoteNoExpiry') : tf(t, 'resetRowNote', { date: resetDate(expiresAt) })
  return (
    <div className="dsm-reset">
      <div className="dsm-reset-row">
        <span className="dsm-reset-label">{t('resetCredit')}</span>
        <span className="dsm-tag">{tf(t, 'resetAvailable', { count: credits.length })}</span>
        <span className="dsm-grow"><span className="dsm-note dsm-ellipsis">{note}</span></span>
        <button type="button" className="dsm-btn" disabled={busy} onClick={() => { void start() }}>{t('resetUse')}</button>
      </div>
      {error === undefined ? null : <span className="dsm-card-error" role="alert">{error}</span>}
    </div>
  )
}

/** The hour of a bucket in the browser's locale: "14", "2 PM". */
function timeOfDay(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric' })
}

/**
 * The current bucket takes the window's live reading when it is newer than the
 * stored one, so the chart's end value matches the meter above it. `live` says
 * whether the last column is the live value, which the axis reports as "now".
 * Exported for the chart's test.
 */
export function withLiveReading(points: HistoryPoint[], usage: DisplayUsage | undefined, kind: HistoryWindowKind): { points: HistoryPoint[]; live: boolean } {
  const last = points[points.length - 1]
  const at = usage?.fetchedAt
  const entry = usage?.windows?.find(candidate => candidate.scope === undefined && candidate.kind === kind)
  if (last === undefined || at === undefined || entry === undefined || !Number.isFinite(entry.usedPercent) || at < (last.sampleAt ?? last.at)) {
    return { points, live: false }
  }
  return { points: [...points.slice(0, -1), { ...last, used: entry.usedPercent }], live: true }
}

/** A token count as the footer shows it: "820", "8.2K", "9.8M". */
export function tokenCount(tokens: number): string {
  if (tokens >= 999_500) return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1)}M`
  if (tokens >= 10_000) return `${Math.round(tokens / 1_000)}K`
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`
  return String(Math.round(tokens))
}
/** The range a window opens on: a day of hours, a week of 6-hour buckets, a month of days. */
export function defaultHistoryRange(kind: HistoryWindowKind): HistoryRange {
  return kind === 'session' ? '24h' : kind === 'weekly' ? '7d' : '30d'
}

/** A usage-revision nudge re-reads stored readings at most this often. */
const HISTORY_REREAD_FLOOR_MS = 60_000

/**
 * Rule 11: a changed selection reads at once, and a usage-revision nudge waits
 * out the floor. A dropped nudge is not deferred; the live reading still
 * updates the current column.
 */
export function shouldReadHistory(previous: { key: string; at: number }, key: string, at: number): boolean {
  return previous.key !== key || at - previous.at >= HISTORY_REREAD_FLOOR_MS
}

const HISTORY_RANGES = [['24h', '24h'], ['7d', '7d'], ['30d', '30d']] as const

/**
 * The peak over the stored readings and the live one. The Host's stats stop at
 * the last stored reading; the chart's live column can be higher, and a peak
 * below the current value reads as a bug.
 */
export function historyPeak(storedPeak: number | undefined, points: readonly HistoryPoint[]): number | undefined {
  if (storedPeak === undefined && points.length === 0) return undefined
  return Math.max(storedPeak ?? 0, ...points.map(point => point.used ?? 0))
}

/** One provider's stored history: the selected account and window over the selected range. */
function HistoryPanel({ t, rpc, provider, accounts, activeAccount, defaultKind, snapshot, display, revision, now }: {
  t: T; rpc: SurfaceInjected['rpc']; provider: ProviderId; accounts: readonly AccountStatus[]; activeAccount: string
  defaultKind: HistoryWindowKind; snapshot: StoreSnapshot; display: QuotaDisplay; revision: number; now: number
}) {
  const [selectedAccount, setSelectedAccount] = useState(activeAccount)
  const [selectedKind, setSelectedKind] = useState(defaultKind)
  // A manual range holds for the window it was chosen on; another window opens
  // on its own default.
  const [rangePick, setRangePick] = useState<{ kind: HistoryWindowKind; range: HistoryRange }>()
  const [series, setSeries] = useState<HistorySeries | undefined>()
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [clearing, setClearing] = useState(false)
  const [clearError, setClearError] = useState<string | undefined>()
  // An account or window can disappear while the panel is open: fall back to
  // the active account and the first remaining window.
  const account = accounts.some(candidate => candidate.key === selectedAccount) ? selectedAccount : activeAccount
  const usage = usageOf(snapshot, provider, account)
  const windows = usage?.windows?.filter(candidate => candidate.scope === undefined) ?? []
  const kind = windows.some(candidate => candidate.kind === selectedKind) ? selectedKind : windows[0]?.kind ?? selectedKind
  const range = rangePick?.kind === kind ? rangePick.range : defaultHistoryRange(kind)
  const lastRead = useRef({ key: '', at: 0 })
  const request = useRef(0)
  useEffect(() => {
    const key = account + '|' + kind + '|' + range + '|' + reload
    const changed = lastRead.current.key !== key
    const at = Date.now()
    if (!shouldReadHistory(lastRead.current, key, at)) return
    lastRead.current = { key, at }
    const id = ++request.current
    if (changed) setSeries(undefined)
    setFailed(false)
    call(rpc, 'history', { provider, account, window: kind, range, offsetMinutes: -new Date().getTimezoneOffset() }).then(
      value => { if (id === request.current) setSeries(value) },
      () => { if (id === request.current) setFailed(true) },
    )
  }, [rpc, provider, account, kind, range, reload, revision])
  // The live meter can go away while the panel is open: the chart then ends at
  // the last stored reading and the axis names its time, as the plan says.
  const liveWindow = windows.find(candidate => candidate.kind === kind)
  const label = kindLabel(t, kind, liveWindow?.durationMs)
  const chart = series === undefined ? undefined : withLiveReading(series.points, usage, kind)
  const current = liveWindow === undefined ? undefined : pace(liveWindow, now)
  const value = liveWindow === undefined ? undefined : displayPercent(liveWindow, display)
  const filled = chart?.points.filter(point => point.used !== undefined) ?? []
  const axis = (at: number): string => range === '24h'
    ? timeOfDay(at)
    : new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const shareKey = range === '24h' ? 'historyShareHour' : range === '7d' ? 'historyShare6h' : 'historyShareDay'
  const share = tf(t, shareKey, { window: label })
  // A range that starts before the first stored reading draws mostly empty
  // columns; say when recording started so the gap is not read as a failure.
  const step = series === undefined || series.points.length < 2 ? 0 : series.points[1]!.at - series.points[0]!.at
  const since = series !== undefined && step > 0 && filled.length >= 2 && filled[0]!.at - series.points[0]!.at >= 2 * step
    ? tf(t, 'historySince', { time: axis(filled[0]!.at) })
    : undefined
  const note = since === undefined ? share : `${share} · ${since}`
  const rate = series?.stats.ratePerHour
  const average = series?.stats.averagePerHour
  const peak = series === undefined ? undefined : historyPeak(series.stats.peakPercent, filled)
  const week = series?.stats.weekPercent
  const noteId = `history-${provider}-note`
  const cache = series?.stats.cache
  const accountName = accounts.find(candidate => candidate.key === account)?.account ?? account
  const clear = async (): Promise<void> => {
    if (!window.confirm(tf(t, 'historyClearConfirm', { account: accountName }))) return
    setClearing(true)
    setClearError(undefined)
    try {
      await call(rpc, 'historyClear', { provider, account })
      setReload(count => count + 1)
    } catch (failure) {
      setClearError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setClearing(false)
    }
  }
  return (
    <div className="dsm-panel dsm-history" id={`dsm-history-${provider}`}>
      <div className="dsm-history-head">
        <span className="dsm-history-title">{t('history')}</span>
        <div className="dsm-history-controls">
          {accounts.length < 2 ? null : (
            <select className="dsm-select" aria-label={t('historyAccount')} data-testid="usage-history-account-select" value={account} onChange={event => { setSelectedAccount(event.target.value) }}>
              {accounts.map(candidate => <option key={candidate.key} value={candidate.key}>{candidate.account ?? candidate.key}</option>)}
            </select>
          )}
          {windows.length < 2 ? null : (
            <select className="dsm-select" aria-label={t('historyWindow')} data-testid="usage-history-window-select" value={kind} onChange={event => {
              const next = event.target.value
              if (next === 'session' || next === 'weekly' || next === 'other') setSelectedKind(next)
            }}>
              {windows.map(candidate => <option key={candidate.kind} value={candidate.kind}>{tf(t, 'historyWindowNamed', { window: kindLabel(t, candidate.kind, candidate.durationMs) })}</option>)}
            </select>
          )}
          <Segmented label={t('historyRange')} value={range} disabled={false} options={HISTORY_RANGES} testId="usage-history-range-button" onChange={next => { setRangePick({ kind, range: next }) }} />
        </div>
      </div>
      <span className="dsm-note" id={noteId}>{note}</span>
      {failed ? (
        <div className="dsm-history-state" role="status" data-testid="usage-history-error">
          <span>{t('historyUnavailable')}</span>
          <button type="button" className="dsm-btn dsm-ghost" data-testid="usage-history-retry-button" onClick={() => { setReload(count => count + 1) }}>{t('historyRetry')}</button>
        </div>
      ) : chart === undefined ? (
        <p className="dsm-history-state" role="status" data-testid="usage-history-loading">{t('historyLoading')}</p>
      ) : filled.length < 2 ? (
        <p className="dsm-history-state" data-testid="usage-history-empty">{t('historyEmpty')}</p>
      ) : (
        <div className="dsm-chart-row">
          <span className="dsm-chart-label">{label}</span>
          <div className="dsm-chart-body">
            <div className="dsm-chart" role="img" aria-labelledby={noteId} data-testid="usage-history-chart">
              {chart.points.map((point, index) => (
                <span key={point.at} className={`dsm-chart-col${index === chart.points.length - 1 && current !== undefined ? ` dsm-${current.state}` : ''}`}>
                  {point.used === undefined ? null : <i style={{ height: `${Math.max(0, Math.min(100, point.used))}%` }} />}
                </span>
              ))}
            </div>
            <div className="dsm-chart-axis">
              <span>{axis(chart.points[0]?.at ?? now)}</span>
              <span>{axis(chart.points[Math.floor(chart.points.length / 2)]?.at ?? now)}</span>
              <span>{chart.live ? t('now') : axis(filled[filled.length - 1]?.at ?? now)}</span>
            </div>
          </div>
          <span className="dsm-chart-value">{value === undefined ? '–' : `${value}%`}</span>
        </div>
      )}
      {failed || chart === undefined || filled.length < 2 ? null : (
        <div className="dsm-history-stats" data-testid="usage-history-stats">
          {rate === undefined ? null : <span><b>{rate.toFixed(1)}%</b>{t('historyPerHour')} {t('now')}</span>}
          {average === undefined ? null : <span><b>{Math.round(average)}%</b>{t('historyPerHour')} {t('historyAvg')}</span>}
          {peak === undefined ? null : <span>{t('historyPeak')} <b>{Math.round(peak)}%</b></span>}
          {week === undefined ? null : <span><b>{week > 0 ? '+' : ''}{Math.round(week)}%</b> {t('historyVsLastWeek')}</span>}
        </div>
      )}
      <div className="dsm-history-foot">
        {cache === undefined ? null : (
          <span className="dsm-history-cache" data-testid="usage-history-cache">
            {tf(t, 'historyCache', { percent: cache.percent })}
            {' · '}
            {tf(t, 'historyTokensRead', { count: tokenCount(cache.read) })}
            {' · '}
            {tf(t, 'historyTokensWritten', { count: tokenCount(cache.write) })}
          </span>
        )}
        {clearError === undefined ? null : <span className="dsm-card-error" role="alert">{clearError}</span>}
        <button type="button" className="dsm-btn dsm-ghost dsm-danger dsm-history-clear" data-testid="usage-history-clear-button"
          disabled={clearing} onClick={() => { void clear() }}>{t('historyClear')}</button>
      </div>
    </div>
  )
}

const isKey = (provider: ProviderId): provider is KeyProviderId => (KEY_PROVIDERS as readonly string[]).includes(provider)

function AddProvider({ t, store, rpc, unconfigured, names }: {
  t: SurfaceInjected['t']; store: SurfaceInjected['store']; rpc: SurfaceInjected['rpc']
  unconfigured: readonly KeyProviderId[]; names: readonly { id: KeyProviderId; name: string }[]
}) {
  const [picked, setPicked] = useState<KeyProviderId | undefined>()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  if (unconfigured.length === 0) return null
  const save = async (id: KeyProviderId): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await call(rpc, 'keysSet', { provider: id, key })
      setKey('')
      setPicked(undefined)
      await store.refreshStatus()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  const nameOf = (id: KeyProviderId): string => names.find(v => v.id === id)?.name ?? id
  return (
    <div className="dsm-usage-block" style={{ borderTop: '.5px solid var(--dsw-alias-border-l1)', padding: '10px 0' }}>
      <div className="dsm-add">
        <span className="dsm-muted">{t('addProvider')}</span>
        <div className="dsm-add-options">
          {unconfigured.map(id => (
            <button key={id} type="button" className="dsm-btn" aria-pressed={picked === id} onClick={() => { setPicked(picked === id ? undefined : id); setError(undefined) }}>{nameOf(id)}</button>
          ))}
        </div>
      </div>
      {picked === undefined ? null : (
        <div className="dsm-panel" style={{ paddingTop: 8 }}>
          <input className="dsm-input" type="password" autoComplete="off" value={key} placeholder={t('apiKey')} aria-label={`${nameOf(picked)} ${t('apiKey')}`}
            onChange={event => { setKey(event.target.value) }} />
          <div className="dsm-panel-foot">
            <span className="dsm-note" role="status" style={{ marginRight: 'auto' }}>{busy ? t('keyChecking') : error ?? t('keyHelp')}</span>
            <button type="button" className="dsm-btn dsm-ghost" onClick={() => { setPicked(undefined); setKey(''); setError(undefined) }}>{t('cancel')}</button>
            <button type="button" className="dsm-btn dsm-primary" disabled={busy || key.trim() === ''} onClick={() => { void save(picked) }}>{t('addKey')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
