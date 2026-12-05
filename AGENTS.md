# dsh-plugin-subscription-usage

A DSH 0.2.2 Cordis plugin. It routes ChatGPT (Codex), Claude, Grok and GitHub Copilot subscriptions as LLM providers. It shows them on Settings, Models, with usage meters.

The Google Antigravity provider was removed in 0.7.0. Google's Antigravity Terms prohibit third-party clients and enforcement suspends accounts. Do not add it back; see `docs/research/antigravity-oauth-risk.md`.

Feature documentation lives in `docs/features/`. Read `FEAT-001` before changing the Models integration or the usage display.

## Facts

- `src/auth`, `src/providers`, `src/translate` and `src/tools` are carry the sign-in, provider, pool and translation core. Keep changes there small.
- `pnpm-workspace.yaml` pins every `@deepseek-ai/dsh-*` package to one version through `overrides`. Mixed versions give two copies of branded types such as `SessionId`, and the build fails with unrelated-looking type errors.
- Claude's `/api/oauth/profile` returns the account email only with the header `anthropic-beta: oauth-2025-04-20`. Without it the account shows as `token-…`. Startup backfills missing emails.
- Codex sends usage in `x-codex-{primary,secondary}-*` headers as 0 to 100 percent. Claude sends `anthropic-ratelimit-unified-{5h,7d}-utilization` as a 0 to 1 fraction. Both arrive on 429 replies too.
- Claude cache lifetime is `claudePromptCacheTtl`, default `auto`: one hour only for top-level live sessions, five minutes for subagent, unknown and auxiliary requests. One-hour requests append `extended-cache-ttl-2025-04-11` to `anthropic-beta`; a 400/403/422 naming ttl, cache_control, the beta or prompt cache degrades the adapter to five minutes for the rest of the process with one warning.
- Session warming is Claude-only and opt-in. The adapter captures the final 1h main-request body at `ClaudeAdapter.onRequestBody`; `src/warming/controller.ts` owns the 54-minute checks, 5-hour cap, miss stop and `session-warming.json` (no prompt text). The only client surface is the `Keep warm` chip in `conversation.session.header.actions`; extended-thinking (type enabled), image, structured-output and forced-tool bodies are unsupported; adaptive thinking is attempted and pauses on a 400. Config is `warm.defaultMinutes` (120) and `warm.maxMinutes` (300).
- The Models page draws its own Edit button on every configurable provider row. A plugin cannot hide it.
- Any other subscriptions plugin must stay disabled in the same profile. Both register the `codex` adapter, and the second fails with `DUPLICATE_ADAPTER`.
- The client bundle imports only `react`, `react-dom` and `react/jsx-runtime` at runtime. Importing `dsh-client-ui-primitives` failed to load in the 0.2.2 web page, so icons are local SVGs and colors use theme tokens `--dsw-alias-*`. Check `lib/client.js` for other `require(` calls after a build.
- Reasoning effort carries across a model switch. `src/client/model-effort.ts` wraps DSH's `ModelDirectory.prototype.select` through `ctx.modelDirectories`: the composer and `/model` picker submit a bare provider/model, so the Host would otherwise apply the new model's default. Delete the wrapper if DSH starts carrying the effort itself.
- `.dsm-w` rows use `display: contents` so cells align on the parent grid. A `title` on the row element shows no tooltip, so put it on the cells.
- The composer gauge measures its flex box before paint and takes the widest detail that fits: every window, one window per provider (`tightestWindow` in `meter.tsx`), the first provider alone, then the meter icon. `.dsm-gauge-ghost` copies measure each detail's natural width, so they must keep `width: max-content` and render the same meters as the visible gauge (as spans, not the button).
- To add a provider, extend `ProviderId`, `PROVIDER_IDS` and `PROVIDER_SHORT_NAMES` in `src/auth/store.ts`, `providerIdSchema` in `src/index.ts`, and `PROVIDERS` in `src/client/rpc.ts`. Register a usage fetcher in `usageFetchers` and `fetcherFor`; `status` then reports the provider as `metered`, and every Client surface picks it up.
- `settings.models.provider-card` is keyed by settings namespace. This plugin draws only on `subscription-models` cards, so usage for another plugin's provider can show in the composer but not on that provider's card.
- Copilot usage comes from `api.github.com/copilot_internal/user` with the GitHub OAuth token (`refreshToken`), not the Copilot API token.
- Usage preferences are a volatile Config field. The client edits them through `ctx.configForms.get('subscription-models')`, and the Usage page holds the Left/Used, pace and composer switches. Models cards show no usage. `composer` replaced the three-way `gauge` mode; the Client reads a saved `gauge: off` as hidden and unsets `gauge` on the next write.
- API key usage providers (Z.ai, Ollama Cloud, Kimi Code, MiniMax, ClinePass, OpenRouter, NanoGPT) are not in `ProviderId`, which drives login, routing and the pool. They live in `src/usage-providers/` under `UsageProviderId`. To add one, write a `KeyProvider`, add its id to `KEY_PROVIDER_IDS` and the pinned union in `src/index.ts`, and to `KEY_PROVIDERS` in `src/client/rpc.ts`. Keys are stored in `usage-keys.json` (0600) and never reach the Client.
- OpenCode Go is usage-only and keyed by DSH itself. Its id lives in `CREDENTIAL_PROVIDER_IDS`, not `KEY_PROVIDER_IDS`: the fetcher resolves `OPENCODE_GO_API_KEY` then `OPENCODE_API_KEY` through `ctx.get('credentials')` on every read, so the plugin stores no key, the Usage row has no add or remove key, and a rotated key applies without a restart. The read is `GET https://opencode.ai/zen/go/v1/usage`; windows are rolling 5h, weekly 7d and monthly 30d; 401 is a bad key and 403 means the workspace has no Go subscription. To add another credential-backed provider, extend `CREDENTIAL_PROVIDER_IDS`, `UsageProviderId`, the `pinned` union in `src/index.ts` and `CREDENTIAL_PROVIDERS` in `src/client/rpc.ts`. `@deepseek-ai/dsh-credentials` is a peer dependency for this.

## Commands

```bash
pnpm build   # tsc and tsdown, writes lib/
pnpm test    # compiles to lib-test/ and runs node --test
```

- Install or remove a plugin through a profile with `dsh plugin --profile <name> add <pkg>`. The CLI refuses to run without `--profile`; the desktop app and `dsh web` normally use `web`.

The `web` profile loads this package from `~/.dsh/profiles/web/node_modules`, which currently symlinks this checkout, so `pnpm build` updates what the GUI loads: reload the page for client changes and restart DSH for host changes. Check `readlink` first; if the link was replaced by a store install, reinstall the plugin into the profile.

- Live UI verification: `npm run webcheck -- [--path PATH] [--wait-for SEL] [--click SEL] [--out FILE] [--width N] [--height N] [--dark] [--full-page]` opens the real Web GUI ($DSH_WEB_URL) in headless Chromium, logs itself in by minting the `dsh-auth-` session cookie from the `client-connection/browser-session` secret in `$DSH_HOME/.credentials.yaml`, then prints a JSON summary (title, console, page errors, screenshot) and exits 1 on page errors. Screenshots land under `.scratch/web-check/`. Never print the secret or the cookie, and add no other use of that record. HTTP 401 means the running profile is not the one named by `DSH_WEB_URL` or the credential record was recreated; re-run after the right profile is up. It uses an already installed Playwright and Chrome, installs nothing, and honors `DSH_WEB_CHECK_PLAYWRIGHT` and `DSH_WEB_CHECK_CHROME` overrides.
