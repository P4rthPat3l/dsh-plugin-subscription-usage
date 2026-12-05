/**
 * Session warming control: a compact chip in the session header action row and
 * a portal popover with the duration choice, current check state and account
 * warning. It renders only for a Claude session whose host reports a warmable
 * captured request.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConnectionHandle } from '@deepseek-ai/dsh-api-remotes/client'
import { call } from './rpc.js'
import type { WarmStatusValue } from './rpc.js'
import { en, format } from './locales.js'
import type { SubscriptionsKey } from './locales.js'
import { useNow } from './hooks.js'
import type { CurrentModelSource } from './Gauge.js'

/** Host calls backing the chip. */
export interface WarmChipInjected {
  loadWarm: () => Promise<WarmStatusValue>
  setWarm: (minutes: number) => Promise<WarmStatusValue>
  clearWarm: () => Promise<WarmStatusValue>
  /** The session's current model selection, so a Claude session shows the chip before its first request. */
  currentModel?: CurrentModelSource
}

/** The slot's runtime props plus the injected host calls and locale seat. */
type WarmChipProps = PropsRuntime<'conversation.session.header.actions'>
  & Partial<WarmChipInjected>
  & Partial<PropsLocale<'subscription-models'>>

const POLL_INTERVAL_MS = 3000
const PANEL_WIDTH = 340
const DURATIONS: readonly number[] = [30, 60, 120, 180, 300]
const noSubscribe = (): (() => void) => () => undefined

function fallbackTranslate(key: SubscriptionsKey): string {
  return en[key]
}

function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 60_000))
  if (total >= 60 && total % 60 === 0) return total / 60 + 'h'
  if (total >= 60) return Math.floor(total / 60) + 'h ' + (total % 60) + 'm'
  return total + 'm'
}

function minutesLabel(t: (key: SubscriptionsKey) => string, minutes: number): string {
  if (minutes % 60 === 0) return format(t('warmHours'), { count: minutes / 60 })
  return format(t('warmMinutes'), { count: minutes })
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** Build the loader half of the inject face from the shared RPC. */
export function createWarmLoader(connection: ConnectionHandle, sessionId: string): WarmChipInjected['loadWarm'] {
  return () => call(connection.rpc, 'warmStatus', { sessionId })
}

/** Build the setter half of the inject face from the shared RPC. */
export function createWarmSetter(connection: ConnectionHandle, sessionId: string): WarmChipInjected['setWarm'] {
  return minutes => call(connection.rpc, 'warmSet', { sessionId, minutes })
}

/** Build the clear half of the inject face from the shared RPC. */
export function createWarmClearer(connection: ConnectionHandle, sessionId: string): WarmChipInjected['clearWarm'] {
  return () => call(connection.rpc, 'warmClear', { sessionId })
}

export function WarmChip({ loadWarm, setWarm, clearWarm, currentModel, t }: WarmChipProps) {
  const translate = t ?? fallbackTranslate
  const provider = useSyncExternalStore(currentModel?.subscribe ?? noSubscribe, () => currentModel?.getSnapshot().current?.provider)
  const [status, setStatus] = useState<WarmStatusValue | null>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ left: number; top: number }>()
  const [busy, setBusy] = useState(false)
  const [pick, setPick] = useState(120)
  const [custom, setCustom] = useState(false)
  const [customValue, setCustomValue] = useState('120')
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const now = useNow(30_000)
  const loadRef = useRef(loadWarm)
  loadRef.current = loadWarm
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    if (loadWarm === undefined) return
    let cancelled = false
    let inflight = false
    const reload = (): void => {
      if (inflight || cancelled) return
      inflight = true
      void loadRef.current?.().then(next => {
        if (!cancelled && mounted.current) setStatus(next)
      }).catch(() => undefined).finally(() => { inflight = false })
    }
    reload()
    const timer = setInterval(reload, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      mounted.current = false
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: MouseEvent): void => {
      if (!panel.current?.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeEscape = (event: KeyboardEvent): void => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    return () => {
      document.removeEventListener('mousedown', closeOutside)
      document.removeEventListener('keydown', closeEscape)
    }
  }, [open])

  useEffect(() => {
    if (status === null) return
    setPick(status.minutes)
    if (!DURATIONS.includes(status.minutes)) {
      setCustom(true)
      setCustomValue(String(status.minutes))
    }
  }, [status?.minutes])

  if (loadWarm === undefined || setWarm === undefined || clearWarm === undefined) return null
  // Show the control on a Claude session even before the first request, so the
  // user can discover it. Other providers have no warmable cache here.
  if (provider !== 'claude' || status === null) return null

  const state = status.enabled ? status.state : 'off'
  const label = state === 'off'
    ? translate('warm')
    : state === 'armed'
      ? translate('warmArmed')
      : state === 'miss'
        ? translate('warmLost')
        : state === 'paused'
          ? translate('warmPaused')
          : state === 'expired'
            ? translate('warmEnded')
            : format(translate('warmActive'), { time: duration((status.warmUntil ?? now) - now) })

  const show = (): void => {
    const rect = anchor.current?.getBoundingClientRect()
    if (rect === undefined) return
    const height = 440
    const left = Math.min(Math.max(8, rect.left - 12), window.innerWidth - PANEL_WIDTH - 8)
    const below = rect.bottom + 8
    const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 8) : below
    setPosition({ left, top })
    setOpen(true)
    void loadRef.current?.().then(next => { if (mounted.current) setStatus(next) }).catch(() => undefined)
  }

  const apply = (minutes: number): void => {
    if (busy) return
    setBusy(true)
    void setWarm(minutes).then(next => {
      if (!mounted.current) return
      setStatus(next)
      setBusy(false)
      setOpen(true)
    }, () => { if (mounted.current) setBusy(false) })
  }

  const stop = (): void => {
    if (busy) return
    setBusy(true)
    void clearWarm().then(next => {
      if (!mounted.current) return
      setStatus(next)
      setBusy(false)
    }, () => { if (mounted.current) setBusy(false) })
  }

  const choose = (minutes: number): void => {
    setPick(minutes)
    setCustom(minutes !== 30 && minutes !== 60 && minutes !== 120 && minutes !== 180 && minutes !== 300)
  }

  const numeric = Number(customValue)
  const wanted = Number.isFinite(numeric) ? Math.round(numeric) : status.defaultMinutes
  const effective = custom ? Math.max(30, Math.min(status.maxMinutes, wanted)) : pick

  return (
    <>
      <button ref={anchor} type="button" className={'dsm-warm-chip dsm-warm-' + state} aria-haspopup="dialog"
        aria-expanded={open} title={translate('warmTitle')} data-testid="session-warm-chip-button" onClick={show}>
        <span className="dsm-warm-flame" aria-hidden="true">&#9670;</span>
        <span>{label}</span>
      </button>
      {open && position !== undefined ? createPortal(
        <div ref={panel} className="dsm-warm-pop" role="dialog" aria-label={translate('warmTitle')}
          style={{ left: position.left, top: position.top }} data-testid="session-warm-popover">
          <div className="dsm-warm-head">
            <b>{translate('warmTitle')}</b>
            <button type="button" className="dsm-warm-close" aria-label={translate('warmDismiss')} onClick={() => setOpen(false)}>x</button>
          </div>
          <div className="dsm-warm-context">{[status.modelLabel ?? status.model ?? 'Claude', status.accountLabel ?? (status.account?.startsWith('token-') ? undefined : status.account)].filter(Boolean).join(' · ')}</div>

          {state === 'miss' ? (
            <div className="dsm-warm-status dsm-warm-miss">
              <div className="dsm-warm-status-title">{translate('warmLost')}</div>
              <div>{translate('warmLostBody')}</div>
            </div>
          ) : status.enabled ? (
            <div className="dsm-warm-status">
              <div className="dsm-warm-status-title">
                {status.warmUntil === undefined ? translate('warmArmed') : format(translate('warmUntil'), { time: clock(status.warmUntil) })}
              </div>
              {status.nextPingAt === undefined ? null : <div>{format(translate('warmNext'), { time: duration(status.nextPingAt - now) })}</div>}
              <div>{format(translate('warmChecks'), { count: status.pings, read: status.readTokens.toLocaleString() })}</div>
              {status.supported ? null : <div className="dsm-warm-reason">{translate('warmSendFirst')}</div>}
              {status.reason === undefined ? null : <div className="dsm-warm-reason">{status.reason}</div>}
            </div>
          ) : (
            <div className="dsm-warm-status dsm-warm-off">
              <div>{translate('warmNote')}</div>
              {status.supported ? null : <div className="dsm-warm-reason">{status.visible ? translate('warmUnsupported') : translate('warmSendFirst')}</div>}
            </div>
          )}

          <div className="dsm-warm-for">{translate('warmFor')}</div>
          <div className="dsm-warm-durations">
            {DURATIONS.map(minutes => (
              <button key={minutes} type="button" className="dsm-warm-duration" aria-pressed={!custom && pick === minutes}
                data-testid={'session-warm-duration-' + minutes} disabled={busy} onClick={() => choose(minutes)}>
                {minutesLabel(translate, minutes)}
              </button>
            ))}
            <button type="button" className="dsm-warm-duration" aria-pressed={custom} disabled={busy}
              data-testid="session-warm-duration-custom" onClick={() => setCustom(true)}>{translate('warmCustom')}</button>
          </div>
          {custom ? (
            <input className="dsm-warm-custom" type="number" min={30} max={status.maxMinutes} step={30} value={customValue}
              aria-label={translate('warmCustom')} onChange={event => setCustomValue(event.target.value)} />
          ) : null}

          <div className="dsm-warm-actions">
            <button type="button" className="dsm-warm-primary" disabled={busy || !status.supported}
              data-testid="session-warm-start-button" onClick={() => apply(effective)}>
              {status.enabled ? translate('warmUpdate') : format(translate('warmStart'), { time: minutesLabel(translate, effective) })}
            </button>
            {status.enabled ? (
              <button type="button" className="dsm-warm-stop" disabled={busy} data-testid="session-warm-stop-button"
                onClick={stop}>{translate('warmStop')}</button>
            ) : null}
          </div>

          {status.accounts > 1 ? <div className="dsm-warm-warning">{translate('warmAccountWarning')}</div> : null}
        </div>,
        document.body,
      ) : null}
    </>
  )
}
