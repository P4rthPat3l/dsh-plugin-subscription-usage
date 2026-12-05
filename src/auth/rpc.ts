/**
 * The `subscriptions-auth` host RPC endpoints the web Settings page drives.
 * They are mounted as exact POST Fetch routes on the shared `/api` channel
 * (`/api/subscriptions-auth.<endpoint>`) and registered only when a host
 * `connection` service exists (the web profile); headless compositions load
 * the plugin without it. All business outcomes are returned as RpcResult
 * values; handlers never throw.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import type { RpcResult } from '../compat.js'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { PROVIDER_IDS, PROVIDER_SHORT_NAMES, type ProviderId } from './store.js'
import type { ProviderUsage } from '../providers/common.js'
import type { UsageReadReason } from '../usage/service.js'
import type { HistoryQuery, HistoryRange, HistorySeries, HistoryWindowKind } from '../usage/history.js'
import { isCredentialProviderId, isKeyProviderId, KEY_ACCOUNT, KEY_PROVIDER_IDS } from '../usage-providers/index.js'
import type { CredentialProviderId, CredentialProviderView, KeyProviderId, KeyProviderView, UsageProviderId } from '../usage-providers/index.js'
import type { ProxyConfigView, ProxyDraft, ProxyInput, ProxyTestResult } from '../http.js'
import type { CliVersion } from '../providers/npm-cli-version.js'
import type { WarmController, WarmStatusValue } from '../warming/types.js'

/** Internal endpoint dispatcher used after the host authenticates an exact Fetch route. */
export type SubscriptionsRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
) => Promise<RpcResult<unknown>>

/**
 * Endpoint-name prefix under the shared `/api` channel: endpoint `status`
 * is served at `/api/subscriptions-auth.status`. The browser half calls
 * `rpc.call('/api', 'subscriptions-auth.status', payload)`.
 */
export const SUBSCRIPTIONS_AUTH_PREFIX = 'subscriptions-auth.'

/**
 * Every endpoint {@link dispatch} answers; each gets one exact Fetch route.
 * Kept in one place so the route table and the switch cannot drift apart.
 */
export const SUBSCRIPTIONS_AUTH_ENDPOINTS = [
  'providerSettings', 'setProviderSettings',
  'status', 'login', 'manual', 'cancel', 'logout', 'setDefault', 'usage', 'history', 'historyClear',
  'image', 'video', 'prepareReset', 'consumeReset',
  'speed', 'setSpeed',
  'warmStatus', 'warmSet', 'warmClear',
  'proxyGet', 'proxySet', 'proxyTest',
  'keysSet', 'keysRemove',
  'modelDefaults', 'setModelDefault',
] as const

/** Media types the attachment store accepts (ImageMediaType). */
const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

/** Decoded image bytes returned by the `image` endpoint. */
export interface ImageBytesResult {
  mediaType: string
  dataBase64: string
}

/** Decoded video bytes returned by the `video` endpoint. */
export interface VideoBytesResult {
  mediaType: string
  dataBase64: string
}

/** Bare MP4 file names the `video` endpoint accepts (no path separators). */
const VIDEO_NAME_PATTERN = /^[\w.-]+\.mp4$/

/** One session's speed choice: standard routing or the fast (priority) tier. */
export type SpeedTier = 'standard' | 'fast'

/** `speed` endpoint value: the session's choice plus the visibility list. */
export interface SpeedState {
  /** Explicit session speed, or the subagent's model default when supplied. */
  tier: SpeedTier
  /** Codex model ids whose catalog advertises a fast tier. */
  fastModels: string[]
}

/** Session overrides plus persisted subagent model defaults. */
export interface SpeedController {
  /** Pass the current Codex model to resolve a subagent's default speed. */
  speed(sessionId: string, model?: string): Promise<SpeedState>
  /** Set the session override and remember it for this model across restarts when supplied. */
  setSpeed(sessionId: string, tier: SpeedTier, model?: string): Promise<void>
}

/** One logged-in account, as rendered by the Settings page. */
export interface AccountStatus {
  /** Stable account key (store identity). */
  key: string
  /** Display identity (email / login), when known. */
  account?: string
  /** Epoch milliseconds at which the stored access token expires. */
  expiresAt?: number
  /** Plan name the session carries (codex planType / claude subscriptionType), when known. */
  plan?: string
  /** Whether direct (non-pool) routes serve this account. */
  isDefault: boolean
}

/** Login state of one provider, as rendered by the Settings page. */
export interface ProviderStatus {
  /** Short name for compact surfaces; attached by the status RPC. */
  shortName?: string
  /** Whether the provider reports usage at all; attached by the status RPC. */
  metered?: boolean
  /** The account that served this session's latest request, else the provider's latest. */
  servingAccount?: string
  /** Model count of the saved catalog. */
  catalogSize?: number
  /** Saved picker visibility, attached by the status RPC from local preferences. */
  visibleModels?: string[]
  displayName?: string
  /** Whether a login attempt is currently waiting for its code. */
  busy: boolean
  /** Logged-in accounts, default first. */
  accounts: AccountStatus[]
  /** The last login error, shown until the next success. */
  detail?: string
  /** The CLI version this route presents (Codex, Claude), and where it came from. */
  clientVersion?: CliVersion
}

/** How a Claude login should acquire credentials (other providers ignore it). */
export type LoginMethod = 'oauth' | 'keychain'

/** Proxy config operations behind the `proxyGet/proxySet/proxyTest` endpoints. */
export interface ProxyConfigController {
  /** Current proxy configuration (secrets omitted). */
  get(): Promise<ProxyConfigView>
  /** Validate, persist, and apply one config. */
  set(input: ProxyInput): Promise<ProxyConfigView>
  /** Probe one destination through the draft (unsaved) or stored proxy. */
  test(payload: { url?: string; proxy?: ProxyDraft }): Promise<ProxyTestResult>
}

/** One model's default-effort picker state, as rendered by the Settings page. */
export interface ModelDefaultView {
  /** Wire model id. */
  id: string
  /** Human-readable display name. */
  name: string
  /** Advertised effort levels, in catalog order (empty when the model has no reasoning). */
  efforts: { id: string; name: string }[]
  /** The user-configured default effort, when set. */
  configured?: string
}

/** One provider's default-effort picker state. */
export interface ModelDefaultsCatalog {
  /** The subscription provider route. */
  provider: ProviderId
  /** Models the picker can configure, in catalog order. */
  models: ModelDefaultView[]
}

/** Per-account catalog returned by providerSettings, including providers without usage APIs. */
export interface ProviderAccountCatalog {
  key: string
  /** Original identity; the editable alias lives in settings.accounts[key].alias. */
  label: string
  models: { id: string; name: string }[]
  unavailable?: boolean
}

/** Provider and account preference operations behind providerSettings/setProviderSettings. */
export interface ProviderSettingsController {
  /** Local preferences only: status must not fetch a model catalog. */
  displayName?(provider: ProviderId): string | undefined
  /** Local picker selection, without triggering model discovery. */
  visibleModels?(provider: ProviderId): string[] | undefined
  /** Model count of the saved catalog, read from disk without discovery. */
  catalogSize?(provider: ProviderId): Promise<number | undefined>
  get(provider: ProviderId, force: boolean): Promise<unknown>
  set(provider: ProviderId, settings: unknown): Promise<void>
}

export interface ModelDefaultsController {
  /** Per-provider picker state for the Settings page. */
  catalog(force?: boolean): Promise<ModelDefaultsCatalog[]>
  /** Set one model's configured default effort; undefined clears the override. */
  set(provider: ProviderId, model: string, effort: string | undefined): Promise<void>
}

/** Provider-agnostic auth operations the RPC handler delegates to. */
export interface AuthController {
  prepareReset?(account: string, signal: AbortSignal): Promise<unknown>
  consumeReset?(account: string, ticket: string, signal: AbortSignal): Promise<unknown>
  /** Current status of one provider. */
  status(provider: ProviderId, sessionId?: string): Promise<ProviderStatus>
  /** Bumped on every usage or serving-account change, so clients know to re-read. */
  usageRevision?(): number
  /** Whether this provider has a usage endpoint in this composition. */
  hasUsage?(provider: ProviderId): boolean
  /** Key providers (Z.ai, Ollama Cloud, Kimi Code) with whether a key is stored. */
  keyProviders?(): Promise<KeyProviderView[]>
  /** Usage-only providers whose key DSH already resolves (OpenCode Go). */
  credentialProviders?(): Promise<CredentialProviderView[]>
  /** Check a key with one usage read, then store it. */
  setKey?(id: KeyProviderId, key: string): Promise<void>
  removeKey?(id: KeyProviderId): Promise<void>
  /**
   * Start a background login attempt.
   * @param provider - the provider route.
   * @param method - Claude only: force the OAuth browser flow or the Claude
   *   Code credential import; omitted keeps the auto behavior (import when
   *   available, else OAuth).
   * @returns the authorize URL for the user's browser; device-flow providers
   *   (copilot) also return the `userCode` the user types at that URL.
   * @throws when an attempt is already running for this provider.
   */
  login(provider: ProviderId, method?: LoginMethod): Promise<{ authorizeUrl: string; userCode?: string }>
  /**
   * Feed a pasted callback URL or bare code into the pending attempt.
   * @throws when no attempt is pending or the input is unusable.
   */
  manual(provider: ProviderId, input: string): Promise<void>
  /** Abort the pending attempt; a no-op when none is pending. */
  cancel(provider: ProviderId): Promise<void>
  /** Delete one account's stored session. */
  logout(provider: ProviderId, account: string): Promise<void>
  /** Pin the account direct (non-pool) routes serve. */
  setDefault(provider: ProviderId, account: string): Promise<void>
  /**
   * Current subscription usage of one account.
   * @param signal - caller cancellation from the RPC transport.
   * @param force - bypass a fresh cached snapshot for an honest re-check
   *   (the manual Refresh button); a live failure cooldown still applies.
   * @returns `{ supported: false }` when the provider has no usage endpoint.
   * @throws when logged out or the usage lookup fails.
   */
  usage(provider: UsageProviderId, account: string, signal: AbortSignal, force?: boolean, reason?: UsageReadReason): Promise<ProviderUsage>
  /**
   * Stored quota readings of one account and window over one range.
   * @returns the range in that range's buckets (1 hour, 6 hours, 1 day) and the
   *   stats beside it; this never calls a provider.
   */
  history?(query: HistoryQuery): Promise<HistorySeries>
  /** Drop one account's stored readings and token lines. */
  historyClear?(provider: UsageProviderId, account: string): Promise<void>
  /**
   * Read one image attachment's bytes for inline display.
   * @param ref - the full durable reference (`readImage` verifies against it).
   * @param signal - caller cancellation from the RPC transport.
   * @returns the media type and base64-encoded bytes.
   * @throws when no attachment service is mounted or the read fails.
   */
  readImage(ref: ImageAttachmentRef, signal: AbortSignal): Promise<ImageBytesResult>
  /**
   * Read one generated video's bytes for inline playback.
   * @param name - bare MP4 file name inside the plugin's videos directory
   *   (validated against {@link VIDEO_NAME_PATTERN}; never a path).
   * @param signal - caller cancellation from the RPC transport.
   * @returns the media type and base64-encoded bytes.
   * @throws when the file does not exist or cannot be read.
   */
  readVideo(name: string, signal: AbortSignal): Promise<VideoBytesResult>
}

/** Payload carried no usable provider id — an RPC client bug, not a server failure. */
export class BadRequest extends Error {}

/**
 * Structural face of `connection.fetch.register` shared by both dsh lines.
 * The 0.1.2-alpha typings list only `GET`/`HEAD` methods and no
 * `requestBody`, while the 0.1.5 line adds `POST` plus the body mode; the
 * runtime on both lines dispatches any declared method to the exact route,
 * so the route is typed here rather than against either line's declaration.
 */
interface FetchRouteCompat {
  readonly path: string
  readonly methods: readonly ('GET' | 'HEAD' | 'POST')[]
  /** Buffered: the bridge aggregates the JSON body before `fetch` runs (0.1.5+; ignored earlier). */
  readonly requestBody: 'buffered'
  readonly fetch: (request: Request) => Promise<Response>
}

type FetchRegisterCompat = (route: FetchRouteCompat) => () => Promise<void>

/** Connection `client-request` envelope, as the browser rpc caller sends it. */
interface ClientRequestEnvelope {
  type: 'client-request'
  rpcId: string
  method: string
  payload: unknown
}

function readEnvelope(body: unknown): ClientRequestEnvelope | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const record = body as Record<string, unknown>
  if (record.type !== 'client-request' || typeof record.rpcId !== 'string' || typeof record.method !== 'string') return undefined
  return { type: 'client-request', rpcId: record.rpcId, method: record.method, payload: record.payload }
}

function serverResponse(rpcId: string, result: RpcResult<unknown>): Response {
  return Response.json({ type: 'server-response', rpcId, result })
}

/**
 * Wrap one endpoint's RPC handler as an exact Fetch route: decode the
 * `client-request` envelope the browser rpc caller posts, run the handler,
 * and answer with the matching `server-response` envelope — the same wire
 * contract the dedicated-channel bridge used to apply, reproduced here so
 * `rpc.call('/api', 'subscriptions-auth.<endpoint>', payload)` keeps working
 * unchanged on the browser side.
 */
function fetchRouteFor(endpoint: string, handler: SubscriptionsRpcHandler): FetchRouteCompat {
  const method = `${SUBSCRIPTIONS_AUTH_PREFIX}${endpoint}`
  return {
    path: `/api/${method}`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
        return new Response('content type must be application/json', { status: 415 })
      }
      let body: unknown
      try {
        body = await request.json()
      } catch {
        return new Response('body is not JSON', { status: 400 })
      }
      const envelope = readEnvelope(body)
      if (envelope === undefined) {
        const rawId = (body as Record<string, unknown> | null)?.rpcId
        return serverResponse(typeof rawId === 'string' ? rawId : 'invalid-request', {
          ok: false,
          error: { code: 'gateway/bad-request', message: 'invalid client-request message', details: { issues: [] } },
        })
      }
      if (envelope.method !== method) {
        return serverResponse(envelope.rpcId, {
          ok: false,
          error: {
            code: 'gateway/bad-request',
            message: `method ${JSON.stringify(envelope.method)} does not match endpoint ${JSON.stringify(method)}`,
            details: { issues: [] },
          },
        })
      }
      return serverResponse(envelope.rpcId, await handler(endpoint, envelope.payload, request.signal))
    },
  }
}

function ok(value: unknown): RpcResult<unknown> {
  return { ok: true, value }
}

function failure(error: unknown): RpcResult<unknown> {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof BadRequest) {
    // The issues array is zod-shaped upstream; this channel validates by hand.
    return { ok: false, error: { code: 'bad-request', message, details: { issues: [] } } }
  }
  return { ok: false, error: { code: 'internal', message, details: {} } }
}

function readProvider(payload: unknown): ProviderId {
  if (typeof payload !== 'object' || payload === null) throw new BadRequest('payload must be an object')
  const provider = (payload as Record<string, unknown>).provider
  if (typeof provider !== 'string' || !(PROVIDER_IDS as readonly string[]).includes(provider)) {
    throw new BadRequest(`payload.provider must be one of ${PROVIDER_IDS.join(', ')}`)
  }
  return provider as ProviderId
}

/** An OAuth provider or a key provider, for endpoints both kinds share. */
function readUsageProvider(payload: unknown): UsageProviderId {
  if (typeof payload === 'object' && payload !== null && isKeyProviderId((payload as Record<string, unknown>).provider)) {
    return (payload as { provider: KeyProviderId }).provider
  }
  if (typeof payload === 'object' && payload !== null && isCredentialProviderId((payload as Record<string, unknown>).provider)) {
    return (payload as { provider: CredentialProviderId }).provider
  }
  return readProvider(payload)
}

function readKeyProvider(payload: unknown): KeyProviderId {
  const provider = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).provider : undefined
  if (!isKeyProviderId(provider)) throw new BadRequest(`payload.provider must be one of ${KEY_PROVIDER_IDS.join(', ')}`)
  return provider
}

function readString(payload: unknown, field: string): string {
  const value = (payload as Record<string, unknown>)[field]
  if (typeof value !== 'string' || value.length === 0) {
    throw new BadRequest(`payload.${field} must be a non-empty string`)
  }
  return value
}

/** Validate the `setModelDefault` endpoint's payload. */
function readModelDefaultInput(payload: unknown): { provider: ProviderId; model: string; effort?: string } {
  const provider = readProvider(payload)
  const model = readString(payload, 'model')
  const record = payload as Record<string, unknown>
  let effort: string | undefined
  if (record.effort !== undefined) {
    if (typeof record.effort !== 'string' || record.effort.length === 0) {
      throw new BadRequest('payload.effort must be a non-empty string when present')
    }
    effort = record.effort
  }
  return {
    provider,
    model,
    ...(effort === undefined ? {} : { effort }),
  }
}

/** Validate the optional Claude login method. */
function readLoginMethod(payload: unknown, provider: ProviderId): LoginMethod | undefined {
  const method = (payload as Record<string, unknown>).method
  if (method === undefined) return undefined
  if (provider !== 'claude') throw new BadRequest('payload.method is only valid for claude')
  if (method !== 'oauth' && method !== 'keychain') {
    throw new BadRequest('payload.method must be "oauth" or "keychain"')
  }
  return method
}

/** Validate the `setSpeed` endpoint's tier. */
function readSpeedTier(payload: unknown): SpeedTier {
  const tier = (payload as Record<string, unknown>).tier
  if (tier !== 'standard' && tier !== 'fast') {
    throw new BadRequest('payload.tier must be "standard" or "fast"')
  }
  return tier
}

/** Validate the warmSet window in whole minutes. */
function readWarmMinutes(payload: unknown): number {
  const minutes = (payload as Record<string, unknown>).minutes
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 30 || minutes > 720) {
    throw new BadRequest('payload.minutes must be a whole number from 30 to 720')
  }
  return minutes
}

/** Validate the `image` endpoint's payload into a full attachment reference. */
function readImageRef(payload: unknown): ImageAttachmentRef {
  if (typeof payload !== 'object' || payload === null) throw new BadRequest('payload must be an object')
  const record = payload as Record<string, unknown>
  const attachmentId = record.attachmentId
  if (typeof attachmentId !== 'string' || attachmentId.length === 0) {
    throw new BadRequest('payload.attachmentId must be a non-empty string')
  }
  const mediaType = record.mediaType
  if (typeof mediaType !== 'string' || !(IMAGE_MEDIA_TYPES as readonly string[]).includes(mediaType)) {
    throw new BadRequest(`payload.mediaType must be one of ${IMAGE_MEDIA_TYPES.join(', ')}`)
  }
  for (const field of ['bytes', 'width', 'height'] as const) {
    const value = record[field]
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
      throw new BadRequest(`payload.${field} must be a positive integer`)
    }
  }
  const name = record.name
  if (name !== undefined && typeof name !== 'string') {
    throw new BadRequest('payload.name must be a string when present')
  }
  return {
    attachmentId: AttachmentId(attachmentId),
    mediaType: mediaType as ImageAttachmentRef['mediaType'],
    bytes: record.bytes as number,
    width: record.width as number,
    height: record.height as number,
    ...name === undefined ? {} : { name: name as string },
  }
}

/**
 * Validate the `video` endpoint's payload into a bare file name. Rejecting
 * anything with a path separator (the pattern allows none) pins every read
 * inside the plugin's videos directory.
 */
function readVideoName(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) throw new BadRequest('payload must be an object')
  const name = (payload as Record<string, unknown>).name
  if (typeof name !== 'string' || !VIDEO_NAME_PATTERN.test(name)) {
    throw new BadRequest('payload.name must be a bare .mp4 file name')
  }
  return name
}

/** Validate the usage endpoint's optional read reason. */
function readReason(payload: unknown): UsageReadReason | undefined {
  const reason = (payload as Record<string, unknown>).reason
  if (reason === undefined) return undefined
  if (reason !== 'poll' && reason !== 'open' && reason !== 'manual') {
    throw new BadRequest('payload.reason must be "poll", "open" or "manual" when present')
  }
  return reason
}

/** Validate the history endpoint's window kind. */
function readHistoryWindow(payload: unknown): HistoryWindowKind {
  const window = (payload as Record<string, unknown>).window
  if (window !== 'session' && window !== 'weekly' && window !== 'other') {
    throw new BadRequest('payload.window must be "session", "weekly" or "other"')
  }
  return window
}

/** Validate the history endpoint's range. */
function readHistoryRange(payload: unknown): HistoryRange {
  const range = (payload as Record<string, unknown>).range
  if (range !== '24h' && range !== '7d' && range !== '30d') {
    throw new BadRequest('payload.range must be "24h", "7d" or "30d"')
  }
  return range
}

/** Validate the history endpoint's local offset from UTC, in minutes. */
function readHistoryOffset(payload: unknown): number {
  const offset = (payload as Record<string, unknown>).offsetMinutes
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < -720 || offset > 840) {
    throw new BadRequest('payload.offsetMinutes must be whole minutes from -720 to 840')
  }
  return offset
}

/** Validate the status endpoint's optional session id. */
function readOptionalSessionId(payload: unknown): string | undefined {
  if (payload === null || typeof payload !== 'object') return undefined
  const sessionId = (payload as Record<string, unknown>).sessionId
  if (sessionId === undefined) return undefined
  if (typeof sessionId !== 'string' || sessionId.length === 0) throw new BadRequest('payload.sessionId must be a non-empty string when present')
  return sessionId
}

/** Validate the usage/model catalog endpoints' optional force flag. */
function readForce(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false
  const force = (payload as Record<string, unknown>).force
  if (force === undefined) return false
  if (typeof force !== 'boolean') throw new BadRequest('payload.force must be a boolean when present')
  return force
}

/** Validate the session id both speed endpoints carry. */
function readSessionId(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) throw new BadRequest('payload must be an object')
  return readString(payload, 'sessionId')
}

/** Validate a `proxySet` payload into a shape `ProxyInput` accepts. */
function readProxyInput(payload: unknown): ProxyInput {
  if (typeof payload !== 'object' || payload === null) throw new BadRequest('payload must be an object')
  const record = payload as Record<string, unknown>
  if (typeof record.enabled !== 'boolean') throw new BadRequest('payload.enabled must be a boolean')
  if (typeof record.url !== 'string') throw new BadRequest('payload.url must be a string')
  let username: string | undefined
  if (record.username !== undefined) {
    if (typeof record.username !== 'string') throw new BadRequest('payload.username must be a string when present')
    username = record.username
  }
  let password: string | null | undefined
  if (record.password !== undefined) {
    if (record.password !== null && typeof record.password !== 'string') {
      throw new BadRequest('payload.password must be a string or null when present')
    }
    password = record.password
  }
  let bypass: string[] | undefined
  if (record.bypass !== undefined) {
    if (!Array.isArray(record.bypass) || record.bypass.some(entry => typeof entry !== 'string')) {
      throw new BadRequest('payload.bypass must be an array of strings when present')
    }
    bypass = record.bypass
  }
  return {
    enabled: record.enabled,
    url: record.url,
    ...username === undefined ? {} : { username },
    ...password === undefined ? {} : { password },
    ...bypass === undefined ? {} : { bypass },
  }
}

/** Validate a `proxyTest` payload (the destination URL and an optional draft). */
function readProxyTestPayload(payload: unknown): { url?: string; proxy?: ProxyDraft } {
  if (typeof payload !== 'object' || payload === null) return {}
  const record = payload as Record<string, unknown>
  const url = record.url
  if (url === undefined && record.proxy === undefined) return {}
  if (url !== undefined && (typeof url !== 'string' || url.length === 0)) {
    throw new BadRequest('payload.url must be a non-empty string when present')
  }
  let proxy: ProxyDraft | undefined
  if (record.proxy !== undefined) {
    if (typeof record.proxy !== 'object' || record.proxy === null) {
      throw new BadRequest('payload.proxy must be an object when present')
    }
    const draftRecord = record.proxy as Record<string, unknown>
    if (typeof draftRecord.url !== 'string' || draftRecord.url.length === 0) {
      throw new BadRequest('payload.proxy.url must be a non-empty string')
    }
    let username: string | undefined
    if (draftRecord.username !== undefined) {
      if (typeof draftRecord.username !== 'string') {
        throw new BadRequest('payload.proxy.username must be a string when present')
      }
      username = draftRecord.username
    }
    let password: string | undefined
    if (draftRecord.password !== undefined) {
      if (typeof draftRecord.password !== 'string') {
        throw new BadRequest('payload.proxy.password must be a string when present')
      }
      password = draftRecord.password
    }
    proxy = {
      url: draftRecord.url,
      ...username === undefined ? {} : { username },
      ...password === undefined ? {} : { password },
    }
  }
  return {
    ...url === undefined ? {} : { url },
    ...proxy === undefined ? {} : { proxy },
  }
}

async function dispatch(
  controller: AuthController,
  speed: SpeedController,
  proxy: ProxyConfigController | undefined,
  modelDefaults: ModelDefaultsController | undefined,
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  providerSettings?: ProviderSettingsController,
  warm?: WarmController,
): Promise<RpcResult<unknown>> {
  switch (endpoint) {
    case 'providerSettings':
      if (!providerSettings) throw new BadRequest('provider settings are unavailable')
      return ok(await providerSettings.get(readProvider(payload), readForce(payload)))
    case 'setProviderSettings': {
      if (!providerSettings) throw new BadRequest('provider settings are unavailable')
      const provider = readProvider(payload)
      await providerSettings.set(provider, (payload as Record<string, unknown>).settings)
      return ok({ ok: true })
    }
    case 'status': {
      const sessionId = readOptionalSessionId(payload)
      // One provider's failure (a corrupt store entry, a broken flow) must not
      // blind the whole page: it degrades to an error detail on that provider
      // while the others still report their real status.
      const entries = await Promise.all(PROVIDER_IDS.map(
        async provider => [provider, await controller.status(provider, sessionId).catch((error: unknown) => ({
          busy: false,
          accounts: [],
          detail: error instanceof Error ? error.message : String(error),
        }) satisfies ProviderStatus)] as const,
      ))
      const sizes = await Promise.all(PROVIDER_IDS.map(provider => providerSettings?.catalogSize?.(provider).catch(() => undefined)))
      const keyViews = await controller.keyProviders?.() ?? []
      // A key provider with a stored key reports like a one-account provider, so the Client treats it as any metered provider.
      const keyEntries = keyViews.filter(view => view.configured).map(view => [view.id, {
        busy: false, shortName: view.name, metered: true,
        accounts: [{ key: KEY_ACCOUNT, account: `…${view.tail ?? ''}`, isDefault: true }],
      }] as const)
      // OpenCode Go keys itself: a resolved credential reports like a one-account provider too.
      const credentialEntries = (await controller.credentialProviders?.() ?? []).filter(view => view.configured).map(view => [view.id, {
        busy: false, shortName: view.name, metered: true,
        accounts: [{ key: KEY_ACCOUNT, account: `…${view.tail ?? ''}`, isDefault: true }],
      }] as const)
      return ok({ usageRevision: controller.usageRevision?.() ?? 0, keyProviders: keyViews, providers: Object.fromEntries([...keyEntries, ...credentialEntries, ...entries.map(([provider, status], index) => {
        const displayName = providerSettings?.displayName?.(provider)
        const visibleModels = providerSettings?.visibleModels?.(provider)
        const catalogSize = sizes[index]
        return [provider, { ...status, shortName: PROVIDER_SHORT_NAMES[provider], metered: controller.hasUsage?.(provider) ?? false,
          ...(displayName ? { displayName } : {}),
          ...(visibleModels === undefined ? {} : { visibleModels }),
          ...(catalogSize === undefined ? {} : { catalogSize }) }]
      })]) })
    }
    case 'login': {
      const provider = readProvider(payload)
      return ok(await controller.login(provider, readLoginMethod(payload, provider)))
    }
    case 'manual': {
      const provider = readProvider(payload)
      await controller.manual(provider, readString(payload, 'input'))
      return ok({ ok: true })
    }
    case 'cancel':
      await controller.cancel(readProvider(payload))
      return ok({ ok: true })
    case 'logout': {
      const provider = readProvider(payload)
      await controller.logout(provider, readString(payload, 'account'))
      return ok({ ok: true })
    }
    case 'setDefault': {
      const provider = readProvider(payload)
      await controller.setDefault(provider, readString(payload, 'account'))
      return ok({ ok: true })
    }
    case 'usage': {
      const provider = readUsageProvider(payload)
      return ok(await controller.usage(provider, readString(payload, 'account'), signal, readForce(payload), readReason(payload)))
    }
    case 'history': {
      if (!controller.history) throw new BadRequest('usage history is unavailable')
      return ok(await controller.history({
        provider: readUsageProvider(payload),
        account: readString(payload, 'account'),
        window: readHistoryWindow(payload),
        range: readHistoryRange(payload),
        offsetMinutes: readHistoryOffset(payload),
      }))
    }
    case 'historyClear':
      if (!controller.historyClear) throw new BadRequest('usage history is unavailable')
      await controller.historyClear(readUsageProvider(payload), readString(payload, 'account'))
      return ok({ ok: true })
    case 'keysSet': {
      if (!controller.setKey) throw new BadRequest('API key usage is unavailable')
      await controller.setKey(readKeyProvider(payload), readString(payload, 'key'))
      return ok({ ok: true })
    }
    case 'keysRemove': {
      if (!controller.removeKey) throw new BadRequest('API key usage is unavailable')
      await controller.removeKey(readKeyProvider(payload))
      return ok({ ok: true })
    }
    case 'prepareReset':
      if (!controller.prepareReset) throw new BadRequest('Reset redemption unavailable')
      return ok(await controller.prepareReset(readString(payload, 'account'), signal))
    case 'consumeReset':
      if (!controller.consumeReset) throw new BadRequest('Reset redemption unavailable')
      return ok(await controller.consumeReset(readString(payload, 'account'), readString(payload, 'ticket'), signal))
    case 'image':
      return ok(await controller.readImage(readImageRef(payload), signal))
    case 'video':
      return ok(await controller.readVideo(readVideoName(payload), signal))
    case 'speed':
      return ok(await speed.speed(readSessionId(payload),
        (payload as Record<string, unknown>).model === undefined ? undefined : readString(payload, 'model')))
    case 'setSpeed':
      await speed.setSpeed(readSessionId(payload), readSpeedTier(payload),
        (payload as Record<string, unknown>).model === undefined ? undefined : readString(payload, 'model'))
      return ok({ ok: true })
    case 'warmStatus':
      if (warm === undefined) throw new BadRequest('session warming is unavailable')
      return ok(await warm.status(readSessionId(payload)))
    case 'warmSet':
      if (warm === undefined) throw new BadRequest('session warming is unavailable')
      return ok(await warm.set(readSessionId(payload), readWarmMinutes(payload)))
    case 'warmClear':
      if (warm === undefined) throw new BadRequest('session warming is unavailable')
      return ok(await warm.clear(readSessionId(payload)))
    case 'proxyGet':
      if (proxy === undefined) throw new BadRequest('proxy configuration is unavailable')
      return ok(await proxy.get())
    case 'proxySet':
      if (proxy === undefined) throw new BadRequest('proxy configuration is unavailable')
      return ok(await proxy.set(readProxyInput(payload)))
    case 'proxyTest':
      if (proxy === undefined) throw new BadRequest('proxy configuration is unavailable')
      return ok(await proxy.test(readProxyTestPayload(payload)))
    case 'modelDefaults': {
      if (modelDefaults === undefined) throw new BadRequest('model defaults are unavailable')
      return ok(await modelDefaults.catalog(readForce(payload)))
    }
    case 'setModelDefault':
      if (modelDefaults === undefined) throw new BadRequest('model defaults are unavailable')
      {
        const input = readModelDefaultInput(payload)
        await modelDefaults.set(input.provider, input.model, input.effort)
      }
      return ok({ ok: true })
    default:
      throw new BadRequest(`unknown /subscriptions-auth endpoint "${endpoint}"`)
  }
}

/**
 * Register the `/subscriptions-auth` RPC channel when a host connection exists.
 * @param ctx - the plugin context (headless profiles have no `connection`).
 * @param controller - the auth operations backing the endpoints.
 * @param speed - the per-session speed-tier state backing the Speed toggle.
 * @param proxy - optional proxy-config controller backing `proxyGet`/`proxySet`/`proxyTest`.
 * @param modelDefaults - optional per-model default-effort state backing `modelDefaults`/`setModelDefault`.
 */
export function registerAuthRpc(
  ctx: Context,
  controller: AuthController,
  speed: SpeedController,
  proxy: ProxyConfigController | undefined = undefined,
  modelDefaults: ModelDefaultsController | undefined = undefined,
  providerSettings: ProviderSettingsController | undefined = undefined,
  warm?: WarmController,
): void {
  // `connection` is not in this plugin's inject list (headless compositions
  // lack it), so its startup order is unconstrained: defer registration until
  // the service exists instead of probing once at apply time.
  //
  // Exact Fetch routes under `/api` rather than a dedicated `rpc.handle`
  // channel: since dsh 0.1.5 the connection plugin no longer injects
  // `webServer` itself, and `rpc.handle` resolves `webServer` through the
  // connection plugin's own fiber, so every dedicated channel registration
  // throws `cannot get property "webServer" without inject`. The `/api`
  // route is mounted by the connection plugin (with its own webServer scope)
  // and applies the same trust fence and browser authentication, so exact
  // routes below it work on both dsh lines.
  ctx.inject(['connection'], (ctx) => {
    const connection = ctx.get('connection') as HostConnectionHandle
    const handler: SubscriptionsRpcHandler = async (endpoint, payload, signal) => {
      try {
        return await dispatch(controller, speed, proxy, modelDefaults, endpoint, payload, signal, providerSettings, warm)
      } catch (error) {
        return failure(error)
      }
    }
    const register = connection.fetch.register as unknown as FetchRegisterCompat
    for (const endpoint of SUBSCRIPTIONS_AUTH_ENDPOINTS) {
      ctx.effect(
        () => register(fetchRouteFor(endpoint, handler)),
        `dsh-plugin-subscription-usage: /api/${SUBSCRIPTIONS_AUTH_PREFIX}${endpoint} route`,
      )
    }
  })
}
