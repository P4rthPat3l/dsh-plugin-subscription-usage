/**
 * OpenCode Go plan usage from `opencode.ai/zen/go/v1/usage`.
 *
 * OpenCode Go is a DSH provider of its own, so this plugin never routes it. The
 * key is therefore not pasted here: it is the credential DSH already resolves
 * for its `opencode-go` route, read through the credential service so a
 * rotated key reaches the next usage read without a restart.
 */
import type { CredentialRef, ResolvedCredential } from '@deepseek-ai/dsh-credentials'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { FetchFn, ProviderUsage, UsageWindow } from '../providers/common.js'
import { clampPercent, finite, isRecord, timestamp } from './common.js'

const URL = 'https://opencode.ai/zen/go/v1/usage'
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/**
 * The credential references DSH's `opencode-go` route reads: the one its
 * profile names (the default derivation is `<ROUTE>_API_KEY`), then pi-ai's
 * own `OPENCODE_API_KEY`.
 */
export const OPENCODE_GO_KEY_REFS = ['OPENCODE_GO_API_KEY', 'OPENCODE_API_KEY'] as const

/** The three windows the endpoint reports, named as it names them. */
const WINDOWS: readonly { field: string; kind: UsageWindow['kind']; durationMs: number }[] = [
  { field: 'rolling', kind: 'session', durationMs: 5 * HOUR_MS },
  { field: 'weekly', kind: 'weekly', durationMs: 7 * DAY_MS },
  { field: 'monthly', kind: 'other', durationMs: 30 * DAY_MS },
]

/**
 * Read the allowance from one usage reply.
 * @throws when the reply carries no readable window.
 */
export function parseOpencodeGoUsage(payload: unknown): ProviderUsage {
  if (!isRecord(payload)) throw new Error('OpenCode Go returned no object')
  const usage = isRecord(payload.usage) ? payload.usage : {}
  const windows: UsageWindow[] = []
  for (const window of WINDOWS) {
    const entry = usage[window.field]
    if (!isRecord(entry)) continue
    const percent = finite(entry.percent)
    if (percent === undefined) continue
    const resetsAt = timestamp(entry.resetsAt)
    windows.push({
      kind: window.kind,
      usedPercent: clampPercent(percent),
      durationMs: window.durationMs,
      ...resetsAt === undefined ? {} : { resetsAt },
    })
  }
  if (windows.length === 0) throw new Error('OpenCode Go usage data could not be parsed')
  return { supported: true, windows }
}

/** The part of the credential service this module reads, so a test needs no provider. */
export interface CredentialResolver {
  resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined>
}

/** The first configured key for the OpenCode Go route, or undefined. */
export async function resolveOpencodeGoKey(credentials: CredentialResolver | undefined): Promise<string | undefined> {
  if (credentials === undefined) return undefined
  for (const name of OPENCODE_GO_KEY_REFS) {
    const hit = await credentials.resolve(credentialRef(name))
    if (hit !== undefined && hit.value !== '') return hit.value
  }
  return undefined
}

/**
 * Fetch one usage snapshot.
 * @throws on a rejected key, a workspace without Go, or an unreadable reply.
 */
export async function fetchOpencodeGoUsage(key: string, fetchFn: FetchFn, signal: AbortSignal): Promise<ProviderUsage> {
  const response = await fetchFn(URL, {
    headers: { authorization: `Bearer ${key}`, accept: 'application/json', 'user-agent': 'dsh-plugin-subscription-usage' },
    signal,
  })
  // 401 is the key; 403 is a workspace that does not subscribe to Go.
  if (response.status === 401) throw new Error('OpenCode Go rejected the API key (HTTP 401)')
  if (response.status === 403) throw new Error('This OpenCode workspace has no Go subscription')
  if (!response.ok) throw new Error(`OpenCode Go returned HTTP ${response.status}`)
  return parseOpencodeGoUsage(await response.json())
}
