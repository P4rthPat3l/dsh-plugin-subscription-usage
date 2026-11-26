/**
 * Context window display and override math for the Models Manage panel. Pure,
 * so the browser bundle and its tests share one definition: a row shows the
 * backend default and ceiling, and the input accepts thousands of tokens.
 */
import type { ProviderPreferences } from '../provider-settings.js'
import type { ProviderModelRow } from './rpc.js'

export interface ContextLimits {
  /** The model's default window, in tokens. */
  default: number
  /** The ceiling the backend allows for an override, in tokens. */
  max: number
}

/**
 * The default and ceiling a row reports, when the ceiling is above the default.
 * A missing, equal, or lower ceiling means there is nothing to override.
 */
export function contextLimits(row: Pick<ProviderModelRow, 'defaultContextWindow' | 'maxContextWindow'>): ContextLimits | undefined {
  const fallback = row.defaultContextWindow
  const max = row.maxContextWindow
  if (fallback === undefined || max === undefined) return undefined
  if (!Number.isSafeInteger(fallback) || !Number.isSafeInteger(max) || fallback <= 0) return undefined
  if (max <= fallback) return undefined
  return { default: fallback, max }
}

/** A token count as whole thousands, for display and for the input. */
export function contextK(tokens: number): number {
  return Math.round(tokens / 1000)
}

/** Tokens from an input in thousands, or undefined when the input is empty or invalid. */
export function parseContextK(text: string): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const k = Number(trimmed)
  if (!Number.isFinite(k) || k <= 0) return undefined
  return Math.floor(k) * 1000
}

/** A token count clamped to the model ceiling, at whole-thousand granularity. */
export function clampContextTokens(tokens: number, max: number): number {
  return Math.min(tokens, Math.floor(max / 1000) * 1000)
}

/** Parse and clamp an input in thousands, or undefined when empty or invalid. */
export function parseContextOverride(text: string, max: number): number | undefined {
  const tokens = parseContextK(text)
  return tokens === undefined ? undefined : clampContextTokens(tokens, max)
}

/** A copy of the preferences with one model's override set, or removed when `tokens` is undefined. */
export function setContextWindow(settings: ProviderPreferences, model: string, tokens: number | undefined): ProviderPreferences {
  const windows = { ...settings.contextWindows }
  if (tokens === undefined) delete windows[model]
  else windows[model] = tokens
  const next: ProviderPreferences = { ...settings }
  if (Object.keys(windows).length === 0) delete next.contextWindows
  else next.contextWindows = windows
  return next
}

/**
 * A copy of the preferences with every known override clamped to its model
 * ceiling. A value for a model the row list does not know is left alone.
 */
export function clampContextWindows(settings: ProviderPreferences, models: readonly ProviderModelRow[]): ProviderPreferences {
  const windows = settings.contextWindows
  if (windows === undefined) return settings
  const ceilings = new Map<string, number>()
  for (const row of models) {
    const limits = contextLimits(row)
    if (limits !== undefined) ceilings.set(row.id, limits.max)
  }
  let changed = false
  const next: Record<string, number> = { ...windows }
  for (const [model, value] of Object.entries(next)) {
    const max = ceilings.get(model)
    if (max !== undefined && value > max) {
      next[model] = clampContextTokens(value, max)
      changed = true
    }
  }
  return changed ? { ...settings, contextWindows: next } : settings
}
