import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { PromptCacheTtl } from '../translate/anthropic.js'

/** Where one warmed session is in its life cycle. */
export type WarmState = 'armed' | 'warming' | 'miss' | 'paused' | 'expired'

/** The final request body captured from the Claude adapter. */
export interface CapturedWarmRequest {
  sessionId: string
  account: string
  model: string
  ttl?: PromptCacheTtl
  body: string
  at: number
}

/** One warm request's outcome, as the adapter reports it. */
export type WarmResult =
  | { kind: 'hit'; usage: TokenUsage }
  | { kind: 'miss'; usage: TokenUsage }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'rate-limited'; retryAfterMs?: number }
  | { kind: 'auth'; message: string }
  | { kind: 'error'; status?: number; message: string }

/** The client-facing status of one session's warm window. */
export interface WarmStatusValue {
  /** Whether the chip should render at all. */
  visible: boolean
  /** Whether the captured body can be kept warm. */
  supported: boolean
  enabled: boolean
  state: WarmState
  minutes: number
  defaultMinutes: number
  maxMinutes: number
  warmUntil?: number
  nextPingAt?: number
  account?: string
  accountLabel?: string
  model?: string
  modelLabel?: string
  pings: number
  readTokens: number
  writeTokens: number
  misses: number
  /** Number of signed-in Claude accounts; more than one adds a warning. */
  accounts: number
  reason?: string
}

/** Host operations behind the warmStatus, warmSet and warmClear endpoints. */
export interface WarmController {
  status(sessionId: string): Promise<WarmStatusValue>
  set(sessionId: string, minutes: number): Promise<WarmStatusValue>
  clear(sessionId: string): Promise<WarmStatusValue>
}
