import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, PreparedAdapterCall, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { ProviderId } from '../auth/store.js'
import type { ProviderSettingsStore, AccountPreferences } from '../provider-settings.js'
import type { AccountAwareAdapter } from './accounts.js'
import { DISCOVERY_TIMEOUT_MS, withAbortSignal, withTimeout } from './common.js'
import type { PoolAdapter } from './pool.js'
import { streamAccountWithReplay } from './replay.js'
import type { TokenUsageListener } from './replay.js'

/** Reserved namespace, recognized even when malformed or no longer enabled. */
export const ACCOUNT_MODEL_PREFIX = '~account:'
/** The part of an account model id that is shared by every model of that account. */
export function accountModelPrefix(account: string): string {
  return `${ACCOUNT_MODEL_PREFIX}${encodeURIComponent(account)}:`
}
export function accountModelId(account: string, model: string): string {
  return `${accountModelPrefix(account)}${encodeURIComponent(model)}`
}
export function parseAccountModelId(id: string): { account: string; model: string } | undefined {
  if (!id.startsWith(ACCOUNT_MODEL_PREFIX)) return undefined
  const parts = id.slice(ACCOUNT_MODEL_PREFIX.length).split(':')
  try {
    if (parts.length !== 2) throw new Error()
    const account = decodeURIComponent(parts[0])
    const model = decodeURIComponent(parts[1])
    if (!account || !model || accountModelId(account, model) !== id) throw new Error()
    return { account, model }
  } catch { throw new LlmError('Invalid independent account model id', 'NO_ADAPTER') }
}
export function accountAllowsPool(preferences: AccountPreferences | undefined, model: string): boolean {
  return preferences?.poolEnabled !== false && (preferences?.poolModels?.includes(model) ?? true)
}

/** Badge on the pooled row when a provider has several accounts, so it reads as the automatic choice. */
const AUTOMATIC_BADGE = { en: 'Automatic', zh: '自动' } as const
interface Options {
  provider: ProviderId
  adapter: AccountAwareAdapter
  settings: ProviderSettingsStore
  accounts: () => Promise<readonly { key: string; label: string }[]>
  pool: () => PoolAdapter | undefined
  /** Receives each reply's token accounting for the cache line. */
  onTokens?: TokenUsageListener
  /** Per-account discovery bound (defaults to {@link DISCOVERY_TIMEOUT_MS}; tests shorten it). */
  discoveryTimeoutMs?: number
}

/**
 * Keeps the registered route separate from raw adapters and pool member seams.
 * With several accounts it also lists each account's models as picker entries,
 * tagged with the account label, and those route to exactly that account.
 */
export class AccountPreferencesAdapter extends LlmAdapter {
  constructor(private readonly options: Options) { super() }
  override providerInfo(provider: string): LlmProviderInfo {
    const info = this.options.adapter.providerInfo(provider)
    // Native model groups read provider metadata, separately from model names.
    return { ...info, name: this.options.settings.get(this.options.provider).displayName ?? info.name }
  }
  override providerRetryPolicy(provider: string) { return this.options.adapter.providerRetryPolicy(provider) }
  private preference(account: string): AccountPreferences | undefined {
    const accounts = this.options.settings.get(this.options.provider).accounts
    return accounts && Object.hasOwn(accounts, account) ? accounts[account] : undefined
  }
  private async models(account: string, signal?: AbortSignal): Promise<readonly LlmModelInfo[]> {
    const models = await withAbortSignal(() => withTimeout(
      signal => this.options.adapter.listOwnModels(this.options.provider, account, signal, true),
      this.options.discoveryTimeoutMs ?? DISCOVERY_TIMEOUT_MS,
    ), signal)
    if (models !== undefined) return models
    // Discovery timed out: the catalog this account listed last time beats
    // "no models", which would fail the turn with "No eligible account".
    return await withAbortSignal(async () => this.options.adapter.lastKnownOwnModels?.(this.options.provider, account), signal) ?? []
  }
  private async requireAccount(account: string, model: string, independent: boolean, signal?: AbortSignal): Promise<void> {
    if (!(await withAbortSignal(this.options.accounts, signal)).some(entry => entry.key === account)
      || (independent ? this.preference(account)?.independentEntry === false : !accountAllowsPool(this.preference(account), model))
      || !(await this.models(account, signal)).some(entry => entry.id === model)) {
      throw new LlmError(`Account route unavailable: ${this.options.provider}/${account}/${model}`, 'NO_ADAPTER')
    }
  }
  private async fallback(model: string, signal?: AbortSignal): Promise<string> {
    for (const { key } of await withAbortSignal(this.options.accounts, signal)) {
      if (!accountAllowsPool(this.preference(key), model)) continue
      try { await this.requireAccount(key, model, false, signal); return key } catch { signal?.throwIfAborted() }
    }
    throw new LlmError(`No eligible account for ${this.options.provider}/${model}`, 'NO_ADAPTER')
  }
  /** Pool-only facade: explicit families/tiers must obey the same policy as auto pools. */
  poolMember(): AccountAwareAdapter {
    const raw = this.options.adapter
    const keyFor = async (account: string | undefined, model: string, signal?: AbortSignal): Promise<string> => {
      if (model.startsWith(ACCOUNT_MODEL_PREFIX)) throw new LlmError('Independent entries cannot be pool members', 'NO_ADAPTER')
      const key = account ?? (await withAbortSignal(this.options.accounts, signal))[0]?.key
      if (!key) throw new LlmError('No account available', 'NO_ADAPTER')
      await this.requireAccount(key, model, false, signal)
      return key
    }
    return new Proxy(raw, { get: (target, property) => {
      if (property === 'streamAccount') return async function* (options: GenerateOptions, account: string) {
        let key: string
        try { key = await keyFor(account, options.model, options.signal) } catch (cause) {
          options.signal?.throwIfAborted()
          // Skip policy-excluded members without poisoning account health. The
          // pool treats TRANSPORT as switch-without-cooldown; raw is never called.
          throw new LlmError('Pool member unavailable under account preferences', 'TRANSPORT', { cause })
        }
        yield* raw.streamAccount(options, key)
      }
      if (property === 'resolveOwnModel') return async (provider: string, model: string, account?: string) =>
        raw.resolveOwnModel(provider, model, await keyFor(account, model))
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    } })
  }
  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const catalogs = await Promise.all((await this.options.accounts()).map(async account => ({
      ...account,
      models: await this.models(account.key).catch(() => []),
      preferences: this.preference(account.key),
    })))
    const several = catalogs.length > 1
    // An absent preference follows the account count: sibling accounts are
    // listed separately so a chat can name the one it wants.
    const listed = new Set(catalogs
      .filter(({ preferences }) => preferences?.independentEntry ?? several)
      .map(({ key }) => key))
    // Badge the pooled row only when account rows sit beside it.
    const automatic = several && listed.size > 0
    // One group per model id, so every account's rows for a model stay
    // adjacent. Account catalogs carry their own priority for the same model,
    // so sorting rows (not whole groups) used to split the group.
    const groups = new Map<string, { pooled?: LlmModelInfo; rows: LlmModelInfo[] }>()
    const groupOf = (id: string): { pooled?: LlmModelInfo; rows: LlmModelInfo[] } => {
      let group = groups.get(id)
      if (group === undefined) {
        group = { rows: [] }
        groups.set(id, group)
      }
      return group
    }
    for (const { key, label, models, preferences } of catalogs) {
      for (const model of models) {
        if (model.id.startsWith(ACCOUNT_MODEL_PREFIX)) continue
        if (!this.options.settings.visible(this.options.provider, model.id)) continue
        const allowsPool = accountAllowsPool(preferences, model.id)
        if (!allowsPool && !listed.has(key)) continue
        const group = groupOf(model.id)
        if (allowsPool && group.pooled === undefined) {
          group.pooled = automatic ? { ...model, badge: { text: AUTOMATIC_BADGE, tone: 'neutral' } } : model
        }
        if (listed.has(key)) {
          group.rows.push({
            ...model,
            id: accountModelId(key, model.id),
            name: this.options.settings.modelName(this.options.provider, model.id, model.name),
            badge: { text: preferences?.alias || label, tone: 'neutral' },
          })
        }
      }
    }
    for (const model of await this.options.pool()?.modelsForProvider(this.options.provider) ?? []) {
      if (model.id.startsWith(ACCOUNT_MODEL_PREFIX) || !this.options.settings.visible(this.options.provider, model.id)) continue
      try { await this.options.pool()!.resolveModel(provider, model.id); groupOf(model.id).pooled = model } catch { /* excluded tier */ }
    }
    const priority = (model: LlmModelInfo | undefined): number =>
      (model as (LlmModelInfo & { priority?: number }) | undefined)?.priority ?? Number.MAX_SAFE_INTEGER
    return [...groups.values()]
      .map(group => ({
        order: priority(group.pooled ?? group.rows[0]),
        rows: [...group.pooled === undefined ? [] : [group.pooled], ...group.rows],
      }))
      .sort((left, right) => left.order - right.order)
      .flatMap(group => group.rows.map(model => ({ ...model,
        name: this.options.settings.modelName(this.options.provider, model.id, model.name),
      })))
  }
  override async resolveModel(provider: string, id: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    return (await this.prepareCall(provider, id, signal)).model
  }
  override async prepareCall(provider: string, id: string, signal?: AbortSignal): Promise<PreparedAdapterCall> {
    signal?.throwIfAborted()
    const independent = parseAccountModelId(id)
    const pool = this.options.pool()
    if (!independent && pool && await withAbortSignal(() => pool.owns(this.options.provider, id), signal)) {
      const prepared = await pool.prepareCall(provider, id, signal)
      return { ...prepared, model: this.present(id, prepared.model) }
    }
    const account = independent?.account ?? await this.fallback(id, signal)
    const model = independent?.model ?? id
    if (independent) await this.requireAccount(account, model, true, signal)
    const info = await withAbortSignal(() => this.options.adapter.resolveOwnModel(provider, model, account), signal)
    const label = independent ? (await withAbortSignal(this.options.accounts, signal)).find(entry => entry.key === account)?.label ?? account : undefined
    const owner = this
    const named = this.present(model, info)
    return {
      model: independent
        ? { ...named, id, badge: { text: this.preference(account)?.alias || label || account, tone: 'neutral' } }
        : named,
      async *stream(options) {
        // Keep the capability-bearing account; revoked permission must fail instead of rerouting.
        await owner.requireAccount(account, model, independent !== undefined, options.signal)
        options.signal?.throwIfAborted()
        yield* streamAccountWithReplay(owner.options.adapter, options, account, model, owner.options.onTokens)
      },
    }
  }
  /** Presentation only: routing still uses the original model id. */
  private present(id: string, info: LlmResolvedModelInfo): LlmResolvedModelInfo {
    return { ...info, name: this.options.settings.modelName(this.options.provider, id, info.name) }
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const independent = parseAccountModelId(options.model)
    if (independent) {
      await this.requireAccount(independent.account, independent.model, true, options.signal)
      options.signal?.throwIfAborted()
      yield* streamAccountWithReplay(this.options.adapter, options, independent.account, independent.model, this.options.onTokens)
      return
    }
    const pool = this.options.pool()
    if (pool && await withAbortSignal(() => pool.owns(this.options.provider, options.model), options.signal)) {
      yield* pool.stream(options)
      return
    }
    const account = await this.fallback(options.model, options.signal)
    options.signal?.throwIfAborted()
    yield* streamAccountWithReplay(this.options.adapter, options, account, undefined, this.options.onTokens)
  }
}
