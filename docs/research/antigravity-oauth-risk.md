---
doc_type: research
title: Antigravity OAuth in this plugin, Google's terms, the 2026 bans, and removal
status: research
created: 2026-11-28
last_updated: 2026-11-28
owner: Parth Patel
scope: dsh-plugin-subscription-usage 0.6.2, installed DSH 0.2.2-rc.3
tags:
  - antigravity
  - oauth
  - terms-of-service
  - account-safety
  - removal
---

# Antigravity OAuth in this plugin

## Answer

Do not use an Antigravity subscription through this plugin, and remove the provider from the plugin.

The route is a third-party client for Google's Antigravity backend, which Google's Antigravity Terms of Service and FAQ both call a violation. Google enforces it with a server-side 403 on the account, not a client-fingerprint check, so no header, user-agent, OAuth-client or volume change makes it safe. The first mass wave, in February 2026, was publicly reversed while the rule stayed in place. A second wave started around 2026-11-14 and is still producing suspensions on 2026-11-28. The suspension covers the Antigravity account, and the same error also blocks Gemini CLI and Gemini Code Assist. A first suspension can be appealed once; a repeat is permanent.

No workaround survives contact with Google's own statements. Supplying your own OAuth client changes the app, not the access path. Wrapping the official `agy` CLI inside a coding agent is "not supported under consumer plans", and a Google maintainer says it is not permitted even when the CLI handles its own sign-in and the client identifies itself correctly. Automated account rotation, which this plugin's pool implements, is named separately as unsupported. The official ACP route is documented for editors and was permitted for T3 Code in one staff reply, but later staff statements and November suspensions keep it contested. It also provides an agent, not the model endpoint this plugin needs.

Implementation update, 2026-11-28: the provider was removed in 0.7.0. Startup deletes the stored Antigravity session and cached model list.

The compliant choice is a Google AI Studio Gemini API key or Vertex AI. Google's own advice to third-party agent builders is exactly that. DSH's bundled `pi-ai` adapter already exposes a `google` provider with `GEMINI_API_KEY`, so the replacement does not need this plugin. A consumer Google AI Pro or Ultra plan does not include an API key; API usage is billed separately. Gemini 4 Hydrogen has a free tier, and paid rates start at $1.50 input and $7.50 output per 1M tokens.

The suspension is product-scoped. Google staff said in September 2026 that "the account in question is the Antigravity account", and no verified report shows Gmail, Drive or payments lost to this. Whole-account claims are not supported by Google's text or by the verified reports.

## What the plugin does today

The Antigravity route is a full third-party client for the Antigravity backend:

| Part | Behaviour | Source |
|---|---|---|
| OAuth client | Uses the public Antigravity desktop client id and secret, copied from `pi-antigravity` | `src/providers/antigravity-oauth-client.ts:7` |
| User agent | `antigravity/1.104.0 dsh-plugin-subscription-usage` | `src/providers/antigravity.ts:59` |
| Scopes | `cloud-platform`, `cclog`, `experimentsandconfigs`, plus email/profile/openid | `src/providers/antigravity.ts:67` |
| Login | Google authorization code with PKCE on loopback port 51121, the Antigravity callback port | `src/providers/antigravity.ts:148` |
| Account setup | Calls `loadCodeAssist` and, when no project exists, `onboardUser`, creating a Cloud AI Companion project | `src/providers/antigravity.ts:230` |
| Catalog | Calls `fetchAvailableModels` for discovery and for usage | `src/providers/antigravity.ts:391`, `:444` |
| Generation | Posts the `v1internal` envelope to `daily-cloudcode-pa.googleapis.com` and falls back to `cloudcode-pa.googleapis.com` | `src/providers/antigravity.ts:122`, `:476` |
| Background traffic | Catalog refresh runs hourly; usage polling runs every five minutes while the Usage page is visible | `src/index.ts:1532`, `src/client/store.ts:10` |
| Accounts | Optional pool rotates several Google accounts by quota, with a quota-aware strategy | `src/index.ts:297`, `src/index.ts:1187` |
| Consent | No terms warning in the README, the sign-in card or the docs | `README.md:13`, `:59`, `:77` |

The background traffic is a direct hazard, not a side note. `fetchAntigravityUsage` calls `fetchAvailableModels` and `loadCodeAssist` on every usage refresh, and `fetchAvailableModels` is one of the two calls the maintainers of `antigravity-auth` name as intercepted. The plugin also refreshes the model catalog every hour, so a user who stops chatting but leaves DSH open keeps sending third-party requests. Google's appeal guidance warns that leftover background traffic triggers a second, permanent suspension after reinstatement.

The custom `antigravity.clientId` / `clientSecret` option does not change any of this. It replaces the OAuth application, not the service being accessed, and the Terms restrict third-party access to the service itself.

## Google's rule

The Antigravity Terms of Service say, in the abuse and interference paragraph (the page has no numbered headings, so community references to "Section 6" are informal):

> You must not abuse, harm, interfere with, or disrupt the Service. This includes, but is not limited to, using the Service in connection with products not provided by us. Using third party software, tools, or services to access the Service (e.g. using OpenClaw with Antigravity OAuth) is a breach of this Agreement. Such actions may be grounds for suspension or termination of your Antigravity and/or Gemini CLI accounts.

Source: https://antigravity.google/terms, accessed 2026-11-28. The page carries no effective date.

The official FAQ answers the exact question twice:

> Why can't I use third-party software (such as Claude Code, OpenClaw, or OpenCode) with my Antigravity login?
>
> Using third-party software, tools, or services to access Antigravity is a violation of our Terms of Service and severely degrades the experience for legitimate product users. Such actions can result in suspension or termination of your account. To use a third-party coding agent with Gemini, we recommend using a Gemini Enterprise or Google AI Studio API key.

> Can I use Antigravity CLI headless mode in third-party coding agents or automate account switching?
>
> Antigravity CLI headless mode (`agy -p`) is intended for direct scripting and CI workflows. Wrapping `agy` inside third-party coding agents or applications, or automating account rotation, is not supported under consumer plans.

Source: https://antigravity.google/docs/faq/, accessed 2026-11-28.

This plugin is a third-party coding agent wrapping the Antigravity backend, and its pool automates account rotation. Both sentences apply.

Google staff have repeated the position, and in some places tightened it:

- 2026-03-27, Mrinal Ghosh (Google), on a suspension thread: third-party access "is a violation of applicable terms and policies. Such actions may be grounds for suspension or termination of your account." https://discuss.ai.google.dev/t/i-got-banned-in-antigravity/136300
- 2026-09-03, Varun Mohan, on the scope of the ban: "the account in question is the Antigravity account. We will change the ToS wording here to make that clearer." https://x.com/_mohansolo/status/2095529407033000260
- 2026-11-09, Google forum support, on appeals: submit the form once; processing takes 48 to 72 hours; no status email; one appeal per account; repeat violations are permanent; remove third-party wrappers and revoke grants at https://myaccount.google.com/permissions before signing in again; for third-party agents, "use a Google AI Studio or Vertex AI API key rather than an Antigravity login." https://discuss.ai.google.dev/t/account-blocked-from-antigravity-violation-of-terms-of-service-appeal-for-reinstatement/198859
- 2026-11-12 and 2026-11-23, Google Antigravity maintainers in the CLI repository: interactive ACP clients that launch the unmodified official binary are treated differently from wrapping `agy` as a backend worker; wrapping `agy` in a third-party coding agent is "not permitted even when agy handles its own sign-in locally, tokens are untouched, and clientInfo.name is set accurately"; automated account rotation is not allowed. https://github.com/google-antigravity/antigravity-cli/issues/1493 and https://github.com/google-antigravity/antigravity-cli/issues/1701

The ACP exception is narrow, contested and not enough for this plugin. Google documents `agy acp` for editors, and a staff reply permitted T3 Code's unmodified, interactive use. The FAQ's "third-party coding agents or applications" covers an agent host like DSH, and users report ACP-route suspensions too. Even if the policy boundary moved, ACP gives an agent that brings its own tools and permissions, not the token-level model stream a DSH provider must return.

The appeal form is https://forms.gle/hGzM9MEUv2azZsrb9. It covers Antigravity, Gemini CLI and Gemini Code Assist.

## Enforcement history

This is not a single incident or an unannounced policy change that might blow over. Google has now enforced the same rule in two waves and kept it after reversing the first.

| Date (2026) | Event |
|---|---|
| 02-12 to 02-14 | First mass wave, after OpenClaw and similar clients used Antigravity logins. Users report 403s and paid accounts restricted. |
| 02-26 | Changelog v1.19.6 adds an "Account Remediation Pathway" for ToS suspensions. |
| 02-27 | Google Antigravity on X restores everyone restricted for third-party tools and says using them "remains against our terms". https://x.com/antigravity/status/2027435365275967591 |
| 03-12 | Google staff confirms it unbanned "every single user affected by the initial wave" and that a later violation means a permanent ban. https://discuss.ai.google.dev/t/update-on-antigravity-tos-ban/131424 |
| 06-18 | Gemini CLI and Gemini Code Assist stop serving consumer Google AI Pro, Ultra and free users, removing the old "Gemini CLI OAuth" alternative. https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/ |
| 11-03 | A user who ran only the official `agy` CLI, started by another local program, is suspended. https://discuss.ai.google.dev/t/appeal-request-antigravity-cli-suspended-no-third-party-oauth-client/197943 |
| 11-14 | Detection tightens. `oh-my-pi` pauses its Antigravity provider in a merged PR. https://github.com/can1357/oh-my-pi/pull/19223 |
| 11-15 | `antigravity-auth` publishes a PSA: `403 TOS_VIOLATION` on `streamGenerateContent` and `fetchAvailableModels`; the lock also breaks the official `agy` CLI; one appeal only. https://github.com/cortexkit/antigravity-auth/issues/74 |
| 11-16 to 11-28 | `pi-antigravity` collects ban reports, including nine users. The maintainer says the cause is "server-side policy enforcement rather than something that can be made compliant by tweaking client headers or fingerprints", and ships a warning in v0.15.0. New reports arrive on 2026-11-28. https://github.com/Rahularya01/pi-antigravity/issues/154 |
| 11-22 to 11-23 | T3 Code users report suspensions after delegating to an Antigravity provider, and one on a fresh paid account through a T3-managed `antigravity-acp` install with no proxy. https://github.com/pingdotgg/t3code/issues/40713 and https://github.com/pingdotgg/t3code/issues/41536 |
| 11-23 to 11-27 | Users report unbans after 2 to 10 days. A second violation after reinstatement is permanent, and a forum case shows Google declining a second review. |
| 11-27 | `oh-my-pi` retires its Antigravity integrations rather than fixing them further. https://github.com/can1357/oh-my-pi/issues/19343 |

A conservative count from the threads read is 15 or more distinct users reporting November suspensions, some with several accounts. That is a self-selected sample, not a ban rate. The direction is still clear: every maintainer who spoke either warns or removes the direct OAuth route.

A probe on 2026-11-28 confirms the OAuth client is still active: posting a deliberately invalid authorization code with the Antigravity client id and secret returns `invalid_grant` (400), not `invalid_client`. Google has not revoked the client. The ban is applied per account, not per client. The plugin can still authenticate a clean account today, which is exactly the trap.

## Why there is no safe configuration

| Proposed workaround | Why it does not work |
|---|---|
| Use your own Google Cloud OAuth client | Changes who owns the OAuth app, not who accesses the service. The Terms target third-party access to Antigravity, not the client id. `pi-antigravity` already offers a custom client and still reports bans. |
| Change the user agent, headers or TLS fingerprint | The failure is an account-level 403, and `pi-antigravity`'s maintainer calls it "not something that can be made compliant by tweaking client headers or fingerprints." Google also rejects some prompts that contain another client's tool names. |
| Use one account, low volume | Still a third-party client. At least one fresh account was suspended on its first request, which points at an account or machine flag rather than volume. |
| Keep the plugin signed in but idle | Usage polling every five minutes and the hourly catalog refresh keep sending `fetchAvailableModels` and `loadCodeAssist` requests. |
| Use the pool | Google's FAQ explicitly names "automating account rotation" as unsupported, and a Google maintainer repeats it. |
| Drive the official `agy` CLI from the plugin | Google's FAQ says wrapping `agy` in third-party coding agents is not supported on consumer plans, and a maintainer says it is not permitted even with correct client identity. A user who ran only the official CLI programmatically was suspended on 2026-11-03. |
| Use ACP like an editor | ACP is documented for editors, and staff permitted T3 Code's interactive use, but the FAQ covers agent hosts and later statements restrict backend workers. Reports of ACP-route bans continue. The boundary is unresolved, so this is not a safe product decision. It also returns an agent, not a model stream. |
| Read usage only, do not generate | Usage reads hit the same gateway (`fetchAvailableModels`, `loadCodeAssist`) with the same OAuth token. The same rule and the same enforcement apply, and Google's appeal guidance calls out leftover background traffic. |

There is no configuration of this provider that is both useful and compliant. The only compliant Antigravity use is a human using Google's own App, CLI, IDE or extensions.

## What to use instead

| Option | What it gives | Cost | Compliance |
|---|---|---|---|
| Google AI Studio Gemini API key | Gemini 4 models in DSH through the bundled `pi-ai` adapter (`google` provider, `GEMINI_API_KEY`, `generativelanguage.googleapis.com/v1beta`) | Free tier on Gemini 4 Hydrogen; paid Hydrogen at $1.50 input and $7.50 output per 1M tokens. Carbon and Argon are $2/$10 now and double on 2026-12-01 | Google's recommended path for third-party coding agents |
| Vertex AI | Gemini through your own Google Cloud project, or a Gemini Enterprise licence | Google Cloud API pricing | Google's recommended path, and the route for enterprise |
| Gemini API Antigravity agent | The managed Antigravity agent (`antigravity-preview-09-2026`) through the Interactions API | Standard Gemini list rates; sandbox compute free during preview | Official API product, not the consumer entitlement |
| Official Antigravity App, CLI, IDE or extensions | The subscription as intended, used by you | Included in your plan | Compliant |
| Google AI Pro / Ultra as an API entitlement | No page lists API usage as a plan benefit; Google directs third-party agents to an API key, billed separately | Not applicable | Not a route for DSH |
| Gemini CLI OAuth in DSH | Consumer access ended on 2026-06-18; paid API and enterprise licences remain | Not applicable to AI Pro or Ultra | Not available |

The practical replacement in DSH is the first row: add a Google provider on the Models page for the host's `pi-ai` adapter and set `GEMINI_API_KEY`. The free tier uses your prompts to improve Google's products; the paid tier does not. The Antigravity agent API is the sanctioned way to get the managed agent harness, but it is a separate, token-billed product, not the subscription.

## Recommendation for the plugin

Remove the Antigravity provider. Keep the rest of the plugin: Codex, Claude, Grok, Copilot and the API-key usage providers.

Reasons, in order:

1. The feature exists to do the thing Google prohibited, so it cannot be fixed by a warning, a flag or a smaller footprint. The warning in `pi-antigravity` did not stop bans.
2. It has already cost one account. Every install is exposed to the same outcome, and a second violation after reinstatement is permanent.
3. The maintainers of the closest projects have already moved: `oh-my-pi` retired its Antigravity integrations on 2026-11-27, and T3 Code removed its direct quota read and kept only the contested ACP path. Shipping raw OAuth here is behind the ecosystem's direction.
4. It creates distribution risk. A published npm package that signs users into a service whose terms prohibit third-party clients invites reports, takedowns and reputational damage.
5. Google offers a sanctioned replacement, so users are not left without a path.

What removal touches:

- Delete `src/providers/antigravity.ts` (743 lines), `src/providers/antigravity-oauth-client.ts` (8), `src/translate/antigravity.ts` (489), `antigravity-images.ts` (62), `antigravity-schema.ts` (138), `antigravity-thinking.ts` (41), and the three Antigravity test files (1,267 lines).
- Trim `ProviderId`, `PROVIDER_IDS` and `PROVIDER_SHORT_NAMES` in `src/auth/store.ts`; the `AntigravitySession` type and `ProviderAccounts` entry; the config schema, `DEFAULT_MODELS`, flows, exchange, usage and adapter wiring in `src/index.ts`; `PROVIDERS` in `src/client/rpc.ts`; the generic mentions in `models-directory.ts`, `provider-settings.ts`, `pool-health.ts`, `tools/usage.ts` and `providers/common.ts`.
- Purge stored Antigravity sessions and cached model entries on upgrade, and tell users to revoke the grant at https://myaccount.google.com/permissions. Do not leave refresh tokens on disk after the provider is gone.
- Update `README.md` (hero alt, intro, provider table, requirements, quick start, configuration, screenshots), `locale/en.json`, `locale/zh.json`, `package.json` description, `AGENTS.md`, and the Antigravity references in FEAT-001, FEAT-003, FEAT-004 and the prompt-cache research note.
- Add a short README note that Antigravity OAuth is not supported because Google prohibits third-party access, and point to the Gemini API key route.
- Release as a breaking change (0.7.0). Suggested title: `feat(antigravity)!: remove the Antigravity provider`, with a body citing the Terms paragraph, the 2026 bans and the API-key replacement.

The alternative, keeping the provider with a warning, is not acceptable. A warning does not change the plugin's behaviour or Google's enforcement, and the plugin would keep polling the intercepted endpoints in the background.

A separate ACP-based Antigravity integration is a different product, not a provider: it would launch Google's CLI as an agent, keep its own tools and permissions, and depend on a policy boundary Google has not settled. It should not be built into this plugin as a replacement.

## If your account is currently suspended

1. Stop using this plugin's Antigravity route. Sign out and delete the stored session.
2. Revoke the grant at https://myaccount.google.com/permissions so background traffic cannot keep arriving.
3. Submit the appeal form once, signed in to the affected account: https://forms.gle/hGzM9MEUv2azZsrb9. Do not submit duplicates. The quoted time is 48 to 72 hours; reports range from 2 to 10 days.
4. Keep every third-party wrapper removed until access returns. A second violation after reinstatement is permanent.
5. If the account is managed by Gemini Enterprise or a Cloud organization, use Google Cloud Support instead of the consumer form.

## What would change this recommendation

- Google publishing an OAuth or API programme that lets third-party clients spend a consumer Antigravity subscription, with terms that say so.
- Google explicitly allowing `agy` ACP or headless mode inside third-party coding agents, documenting authentication and limits for it, and enforcement following that permission.
- The Terms paragraph being removed or narrowed, with enforcement following.

None of those is true on 2026-11-28. Google has moved the other way: the SDK needs a Gemini API key or Vertex, the FAQ names wrappers and account rotation as unsupported, and the November wave is still active.

## Sources

- Antigravity Terms of Service: https://antigravity.google/terms (accessed 2026-11-28)
- Antigravity FAQ, third-party software and headless mode: https://antigravity.google/docs/faq/ (accessed 2026-11-28)
- Antigravity plans: https://antigravity.google/docs/plans/ (accessed 2026-11-28)
- Antigravity CLI headless mode: https://antigravity.google/docs/cli/headless/ (accessed 2026-11-28)
- Antigravity CLI ACP: https://antigravity.google/docs/cli/acp/ (accessed 2026-11-28)
- Antigravity SDK, API-key quickstart: https://antigravity.google/docs/sdk/overview/ (accessed 2026-11-28)
- Gemini API Antigravity agent: https://ai.google.dev/gemini-api/docs/antigravity-agent (accessed 2026-11-28)
- Gemini API pricing: https://ai.google.dev/gemini-api/docs/pricing (accessed 2026-11-28)
- Google staff, ToS reply, 2026-03-27: https://discuss.ai.google.dev/t/i-got-banned-in-antigravity/136300
- Google staff, scope clarification, 2026-09-03: https://x.com/_mohansolo/status/2095529407033000260
- Google staff, appeal and wrapper guidance, 2026-11-09: https://discuss.ai.google.dev/t/account-blocked-from-antigravity-violation-of-terms-of-service-appeal-for-reinstatement/198859
- Google Antigravity, restoration of the first wave, 2026-02-27: https://x.com/antigravity/status/2027435365275967591
- Google staff, first-wave update, 2026-03-12: https://discuss.ai.google.dev/t/update-on-antigravity-tos-ban/131424
- Gemini CLI to Antigravity CLI transition, 2026-05-19: https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
- Official `agy`-only suspension, 2026-11-03: https://discuss.ai.google.dev/t/appeal-request-antigravity-cli-suspended-no-third-party-oauth-client/197943
- `pi-antigravity` ban thread and maintainer reply, 2026-11-16 to 2026-11-28: https://github.com/Rahularya01/pi-antigravity/issues/154
- `oh-my-pi` pauses the provider, 2026-11-14: https://github.com/can1357/oh-my-pi/pull/19223
- `oh-my-pi` retires the integrations, 2026-11-27: https://github.com/can1357/oh-my-pi/issues/19343
- `antigravity-auth` PSA, 2026-11-15: https://github.com/cortexkit/antigravity-auth/issues/74
- T3 Code suspension reports, 2026-11-22 and 2026-11-23: https://github.com/pingdotgg/t3code/issues/40713 and https://github.com/pingdotgg/t3code/issues/41536
- Google Antigravity CLI maintainers, ACP and rotation limits, 2026-11-12 and 2026-11-23: https://github.com/google-antigravity/antigravity-cli/issues/1493 and https://github.com/google-antigravity/antigravity-cli/issues/1701
- Gemini API terms and billing: https://ai.google.dev/gemini-api/terms and https://ai.google.dev/gemini-api/docs/billing (accessed 2026-11-28)

## How this was checked

- Read the plugin route end to end: OAuth client, scopes, endpoints, background calls, pool and UI copy.
- Fetched the Terms, FAQ, plans, CLI headless, ACP and SDK pages from Google on 2026-11-28 and quoted them verbatim.
- Read the Google forum staff replies and the dated GitHub and X threads above. Community claims are marked as reports, not policy.
- Probed the OAuth token endpoint with an invalid code to confirm the client id and secret are still accepted (HTTP 400 `invalid_grant`, not `invalid_client`).
- Checked DSH's bundled `pi-ai` adapter for a Gemini API provider: `google` with `GEMINI_API_KEY` at `generativelanguage.googleapis.com/v1beta`, plus `google-vertex`.
- Did not sign in to Antigravity or send a generation request: that would risk another account and would add no evidence.