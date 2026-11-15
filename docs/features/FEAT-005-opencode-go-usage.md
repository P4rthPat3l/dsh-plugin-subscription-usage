---
doc_type: feature
feature_id: FEAT-005
title: OpenCode Go plan usage
status: active
implementation_status: shipped_unverified
owner: Parth Patel
created: 2026-11-15
last_updated: 2026-11-15
last_verified_commit: null
version: 0.4.0
tags:
  - dsh-plugin
  - subscriptions
  - usage
  - opencode
related_features:
  - FEAT-001
  - FEAT-002
  - FEAT-003
---

# OpenCode Go plan usage

> OpenCode Go is a DSH provider of its own, so this plugin never routes it. The Usage page, the composer gauge and `subscription_usage` still show its rolling, weekly and monthly meters, read with the API key DSH already resolves for the `opencode-go` route.

## 1. Feature Snapshot

| Field | Details |
|---|---|
| Document status | Active |
| Implementation status | Built; unit tests pass; page reload not yet checked in the GUI |
| Trigger | Opening Settings, Usage; the composer gauge on an `opencode-go` model; `subscription_usage` |
| Outcome | Three percent-used meters (rolling, weekly, monthly) with reset times and pace, next to the other providers |
| Entry points | `settings.section` id `subscription-usage`; `status` and `usage` RPC endpoints |
| Data sources | `GET https://opencode.ai/zen/go/v1/usage` with the DSH credential `OPENCODE_GO_API_KEY` (fallback `OPENCODE_API_KEY`) |
| Stores | None in this plugin. The key stays in DSH's credential store. |

Source: OpenCode's own usage reader, `packages/core/src/usage-limits.ts` in the OpenCode repository, which reads `${origin}/zen/go/v1/usage` with the Console bearer token.

## 2. Problem and Outcome

The plugin showed usage for its five routed subscriptions and seven pasted-key providers. A user running OpenCode Go had no meters for the plan in DSH's Usage page or composer. Requiring that key to be pasted again would duplicate a secret DSH already stores, and a rotation in DSH would leave the copy stale.

Outcome: OpenCode Go meters appear with no setup once DSH has the route's key, and a rotated key reaches the next usage read because the plugin resolves it per fetch.

## 3. Scope

In scope: reading the OpenCode Go allowance, showing it on the Usage page, pinning it to the composer, including it in `subscription_usage`.

Out of scope: routing requests through this plugin, Console sign-in or OAuth tokens, Console budgets and extra-usage credit, the per-model Console meters, plan names (Go, Go Plus, Go Teams), and the key entry UI.

## 4. Assumptions Verified Before Building

| Assumption | Check | Result |
|---|---|---|
| The endpoint exists and needs only the bearer key | `curl` with the credential stored at `~/.dsh/.credentials.yaml` ref `OPENCODE_GO_API_KEY` | `200` with `usage.rolling`, `usage.weekly`, `usage.monthly` |
| A bad key is distinguishable from no subscription | `curl` with a bogus key | `401 {"type":"error","error":{"type":"AuthError","message":"Unauthorized"}}` |
| The Console status endpoint is not usable with this key | `GET https://opencode.ai/console/api/go/status` | `403 {"_tag":"Forbidden"}`, so it is not used |
| Window lengths | reset instants in the live reply | rolling resets 5h ahead, weekly on the next Monday 00:00 UTC, monthly on the subscription date |

## 5. User Journey

1. DSH already has an `opencode-go` route with an API key in its credential store.
2. Open Settings, Usage. An "OpenCode Go" row appears with its meters, Refresh and Pin, and no Remove key action.
3. Pin it, or run a model on the `opencode-go` route. The composer gauge then shows its meters.
4. Ask the agent to check limits; `subscription_usage` reports the same windows.

## 6. Data Flow

`status` RPC -> controller resolves `OPENCODE_GO_API_KEY`, then `OPENCODE_API_KEY` -> a configured, metered, one-account provider entry (account key `key`, label `…` plus the last four characters).
`usage` RPC -> `UsageService` -> `PoolUsageTracker` -> `fetchOpencodeGoUsage(key, proxiedFetch, signal)` -> parsed windows.
The Client never receives the key, and the plugin writes no key file.

## 7. Business Rules

| ID | Rule |
|---|---|
| BR-001 | The key is read per fetch from DSH's credential service, in the order `OPENCODE_GO_API_KEY`, `OPENCODE_API_KEY`. No copy is stored by this plugin. |
| BR-002 | A missing credential means the provider is absent from `status`, the Usage page, the gauge and the tool. It is not an error row. |
| BR-003 | `401` fails with a rejected-key message. `403` fails with "This OpenCode workspace has no Go subscription". Neither message contains the key. |
| BR-004 | Window `percent` is clamped to 0 to 100. `rolling` is a session window of 5h, `weekly` is 7d, `monthly` is `other` at 30d, so labels read 5h, 7d, 30d. |
| BR-005 | The provider shares the existing refresh policy and failure cooldown: 60 s on open, 30 s manual, 5 min poll. |
| BR-006 | The Usage page never offers to add or remove an OpenCode Go key. The key belongs to DSH's Models page. |
| BR-007 | The endpoint floors its percent to an integer, so a real but small use displays 0%. |

## 8. Implementation Map

| Path | Change |
|---|---|
| `src/usage-providers/opencode-go.ts` | Endpoint, window mapping, parser, credential resolution, fetch |
| `src/usage-providers/common.ts` | `CREDENTIAL_PROVIDER_IDS`, `CredentialProviderId`, `isCredentialProviderId` |
| `src/usage-providers/index.ts` | `UsageProviderId` widening, `CredentialProviderView`, `CredentialUsageProvider` |
| `src/index.ts` | Credential-backed fetcher, `hasEndpoint`, controller `credentialProviders()`, usage-tool targets, `pinned` schema |
| `src/auth/rpc.ts` | `status` merges the configured provider; `usage` accepts its id |
| `src/client/rpc.ts` | `CREDENTIAL_PROVIDERS`, `USAGE_PROVIDERS` |
| `src/tools/usage.ts` | Tool description names OpenCode Go |
| `package.json`, `pnpm-workspace.yaml` | Peer and dev dependency `@deepseek-ai/dsh-credentials` (the workspace already pinned it) |

Design decision DEC-001: a third id space instead of adding the id to `KEY_PROVIDER_IDS`. The key providers store keys in `usage-keys.json`, accept `keysSet` and show Remove key. OpenCode Go does none of that, so sharing the type would force special cases into the key store and its UI.

Design decision DEC-002: read the credential refs by convention. DSH derives `<ROUTE>_API_KEY` for a configured route and pi-ai names `OPENCODE_API_KEY` natively; both cover the default setups. A custom `apiKeyEnv` on the `opencode-go` route would leave the ref unfound, and the provider would simply not appear.

## 9. Acceptance Criteria

| ID | Criterion | Test |
|---|---|---|
| AC-001 | A reply with rolling 42%, weekly 18% and monthly 100% parses to session 5h, weekly 7d and other 30d windows with their reset times; a reply with no readable window throws | unit |
| AC-002 | A 401 fails with a rejected-key message that does not contain the key | unit |
| AC-003 | A 403 fails with the missing-subscription message | unit |
| AC-004 | `status` reports OpenCode Go as metered, short name "OpenCode Go", one account keyed `key` labelled by the last four characters, and never the key | unit |
| AC-005 | The key comes from `OPENCODE_GO_API_KEY`, then `OPENCODE_API_KEY`, else undefined | unit |
| AC-006 | Without a credential the provider is absent from `status` | unit |
| AC-007 | Two manual refreshes 10 s apart fetch once | unit |
| AC-008 | The client lists OpenCode Go as a usage provider but not as a key provider, so no Add provider entry and no Remove key action | unit |
| AC-009 | The composer gauge shows OpenCode Go for a current `opencode-go` model, and the popover lists it | unit |
| AC-010 | `subscription_usage` includes OpenCode Go and reports its three windows | unit |

## 10. Security and Privacy

The plugin stores no key for this provider. It resolves DSH's credential on the host per fetch, sends it only to `opencode.ai`, redacts it from any error, and gives the Client only the last four characters. The Client bundle imports no new runtime module.

## 11. Risks and Limitations

| ID | Risk | Fallback |
|---|---|---|
| RISK-001 | `zen/go/v1/usage` is not publicly documented and can change. | The row shows "Usage unavailable" with the error; the parser tolerates missing fields and fails only when no window is readable. |
| RISK-002 | A custom `apiKeyEnv` ref on the `opencode-go` route is invisible to the plugin. | Documented here; the provider stays hidden, and nothing else breaks. |
| RISK-003 | A composition without the credentials service has no meters. | `ctx.get('credentials')` returns undefined and the provider is hidden. |
| RISK-004 | The endpoint floors percent, so a real use can read 0%. | Stated in BR-007; the Console meters that carry the exact fraction need a Console sign-in and are out of scope. |

## 12. Verification

- `pnpm test`: 767 tests pass, including the eleven FEAT-005 tests.
- `pnpm build`: tsc and tsdown succeed; `lib/client.js` still requires only `react`, `react-dom` and `react/jsx-runtime`.
- Live read on 2026-11-15 with the DSH credential: `fetchOpencodeGoUsage` from `lib/` returned the three windows with the expected reset instants.
- Not verified: the Settings page in a running DSH, because the web profile loads its own installed copy. Reinstall the plugin into the profile and restart DSH for the host half, then reload the page.

## 13. Changelog

| Date | Change |
|---|---|
| 2026-11-15 | Proposed, approved with the credential-backed key source, and built. |
