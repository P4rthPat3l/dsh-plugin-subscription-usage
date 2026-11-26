---
doc_type: feature
feature_id: FEAT-007
title: Preferred account routing in Models
status: active
implementation_status: shipped_unverified
owner: Parth Patel
created: 2026-11-26
last_updated: 2026-11-26
tags:
  - dsh-plugin
  - subscriptions
  - accounts
dependencies:
  - "@deepseek-ai/dsh-llm >= 0.2.2-rc.1"
related_features:
  - FEAT-001
---

# Preferred account routing in Models

> A provider with two or more signed-in accounts gets an account selector on its Models card. The chosen account is tried first, and the pool falls back to the others on limits or errors.

## Problem and outcome

**Problem.** Multiple accounts per provider were stored and shown, but the only switch was Manage > Accounts > "Make default". That reorders fallback candidates. The quota-aware pool could still lead with another account, a session kept its last member sticky, and the card showed the account that served last, so a new default often appeared to do nothing.

**Outcome.** The card's footer selects Automatic or one account. A named account leads routing for that provider on new requests and in existing sessions, while the pool keeps its health and near-full rules. Automatic removes the choice.

## Scope

**Included**

- The account selector on a provider card, hidden when only one account is signed in.
- `providers.<id>.preferredAccount` in `provider-settings.json`, with an RPC to set and clear it.
- Pool ordering and direct-route ordering that try the chosen account first.
- `status.preferredAccount`, so the card, gauge and pace notice follow the choice.

**Excluded**

- Changing the auth store's `default` account. The Manage star still pins that fallback.
- Per-chat pinning. The existing `~account:` picker entries remain JSON-only.
- Erasing the choice on logout.

## Rules

| ID | Rule | Where | Test |
|---|---|---|---|
| R-001 | Account, Automatic and every signed-in account appear only with two or more accounts | `AccountChoice` in `src/client/ProviderCard.tsx` | `test/client/account-choice.spec.ts` |
| R-002 | Choosing an account stores the key; Automatic removes it and keeps the other preferences | `ProviderSettingsStore.setPreferredAccount` | `test/provider-settings.spec.ts` |
| R-003 | `setPreferredAccount` rejects an account that is not signed in to that provider | `setPreferredAccount` in `src/index.ts` | `test/provider-settings-rpc.spec.ts` |
| R-004 | The pool tries the chosen account's members first within their class, and still excludes near-full and exhausted accounts | `preferAccount` in `src/providers/pool.ts` | `test/pool.spec.ts` |
| R-005 | A direct route tries the chosen account first among accounts that list the model and may join the pool | `orderedAccounts` in `src/providers/account-preferences.ts` | `test/account-preferences.spec.ts` |
| R-006 | The active account is the chosen one, then the one that served last, then the default | `activeAccountKey` in `src/client/store.ts` | `test/client/client.spec.ts` |
| R-007 | `status` reports the choice only while that account is signed in; the bolt still marks the account that served last | status dispatch in `src/auth/rpc.ts` | `test/provider-settings-rpc.spec.ts` |

## Flow

1. The card renders Automatic plus one option per account in its footer.
2. A change calls `subscriptions-auth.setPreferredAccount` with the account key, or with no account for Automatic.
3. The host checks the account is signed in, writes `preferredAccount` through the validated settings store, and returns.
4. The client re-reads `status`; the chosen account becomes the active one.
5. The next pooled request leads with that account's members. On a failure or a near-full window it moves to the next member. A direct route orders the same way.

## Where it lives

- `src/provider-settings.ts`: the field, its validation, the accessor and `setPreferredAccount`.
- `src/providers/pool.ts`: `preferredAccount` option and `preferAccount` ordering.
- `src/providers/account-preferences.ts`: chosen-first order for direct routes.
- `src/index.ts`: wiring plus the endpoint's account check.
- `src/auth/rpc.ts`: `setPreferredAccount`, `ProviderStatus.preferredAccount`, status attachment.
- `src/client/ProviderCard.tsx`: the selector and its write.
- `src/client/store.ts`, `src/client/Notice.tsx`: active-account and notice behavior.

## Decisions

| ID | Decision | Reason |
|---|---|---|
| D-001 | Store the choice in provider-settings, not as the auth store's default | The auth default is the first-login fallback and seeds config pool members; making it the explicit choice would change balancing for every user |
| D-002 | The choice leads its class but never overrides health or near-full filtering | A chosen account at 96% can reach 100% mid-stream, so it yields to a usable account |
| D-003 | Put the selector on the card footer, not in Manage | It is visible without opening the panel; Manage keeps the auth default star |
| D-004 | Leave a logged-out choice stored | Re-logging the same account restores the intent; status and routing ignore it meanwhile |

## Risks

| ID | Risk | Impact | Mitigation |
|---|---|---|---|
| RISK-001 | An account with `accounts[key].poolEnabled: false` can still be selected but never routes | The selector looks ineffective | The choice only orders eligible accounts; the pool toggle remains the stronger exclusion. Documented here |
| RISK-002 | A chosen account can be exhausted by the time a request starts | The pool fails over | Health filtering and near-full ordering run before the preference |

## Checks

```bash
pnpm test
pnpm build
```

Manual: install the build into the web profile, sign in to two accounts, choose one in the card footer, send a prompt and confirm the bolt and the gauge name that account. Choose Automatic and confirm the pool's own order returns and the key is gone from `provider-settings.json`.
