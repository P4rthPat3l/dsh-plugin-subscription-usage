import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ModelRow } from '../../src/client/ProviderCard.js'
import { en } from '../../src/client/locales.js'
import type { SubscriptionsKey } from '../../src/client/locales.js'
import {
  clampContextTokens,
  clampContextWindows,
  contextK,
  contextLimits,
  parseContextK,
  parseContextOverride,
  setContextWindow,
} from '../../src/client/model-context.js'
import type { ProviderModelRow } from '../../src/client/rpc.js'

const row = (over: Partial<ProviderModelRow> = {}): ProviderModelRow => ({
  id: 'gpt-6-astra',
  name: 'GPT-6 Astra',
  efforts: [],
  defaultContextWindow: 272_000,
  maxContextWindow: 872_000,
  ...over,
})

const t = (key: SubscriptionsKey): string => en[key]

const renderRow = (model: ProviderModelRow, context?: number): string => renderToStaticMarkup(createElement(ModelRow, {
  t, model, on: true, effort: undefined, context,
  onToggle: () => undefined, onEffort: () => undefined, onContext: () => undefined,
}))


test('AC-001: a row with a ceiling above the default exposes both windows in K', () => {
  assert.deepEqual(contextLimits(row()), { default: 272_000, max: 872_000 })
  assert.equal(contextK(272_000), 272)
  assert.equal(contextK(872_000), 872)
})

test('AC-003: setting and clearing the override edits only that model', () => {
  const set = setContextWindow({ contextWindows: { other: 500_000 } }, 'gpt-6-astra', 872_000)
  assert.deepEqual(set.contextWindows, { other: 500_000, 'gpt-6-astra': 872_000 })
  const cleared = setContextWindow(set, 'gpt-6-astra', undefined)
  assert.deepEqual(cleared.contextWindows, { other: 500_000 })
  assert.equal(setContextWindow(cleared, 'other', undefined).contextWindows, undefined)
})

test('AC-004: a value above the ceiling clamps to the ceiling', () => {
  assert.equal(parseContextK('900'), 900_000)
  assert.equal(parseContextOverride('900', 872_000), 872_000)
  assert.equal(parseContextOverride('872', 872_000), 872_000)
  assert.equal(clampContextTokens(900_000, 872_000), 872_000)
  const clamped = clampContextWindows({ contextWindows: { 'gpt-6-astra': 900_000 } }, [row()])
  assert.equal(clamped.contextWindows?.['gpt-6-astra'], 872_000)
})

test('AC-005: empty, zero, and non-numeric input clears the override', () => {
  for (const text of ['', '   ', '0', '-5', 'abc']) {
    assert.equal(parseContextOverride(text, 872_000), undefined, JSON.stringify(text))
  }
  assert.equal(setContextWindow({ contextWindows: { 'gpt-6-astra': 872_000 } }, 'gpt-6-astra', undefined).contextWindows, undefined)
})

test('AC-006: a missing, equal, or lower ceiling offers no override', () => {
  assert.equal(contextLimits({ defaultContextWindow: 272_000 }), undefined)
  assert.equal(contextLimits({ maxContextWindow: 872_000 }), undefined)
  assert.equal(contextLimits(row({ maxContextWindow: 272_000 })), undefined)
  assert.equal(contextLimits(row({ maxContextWindow: 200_000 })), undefined)
})

test('AC-007: a row with the lower account ceiling clamps to that ceiling', () => {
  const clamped = clampContextWindows({ contextWindows: { 'gpt-6-astra': 872_000 } }, [row({ maxContextWindow: 300_000 })])
  assert.equal(clamped.contextWindows?.['gpt-6-astra'], 300_000)
})

test('AC-001: the model row renders both windows and an empty override input', () => {
  const html = renderRow(row())
  assert.match(html, /272K, up to 872K/)
  assert.match(html, /placeholder="272"/)
  assert.match(html, /max="872"/)
  assert.match(html, /aria-label="Context window for gpt-6-astra, in thousands of tokens"/)
  assert.match(html, /value=""/)
})

test('AC-002: a saved override renders in K', () => {
  assert.match(renderRow(row(), 872_000), /value="872"/)
})

test('AC-006: a row without a ceiling keeps the single note and no input', () => {
  const html = renderRow({ id: 'gpt-6-astra', name: 'GPT-6 Astra', efforts: [], contextWindow: 272_000 })
  assert.match(html, /272K/)
  assert.doesNotMatch(html, /dsm-ctx-input/)
})

test('clampContextWindows leaves unknown models and unchanged settings alone', () => {
  const unknown = { contextWindows: { future: 900_000 } }
  assert.equal(clampContextWindows(unknown, [row()]), unknown)
  const unchanged = { contextWindows: { 'gpt-6-astra': 500_000 } }
  assert.equal(clampContextWindows(unchanged, [row()]), unchanged)
  const empty = {}
  assert.equal(clampContextWindows(empty, [row()]), empty)
})
