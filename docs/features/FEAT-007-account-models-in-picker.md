---
doc_type: feature
feature_id: FEAT-007
title: Account models in the model picker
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

# Account models in the model picker

> A provider with several signed-in accounts lists each account's models in the composer model picker, tagged with the account, so two chats can use two different accounts at the same time.

## Problem and outcome

**Problem.** A provider with two accounts listed one row per model in the picker. The pool chose which account served, and the Models card's default only reordered fallbacks, so there was no way to keep both accounts in use and deliberately send one chat to each.

**Outcome.** With two or more accounts, the picker lists the model's automatic pooled row plus one row per account. The account rows carry the account label as a badge and route only to that account. Pick the work row in one chat and the personal row in another.

## Scope

**Included**

- Account rows in the picker when a provider has two or more accounts.
- The account label or configured alias as each row's badge.
- An Automatic badge on the pooled row while account rows are listed.
- Exact-account routing through the existing `~account:` model ids.

**Excluded**

- A settings active-account selector. This replaces it.
- A picker on or off switch. `accounts[key].independentEntry: false` in provider-settings hides one account.
- Alias editing in the UI. `accounts[key].alias` is read when set.
- Failover inside an account row. The automatic row keeps the pool.

## Rules

| ID | Rule | Where | Test |
|---|---|---|---|
| R-001 | Two or more accounts list each account's visible models as separate picker entries by default | `listModels` in `src/providers/account-preferences.ts` | `test/account-preferences.spec.ts` |
| R-002 | An account entry keeps the model display name and carries the alias or account label as its badge | `listModels`, `prepareCall` | `test/account-preferences.spec.ts` |
| R-003 | The pooled row carries the Automatic badge while account rows are listed | `listModels` | `test/account-preferences.spec.ts` |
| R-004 | An account entry routes only to that account and model, with no fallback | `prepareCall`, `requireAccount` | `test/account-preferences.spec.ts` |
| R-005 | One account lists no account rows unless `independentEntry: true` is set | `listModels` | `test/account-preferences.spec.ts` |
| R-006 | `independentEntry: false` hides an account's rows and rejects its saved entry | `listModels`, `requireAccount` | `test/account-preferences.spec.ts` |
| R-007 | Turning Pool off for every account removes the pooled row; the account rows remain | `listModels` | `test/account-preferences.spec.ts` |
| R-008 | Rows for one model stay together, Automatic first and then accounts in sign-in order; model groups keep the provider's priority order | `listModels` | `test/account-preferences.spec.ts` |

## Flow

1. The Host loads each signed-in account's catalog.
2. With two or more accounts, the route groups the pooled model and one entry per account and model, so a model's rows stay adjacent even when accounts rank the model differently.
3. The picker groups them under the provider; search filters by model name.
4. Selecting an account row stores its `~account:` id and every later request in that chat uses that account.
5. Selecting the plain row uses the pool, which may fail over to another account.
6. Turning Pool off for every account removes the plain row, leaving only the account rows.

## Where it lives

- `src/providers/account-preferences.ts`: entry ids, badges, and exact-account routing.
- `src/provider-settings.ts`: `accounts[key].alias` and `independentEntry`.
- `src/index.ts`: the Settings model editor reads the raw catalogs, so account ids never appear there.
- `src/client/ProviderCard.tsx`: the card keeps showing the default and serving accounts.

## Decisions

| ID | Decision | Reason |
|---|---|---|
| D-001 | List account models in the picker instead of selecting an active account in Settings | The choice belongs to one chat, not the whole provider, and both accounts stay usable at once |
| D-002 | Tag the row with a badge instead of prefixing the model name | Model names stay scannable, and the picker already renders a badge per row |
| D-003 | List the rows by default with two or more accounts | The feature works without setup; `independentEntry: false` remains the way to hide an account |
| D-004 | Keep the pooled row badged Automatic | Automatic failover stays available next to the explicit per-account rows |

## Risks

| ID | Risk | Impact | Mitigation |
|---|---|---|---|
| RISK-001 | A provider with many accounts and models shows many rows | The list is long | Search filters by model name; `independentEntry: false` hides an account |
| RISK-004 | The search ranks by model name, so each account row for a model shares one score | The rows stay together; the group order follows the query score | The route keeps every account row of a model adjacent before the client ranks them |
| RISK-002 | An account row does not fail over | A limited account fails that request | Pick the other account's row or the Automatic row |
| RISK-003 | Only English and Chinese badge copy ships for Automatic | Other locales show English | Account labels are user data and stay as entered |

## Checks

```bash
pnpm test
pnpm build
```

Manual: install the build into the web profile, sign in to two accounts of one provider, open the composer model picker and confirm both account rows and the Automatic row. Pick each account row in a separate chat and confirm the reply comes from that account. Set `independentEntry: false` for one account, reload, and confirm its rows disappear.
