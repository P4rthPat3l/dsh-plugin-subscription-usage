import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AccountChoice } from '../../src/client/ProviderCard.js'
import { en } from '../../src/client/locales.js'
import type { SubscriptionsKey } from '../../src/client/locales.js'
import type { AccountStatus, ProviderStatus } from '../../src/client/rpc.js'

const t = (key: SubscriptionsKey): string => en[key]
const account = (key: string, isDefault = false): AccountStatus => ({ key, account: `${key}@example.com`, isDefault })
const status = (accounts: AccountStatus[], preferredAccount?: string): ProviderStatus =>
  ({ busy: false, accounts, ...preferredAccount === undefined ? {} : { preferredAccount } })
const render = (provider: ProviderStatus): string =>
  renderToStaticMarkup(createElement(AccountChoice, { t, status: provider, onChange: () => undefined }))

test('the account selector lists Automatic and every account', () => {
  const html = render(status([account('work', true), account('personal')]))
  assert.match(html, /aria-label="Account"/)
  assert.match(html, /<option value="" selected="">Automatic<\/option>/)
  assert.match(html, /<option value="work">work@example.com<\/option>/)
  assert.match(html, /<option value="personal">personal@example.com<\/option>/)
})

test('the account selector marks the chosen account and hides with one account', () => {
  assert.match(
    render(status([account('work', true), account('personal')], 'personal')),
    /<option value="personal" selected="">personal@example.com<\/option>/,
  )
  assert.equal(render(status([account('work', true)])), '')
})
