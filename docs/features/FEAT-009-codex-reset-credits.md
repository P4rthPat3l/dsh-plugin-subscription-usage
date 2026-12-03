---
doc_type: feature
feature_id: FEAT-009
title: Codex reset credits
status: active
implementation_status: shipped_unverified
owner: Parth Patel
created: 2026-12-02
last_updated: 2026-12-02
last_verified_commit: null
version: 0.1.0
tags:
  - dsh-plugin
  - subscriptions
  - usage
  - codex
related_features:
  - FEAT-001
  - FEAT-003
---

# Codex reset credits

> Codex grants banked full resets that clear the 5h and weekly limits. The Usage page shows each Codex account's available resets and spends one after an inline confirmation, so the OpenAI usage page is no longer part of the flow.

## 1. Feature Snapshot

| Field | Details |
|---|---|
| Document status | Active |
| Implementation status | Built. Unit tests pass and the live Usage page shows the row; the live consume path was not run because it spends a real credit. |
| Trigger | Settings > Usage, inside a Codex account block |
| Outcome | A reset row with the usable count and earliest expiry, an inline confirmation, and applied or refused feedback |
| Entry points | `settings.section` id `subscription-usage`; `prepareReset` and `consumeReset` RPC endpoints |
| Data sources | `GET https://chatgpt.com/backend-api/wham/rate-limit-reset-credits`; `POST .../rate-limit-reset-credits/consume` |
| Stores | None. The ticket is in memory for 60 seconds and the credit id never leaves the Host. |

The endpoints and their request shape are the ones Codex CLI 0.167.0 uses. They are private and can change without notice.

## 2. Problem and Outcome

A Codex account can carry one or more full resets, each with an expiry. The only place to see or spend them was the OpenAI usage page. That leaves the plugin for a second, interrupts work, and hides a credit that may expire.

Outcome: the Usage page answers "does this account have a reset, and when does it expire", then spends one only after a confirmation that names the count, scope, and expiry. A server refusal says no reset was used and keeps the credit.

## 3. Scope

In scope:
- Read available reset credits for each signed-in Codex account.
- Show a per-account row only while the account has at least one usable credit.
- Spend one credit through the Host after an inline confirmation.
- Report the backend outcomes: applied, refused, or lookup unavailable.

Out of scope:
- Other providers, gift codes, buying resets, or bulk redemption.
- Showing resets on Models cards, the composer gauge, or `subscription_usage`.
- Changing the OpenAI account or plan.
- Retrying an unconfirmed spend. The Host parks that account until a restart and verification.

## 4. Rules

1. The row appears only for a Codex account whose usage read returned at least one credit with `status: available`, `reset_type: codex_rate_limits`, a non-empty id, and an expiry that has not passed.
2. The tag shows the usable count. The note shows the earliest expiry. The client formats the date in the browser's locale.
3. `Use reset` calls `prepareReset`. The Host re-reads usage and creates a 60-second, single-use ticket bound to the account and the selected credit. The ticket, not the credit id, goes to the client.
4. The confirmation repeats the count, the scope (full reset of the 5h and weekly limits), the expiry, and "This spends one reset and cannot be undone." The primary button is the only destructive click. Cancel keeps the credit.
5. Before the POST the Host marks the account uncertain. A transport failure, timeout, malformed payload, or unknown code keeps that mark and reports that the outcome could not be confirmed. `reset` and `already_redeemed` are success. `nothing_to_reset` and `no_credit` are refusals that return to the client without spending a credit.
6. No percent threshold gates redemption. The server decides whether the usage needs a reset, as it does for Codex CLI. The earlier 80% weekly guard was removed because it blocked the 5h-only case and guessed at a provider rule.
7. The applied note reports the remaining count from the pre-consume snapshot, clears after ten seconds, and the refreshed meters replace it. A refusal clears on the next usage read.
8. A failed reset lookup does not hide ordinary usage. The row says availability could not be checked and points at the header refresh.
9. The row is hidden when the account has no usable credits. There is no empty "0 resets" row.
10. The client bundle gains no runtime dependency. Only types cross from the Host.

## 5. Flow

1. The Codex usage fetcher reads `wham/usage`, then the reset credits endpoint. A reset error is stored beside the usage instead of failing the read.
2. The Usage page receives the snapshot. For each Codex account with a usable credit, it renders the reset row under the meters.
3. `Use reset` calls `prepareReset`. The Host re-reads usage, selects the earliest-expiring usable credit, and returns a ticket and the credit expiry.
4. The client renders the inline confirmation. `Use reset` calls `consumeReset` with the account and ticket.
5. The Host rechecks the credit, marks the account uncertain, posts to the backend, and maps the code:
   - `reset` or `already_redeemed`: applied.
   - `nothing_to_reset`: "Your usage does not need a reset right now."
   - `no_credit`: "That reset is no longer available. Refresh to see your current resets."
   - anything else, or a thrown request: the account stays parked.
6. On success the Host invalidates the account's usage and the client refreshes the meters. The applied note stays for ten seconds.

## 6. Design

The mockup is the workspace artifact "Codex reset credits" version 2. The row uses the plugin's existing settings row, tag, default button, inline panel, panel footer, and status line. There is no modal, no new card, and no new icon set.

- Availability: `Reset credit`, the existing tag, a tertiary note, and a default `Use reset` button under a hairline.
- Confirmation: the existing light panel with a title, body, warn note, and footer with ghost Cancel and primary Use reset.
- Applied, refused, and unavailable: 12px status lines with the existing check and alert icons and the existing success, warn, and tertiary tokens.

## 7. Acceptance

| ID | Check | Evidence |
|---|---|---|
| AC-001 | A live Codex account with a credit shows one row with the count and expiry | Live Usage page, 2026-12-02, one row: `1 available · Full reset · expires Dec 26, 2026` |
| AC-002 | An account without a credit shows no row | Live Usage page, second Codex account |
| AC-003 | `prepareReset` works at calm usage and the old 80% rule is gone | `test/reset-redemption.spec.ts` |
| AC-004 | `reset` and `already_redeemed` are success; `nothing_to_reset` and `no_credit` are refusals; a transport failure parks | `test/reset-redemption.spec.ts`; controller test in `test/usage.spec.ts` |
| AC-005 | The credit id stays on the Host and the client gets a ticket | `prepareReset` returns `ResetConfirmation` without the credit id |
| AC-006 | A failed reset lookup leaves ordinary usage visible | `resetCreditsError` branch; existing usage fetch test preserves the field |
| AC-007 | The client bundle keeps only react, react-dom and react/jsx-runtime | `grep require lib/client.js` after `pnpm build` |
| AC-008 | The full suite passes | `pnpm test`: 722 pass |

The live consume path was not run. Spending the only available credit to test it would be destructive, and the running Host still has the previous build until DSH restarts.

## 8. Risks and Decisions

- **Private endpoint.** OpenAI can change the path or payload. Codex CLI uses the same contract today. A broken lookup shows the unavailable row and never breaks ordinary usage.
- **Irreversible spend.** The confirmation is the only path to the POST. The ticket is single-use and expires in 60 seconds.
- **Unconfirmed outcomes park the account.** A lost response could mean the credit was spent. The Host refuses further attempts until the process restarts and the user verifies in Codex.
- **No percent gate.** The server is the authority on whether a reset is needed. This matches the official client and avoids a false "not eligible" state.
- **Expiry.** A credit that expires while the row is visible disappears on the next 30-second tick. The confirmation rechecks before spending.

## 9. Log

| Date | Version | Change | Author |
|---|---|---|---|
| 2026-12-02 | 0.1.0 | Built the read row, inline confirmation, outcome handling, tests, and live row check. | Parth Patel |
