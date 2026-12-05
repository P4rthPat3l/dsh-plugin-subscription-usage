---
doc_type: research
title: Prompt caching, cache retention, and keeping a session warm
status: research
created: 2026-11-12
last_updated: 2026-12-05
owner: Parth Patel
scope: dsh-plugin-subscription-usage 0.9.0, installed DSH 0.2.2 build, provider documentation retrieved 2026-12-05
tags:
  - prompt-cache
  - cache-retention
  - claude
  - codex
  - cost
---

# Prompt caching and session warming

This revision replaces the 2026-11-28 research note. The provider pages were fetched again on 2026-12-05. The plugin is now 0.9.0, and the Claude 1-hour TTL path described as a proposal in the old note has shipped. The question is narrower now: can we keep an expensive session warm for 3 to 5 hours, and what is the cheapest reliable way to do it?

## 1. The answer

For Claude, yes, with conditions. For the other routed providers, not yet, and for some of them never.

Anthropic documents two cache lifetimes: 5 minutes by default and 1 hour with `{"ttl": "1h"}`. There is no documented 3-hour or 5-hour retention. A gap of 3 to 5 hours therefore always exceeds the maximum TTL, which is exactly why a session that had a high hit rate can return 0% after a long pause. The cache did not "go cold" because of inactivity in some vague sense. Its documented lifetime ended.

The only documented way to keep an Anthropic prefix alive is to read it before the lifetime ends. A cache hit refreshes the entry for no additional write cost. With the 1-hour TTL, one request every 54 minutes (90% of the TTL) keeps the prefix alive. For a 3-hour absence that is 3 pings. For 5 hours it is 5 pings. The pings must carry the same prefix and the same cache breakpoints.

That cadence is cheap on current Claude models because cache reads are discounted far below input:

| Model | Base input | 1h cache write | Cache read | Read as share of input |
|---|---:|---:|---:|---:|
| Claude Opus 5.5 | $4 / MTok | $8 / MTok | $0.20 / MTok | 5% |
| Claude Sonnet 5.5 | $2 / MTok | $4 / MTok | $0.10 / MTok | 5% |
| Claude Sonnet 4.6 | $3 / MTok | $6 / MTok | $0.30 / MTok | 10% |
| Claude Opus 4.5 | $5 / MTok | $10 / MTok | $0.50 / MTok | 10% |

For a 200k-token prefix on Opus 5.5, one cold resume with a 1-hour write costs $1.60. Five warm reads over 5 hours cost $0.20. That is 12.5% of the cold cost, an 87.5% saving, before counting the latency of reprocessing 200k tokens. On Sonnet 4.6 the saving is 75%. The break-even count is the write price divided by the read price: 40 pings on Opus 5.5 or Sonnet 5.5, 20 pings on Sonnet 4.6 or Opus 4.5. At one ping every 54 minutes, even the 40-ping break-even is 36 hours, so a 5-hour window is comfortably inside the profitable range.

Pinging every 5 minutes under the default 5-minute TTL is the wrong design. Keeping a 200k prefix warm for 5 hours needs 74 pings, which cost about $2.96 on Opus 5.5 at the 5% read rate. That is more than the $1.60 cold rewrite, and it is 74 requests against rate limits. The 1-hour TTL is what changes the economics. A warmer that does not force the 1-hour TTL should not be built.

Reliability is the hard part, and the answer is "documented but not guaranteed". Anthropic documents that a hit refreshes the lifetime and that entries have a minimum lifetime of 5 minutes or 1 hour, after which they are "promptly, though not immediately, deleted". It does not document a no-eviction guarantee, a server-load policy, or retention beyond 1 hour. A warm ping can miss because of early eviction, a changed prefix, a different account, a model switch, or a routing change. The warmer must treat a miss as a stop condition, not as a reason to keep rewriting the cache.

For the other providers, the case is weaker:

- **OpenAI**: GPT-5.6 and later support a 12-hour minimum lifetime through `prompt_cache_options.ttl: "12h"` in the Responses API, at a 2.5x write rate. That covers a 3 to 5 hour absence without any pings. Earlier models support `prompt_cache_retention: "24h"`, but the docs describe it as "typically around 30 minutes and can retain them for up to 24 hours", so it is best effort. Pinging an earlier-model cache is not clearly cheaper: reads are 0.1x input on most models, and writes have no surcharge, so the break-even against a cold turn is only 10 pings, before counting the 5 to 10 minute in-memory TTL. The Codex subscription backend is not the public Responses API, and its support for either parameter is undocumented. Measure before building.
- **Google Gemini**: implicit caching is best effort, up to 24 hours in RAM and 12 hours on SSD for Gemini 4, and the docs explicitly say "priming or periodic keep-alive requests do not guarantee that a prefix stays cached". Explicit caching can be extended with a `PATCH` that changes only the TTL, with no inference, but explicit caching is limited to Gemini 3 and 2.5, and this plugin removed its Gemini route in 0.7.0. Not a target.
- **DeepSeek, xAI, Groq, OpenRouter, Ollama Cloud, Copilot, and the key-based usage providers**: their caches are automatic prefix caches, gateway pass-throughs, or subscription-side caches with undocumented or long retention. None documents a per-request touch that this plugin can control. Building a timer for them would spend quota on an unverified effect.

The recommendation is a Claude-only, opt-in, top-level-session warmer with a 1-hour TTL, a 54-minute interval, a 5-hour maximum, exact request capture, `max_tokens: 0` pre-warming for sessions without thinking, replay-and-abort only where pre-warming is rejected, account pinning, per-session persistence, cache-miss stop, and visible cost. Build it in phases and verify the wire behavior before shipping the timer.

### What this means for the reported 3 to 5 hour gap

The observation is consistent with the documented limit. A main Claude session uses the 1-hour TTL under the plugin's `auto` setting. After 3 to 5 hours that entry has expired. The next request pays a full cache write on the whole prefix, which is the 2x line in the table above, and the session reports 0% cache read. This is not a bug in the plugin, and it is not evidence that Anthropic keeps caches for 3 to 5 hours and then evicts them. It is the 1-hour maximum doing its job.

Three other causes can produce the same 0% and should be ruled out first:

1. **A different account served the request.** Caches are isolated by organization and, on the Claude API, by workspace. If a pool switched accounts during the pause, the new account has no entry. This is likely for users with two accounts on one provider.
2. **The prefix changed.** A model switch, an effort change, a changed tool set, a compaction, an added or removed image, or a new system reminder before the cache breakpoint invalidates the entry. A restart that changes the system prompt or tool list does the same.
3. **The request was below the minimum cacheable length.** Newer Claude models need 512 tokens, Sonnet 5 and 4.6 need 1,024, Opus 4.6 and 4.5 need 4,096. A short session never cached anything, so its "hit rate" was never real.

A cache hit after 3 to 5 hours would require either a provider with a documented longer lifetime (OpenAI 12h, Gemini best effort) or a warm loop that refreshed the 1-hour Claude entry. There is no third mechanism.

## 2. How prompt caching works

### 2.1 The cache is a prefix, not a memory

A model request is a sequence of tokens: tool definitions, a system prompt, then messages. Transformers compute key and value tensors for every token at every layer. Those tensors are the KV cache. Prompt caching stores the KV tensors for a prefix of the request so a later request with the same prefix can skip the prefill computation and the corresponding input-token charge.

The match is exact and positional. A cache entry is keyed by a hash of the prefix up to a marked block. If one byte changes anywhere before that block, the hash changes and the entry does not match. There is no per-file, per-message, or semantic matching. Anthropic states it directly: "Cache hits require 100 percent identical prompt segments, including all text and images up to and including the block marked with cache control."

This is why message ordering, tool order, whitespace, JSON key order, and a timestamp in the system prompt matter. It is also why adding a new message at the end is safe: the old prefix is unchanged, so the old entry still matches, and only the new suffix is processed.

### 2.2 The related mechanisms

| Name | What is stored | Who exposes it | What it is for |
|---|---|---|---|
| KV cache | Key and value tensors for processed tokens | Every transformer runtime; not usually an API feature | Avoid recomputing attention for tokens already seen in the same generation |
| Prompt cache / prefix cache | KV tensors for a request prefix, keyed by an exact prefix hash | Anthropic, OpenAI, Gemini, DeepSeek, xAI, Bedrock | Avoid prefill cost and latency across requests |
| Context cache / explicit cache | A provider-side cache object with its own ID, TTL, and storage bill | Gemini explicit caching, some Bedrock and Vertex paths | Reuse a large document or instruction block across many requests, with control over lifetime |
| Session cache | The provider's per-conversation state, such as `previous_response_id` or a stored interaction | OpenAI Responses, Gemini Interactions | Avoid resending history; not the same as a prefix cache, and it can hide what is actually cached |

The practical difference is control. A prompt cache is usually automatic and tied to the request bytes. An explicit context cache has a handle, a TTL, and sometimes an update call. A session cache is provider-managed state and may or may not reuse KV tensors.

### 2.3 What makes a request eligible for a hit

A hit needs all of the following:

1. **The same provider account and cache domain.** Anthropic isolates by organization and, on the Claude API, by workspace. OpenAI isolates by organization and does not reuse across regional processing boundaries. A pool switch or a re-login can land in a different domain.
2. **The same model.** Each model has its own cache. Switching models recomputes the request.
3. **An exact prefix up to a cache breakpoint.** Anthropic requires an explicit `cache_control` mark, or one top-level automatic mark. OpenAI uses implicit breakpoints, or explicit ones on GPT-5.6 and later. Gemini uses implicit matching or an explicit cached-content object.
4. **A prefix at or above the model's minimum.** Anthropic: 512 tokens on the newest families, 1,024 on several, 4,096 on Opus 4.6 and 4.5. OpenAI: 1,024 visible tokens on GPT-5.6 and later, model-dependent earlier. Gemini: 4,096 on Gemini 4 and 3, 2,048 on 2.5.
5. **A request inside the cache lifetime.** Anthropic: 5 minutes or 1 hour, measured from the start of the request that wrote or read the entry. OpenAI: 5 to 10 minutes in memory, 30 minutes or 12 hours with the newer TTL controls. Gemini: best effort, up to 24 hours.
6. **A read that the provider routes to the machine holding the entry.** OpenAI documents per-machine caches, overflow routing above 15 requests per minute, and a routing hash. Anthropic documents organization and workspace isolation but not machine routing. Gemini documents capacity and request-routing eviction.

The order also matters. Anthropic renders `tools` first, then `system`, then `messages`. A change to a tool definition invalidates the tool cache, the system cache, and every message entry behind it. A change to the system prompt invalidates the system and message caches but leaves the tool cache. A change to a message invalidates only that message and later ones. OpenAI uses a similar prefix order, with hidden system content ahead of the visible prompt. Gemini serializes model config and built-in tools, then tools, then `system_instruction`, then contents, which is a different order and a different set of traps.

### 2.4 TTL, refresh, and eviction

TTL means time to live: how long the provider promises to keep an entry after its last use. It is not an idle timeout in the application sense, and it is not a guarantee that the entry survives to the last second.

Anthropic's rule is precise and useful: "The lifetime is measured from the start of the request that writes or reads the cache entry, not from the end of its response." A cache hit refreshes the entry "for no additional cost each time the cached content is used". So the timer resets on a read. The entry is not extended by wall-clock time alone. If a response takes 4 minutes and the TTL is 5 minutes, the next request must start within about 1 minute of the response finishing.

The documented lifetime is a minimum, not a maximum. Anthropic says entries have a "minimum lifetime of 5 minutes (standard) or 1 hour (extended), after which they are promptly, though not immediately, deleted." That wording is why a 3 to 5 hour retention claim cannot be supported: the docs never promise it, and the observed 0% is the expected outcome. It also means an entry can disappear at the boundary, not exactly at 5:00 or 60:00.

Eviction is the provider removing an entry before the client is done with it. Anthropic does not document a load-based eviction model. OpenAI documents machine-local storage, routing, and capacity limits. Gemini documents explicit capacity and request-routing eviction and says keep-alive does not guarantee retention. DeepSeek documents a best-effort disk cache. The practical rule is the same everywhere: TTL is a target, not an SLA. A warmer must detect misses and stop rather than assume every ping hits.

### 2.5 Cold start and resume

A cold start is a request whose prefix is not in the cache. The provider processes the whole prompt, pays the input or cache-write rate, and writes a new entry at the cache breakpoint. For a 200k-token Claude prompt that is the difference between a few hundred milliseconds and several seconds of prefill, plus the write charge. For the user, it looks like a slow first token and a large quota jump.

A resume after a long pause is a cold start unless the provider has a documented longer lifetime or something refreshed the entry. Reconstructing the session locally does not help: the provider does not have the KV tensors. Sending the same messages with the same tools and system prompt is necessary, but it is only sufficient if the entry still exists.

### 2.6 Can a lightweight request preserve the cache?

Sometimes. The request must do all of the following:

1. Reach the same provider account and model.
2. Contain the same prefix, byte for byte, up to a cache breakpoint.
3. Read the entry before its TTL ends.
4. Be accepted by the provider in a form that does not generate a large response.

Anthropic documents the cleanest version: `max_tokens: 0`. The API reads the prompt, writes the cache at any `cache_control` breakpoint, returns an empty content array and a usage block, and bills zero output tokens. It is rejected if `stream: true`, if extended thinking is enabled, if structured outputs are set, or if `tool_choice` forces a tool. A pre-warm that finds an existing entry reads it and refreshes the lifetime; a pre-warm that misses pays a cache write, which is the same as a cold resume. The docs recommend pre-warming on a schedule and say to send a new pre-warm at least every 5 minutes for the 5-minute TTL, or to use the 1-hour TTL for longer gaps.

OpenAI documents `prompt_cache_options.prewarm: true` for GPT-5.6 and later, with writes billed at the selected lifetime's write rate. Gemini's implicit cache has no touch API and explicitly does not guarantee that pings preserve it. Gemini's explicit cache can be extended with a `PATCH` on `expireTime` or `ttl`, which is cheaper than inference and is the one case where "warming" is really "renewing a lease".

A request that appends a user message, as OpenCode does, also works. The old prefix is still before the breakpoint, so the new message does not invalidate it. The request reads the prefix and pays for the new message and the generated reply. This is more portable than `max_tokens: 0` because it works with thinking and streaming, but it produces output tokens and can emit a tool-call block if the prompt is not explicit.

A request that replays the exact last turn and aborts after the first stream event is a third option. It avoids appending a message and avoids output if the abort lands before generation, but whether the provider still counts the read and refreshes the TTL is not documented. It is an experiment, not a design assumption.

### 2.7 Why the hit rate is high at first and 0% later

The pattern is the expected life cycle of a prefix cache:

1. **First turn**: the prefix is written. Cache write tokens are reported, read tokens are zero.
2. **Next turns within the TTL**: the previous prefix is read, only the new suffix is written. The hit rate is high because most of the prompt is old.
3. **A pause longer than the TTL**: the entry expires. The next request has no prefix to read. It writes the whole prefix again, reports zero read tokens, and the computed hit rate is 0%.
4. **A resume after that**: the session is back to step 1 until the next pause.

A 3 to 5 hour pause is step 3 for Claude. It is also step 3 for OpenAI's 5 to 10 minute in-memory cache, and for Gemini's best-effort cache if the entry was evicted. The only providers where the pause might not produce a cold start are those with a documented longer lifetime: OpenAI GPT-5.6+ at 12 hours, Gemini's 24-hour best-effort cache, and providers with multi-hour automatic retention such as DeepSeek.

The diagnostic order should be:

1. Check the gap against the model's documented TTL.
2. Check the account that served the before and after requests.
3. Check the model and effort.
4. Check whether the prefix changed, including tools, system prompt, compaction, images, and any dynamic text.
5. Check that the prompt was above the minimum cacheable length.
6. Only then consider provider eviction.

Anthropic's cache diagnostics API can answer step 4 directly: pass `diagnostics.previous_message_id` and read `cache_miss_reason.type` (model, system, tools, messages, previous message not found, unavailable). It reports the first divergence and an estimated token count after it. The plugin does not use it today; adding it to a debug mode would turn "0% again" into a specific cause.

## 3. Provider comparison

The table separates documented behavior from unknowns. "None" in the touch column means no dedicated pre-warm or extend API, not that a normal request cannot refresh an entry. Prices are per million tokens and were checked on 2026-12-05.

| Provider | Mechanism | Minimum prompt | Documented lifetime | Refresh on a hit | Dedicated warm or touch | Cache pricing | Usage fields | Fit for this feature |
|---|---|---|---:|---|---|---|---|---|
| **Anthropic** | Explicit prefix cache with up to 4 `cache_control` breakpoints, or one top-level automatic breakpoint | 512, 1,024, 2,048 or 4,096 depending on model | 5 minutes default, 1 hour optional | Yes, no write charge | Yes: `max_tokens: 0` pre-warm; a normal read also refreshes | 5m write 1.25x, 1h write 2x, read 0.05x or 0.1x | `cache_read_input_tokens`, `cache_creation_input_tokens`, 5m/1h split | **Primary target** |
| **OpenAI** | Implicit prefix cache; explicit breakpoints on GPT-5.6+ | 1,024 on GPT-5.6+, model-dependent earlier | 30 minutes or 12 hours on GPT-5.6+; 5-10 minutes or best-effort 24 hours earlier | 30m read refreshes to at least 30m; does not restart a 12h clock | `prompt_cache_options.prewarm` on GPT-5.6+ | 1.25x (30m) or 2.5x (12h) write; read 0.1x or 0.05x | `cached_tokens`, `cache_write_tokens`, TTL split | **Native 12h, no pings; Codex backend unverified** |
| **Google Gemini** | Implicit prefix matching; explicit `CachedContent` on Gemini 3 and 2.5 | 4,096 on Gemini 4/3, 2,048 on 2.5 | Implicit best effort up to 24h RAM and 12h SSD; explicit no maximum | Implicit not guaranteed; explicit TTL is absolute | Explicit `PATCH` on `ttl` or `expireTime`; implicit none | Implicit 95%/90% discount, no storage; explicit storage per token-hour | `cached_content_token_count`, `total_cached_tokens` | **Not routed by this plugin** |
| **DeepSeek** | Automatic disk prefix cache; prefix units | Not documented | "A few hours to a few days", best effort | Not documented | None | Cache hit about 2% to 3.3% of miss | `prompt_cache_hit_tokens`, `prompt_cache_miss_tokens` | **Measure; likely no need** |
| **xAI Grok** | Automatic per-server prefix cache | Not documented | Not documented; evictable at any time | Not documented | None; `prompt_cache_key` or `x-grok-conv-id` only routes | About 0.25x read | `cached_tokens` | **No** |
| **Groq** | Automatic prefix reuse in volatile memory | Not documented | 2 hours without use | Not documented | None | 50% discount | Not named on the page | **No** |
| **OpenRouter** | No own cache; provider sticky routing | Upstream | Sticky session 60 minutes of inactivity | Yes, resets the sticky timer | None | Pass-through | `cached_tokens`, `cache_write_tokens`, `cache_discount` | **No** |
| **Ollama Cloud** | None documented | n/a | n/a | n/a | None | n/a | No cached-token field | **No** |
| **Mistral** | Automatic prefix cache in 64-token blocks; `prompt_cache_key` | 64 tokens | Not documented | Not documented | None | 10% of input, model exceptions | `cached_tokens` | **No** |
| **AWS Bedrock** | Implicit caching and explicit `cachePoint` or `cache_control` | 512 to 4,096 by model | 5 minutes default, 1 hour option | Yes | No dedicated API; a hit refreshes | Three rates; write can exceed input | `cacheReadInputTokens`, `cacheWriteInputTokens` | **Pass-through only** |
| **Vertex AI** | Implicit and explicit `CachedContent` | 4,096, 6,144 or 2,048 by model | Implicit at most 24 hours; explicit no maximum | Explicit TTL is absolute; implicit not renewable | Explicit create and update-expiration | Implicit 95%/90%/75%; explicit 90%/75% plus storage | `cachedContentTokenCount` | **Not routed** |
| **Moonshot Kimi** | Implicit prefix cache | Block granularity, not stated | 5 minutes or 1 hour | Yes, free renewal | None | About 0.1x read; 1h write 2x | `cached_tokens`, `cache_write_tokens` | **Not routed** |
| **Z.ai GLM** | Implicit cache recognition | Not documented | "Reasonable time limits", no value | Not documented | None | About 0.18x to 0.19x read | `cached_tokens` | **Usage-only, no** |
| **GitHub Copilot** | Service-side Anthropic, Bedrock and Gemini caching | Upstream | Gemini durable cache up to 24 hours; Claude not documented | Not documented | None exposed | No cache rates published | Not exposed | **No client control** |
| **MiniMax** | Automatic prefix cache, system then tools then messages | Not documented | Not documented | Not documented | None | About 0.1x read | `cache_read_input_tokens`, `cached_tokens` | **No** |
| **NanoGPT** | Gateway pass-through; explicit Claude controls | Upstream | 5 minutes or 1 hour through the helper; affinity about 1 hour | Upstream | None; no force-write flag | Pass-through | `cache_read_input_tokens`, `cached_tokens` | **No** |
| **ClinePass** | Gateway pass-through | Upstream | Upstream | Upstream | None | Reference table lists cache read/write | Not documented | **No** |

Creation is automatic for the automatic prefix caches and explicit for Anthropic breakpoints, Bedrock checkpoints, Gemini explicit caches and Vertex explicit caches. Eviction is documented as best effort for DeepSeek, Gemini implicit, xAI and OpenAI machine routing; the other pages document only a TTL. "Not documented" in a cell is an absence in the pages retrieved, not an estimate.

### Anthropic

Anthropic is the only provider in this set with a documented, controllable, per-request pre-warm ([prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)). That is why it is the first target.

The cache is an explicit prefix cache. A request marks up to four blocks with `cache_control`, and the API writes one entry per mark. The cache key is a hash of `tools`, `system` and `messages` up to the marked block. The minimum is 512 tokens on the current flagship families (Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable and Mythos 5.x), 1,024 on Opus 4.8, Sonnet 5 and Sonnet 4.6, 2,048 on Opus 4.7, and 4,096 on Opus 4.6, Opus 4.5 and Haiku 4.5. Below the minimum, the request succeeds but is not cached, with no error.

The lifetime is 5 minutes by default or 1 hour with `{"ttl": "1h"}`. A read refreshes the entry for no additional write charge. The docs measure the lifetime from the start of the request, not the end of the response. There is no extend-without-a-request call and no manual clear. The maximum documented retention is 1 hour. Anything longer is undocumented.

Pre-warming is documented: set `max_tokens: 0`, keep the same `cache_control` breakpoints, and the API reads the prompt, writes the cache if needed, and returns an empty content array with a usage block. It is rejected with `stream: true`, extended thinking, structured outputs, or a forced `tool_choice`. The docs recommend a pre-warm every 5 minutes for the 5-minute TTL, or the 1-hour TTL for longer gaps.

Pricing on current models makes reads very cheap. Opus 5.5 is $4 input, $5 for a 5-minute write, $8 for a 1-hour write, $0.20 for a read, $20 output. Sonnet 5.5 is $2, $2.50, $4, $0.10, $10. Older Sonnet 4.6 and Opus 4.5 use the 0.1x read multiplier, so reads are 10% of input.

The 1-hour TTL is generally available on the Claude API; the current docs show no beta header in the examples. The Claude Code gateway path still describes an `extended-cache-ttl` value for a Claude apps gateway, which is why the plugin keeps sending the old dated beta on the OAuth route. That is a compatibility choice, not evidence that the direct API needs it.

The important caveat for this feature is account scope. Caches are isolated by organization, and on the Claude API also by workspace. A pool that switches accounts loses the entry. The plugin must warm and resume on the same account, or warm every account it might use.

### OpenAI

OpenAI is the provider where warming is least necessary, if the route supports the newer TTL controls ([prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)).

On GPT-5.6 and later, the Responses API accepts `prompt_cache_options.ttl` of `30m` (default) or `12h`. A 12-hour entry is written at 2.5x the input rate, read at 0.1x (or 0.05x on GPT-6.1/6.2 models), and does not need a ping for a 3 to 5 hour absence. A 30-minute read refreshes coverage to at least 30 minutes, but it does not restart a 12-hour clock. Pre-warm is available with `prompt_cache_options.prewarm: true`.

Earlier models use `prompt_cache_retention`. `in_memory` lasts about 5 to 10 minutes of inactivity, up to an hour. `24h` "typically keeps entries available for around 30 minutes and can retain them for up to 24 hours", which is best effort, not a guaranteed 24-hour TTL. Reads are 0.1x input on most models, and there is no write surcharge on those models, so a warm ping costs 10% of a cold turn's input. The break-even against a single cold turn is 10 pings. With a 5 to 10 minute TTL, a 3-hour window needs 18 to 36 pings, which is worse than the cold turn. Pinging is not the right tool for those models.

The Codex route in this plugin is not the public Responses API. It sends `store: false` and a `prompt_cache_key` equal to the session id, and the ChatGPT backend's TTL and support for `prompt_cache_options` are undocumented. Local session data in the old research note showed cache reads after 6 to 8 minute gaps, so the backend cache is longer than the public in-memory default, but not long enough to assume 12 hours. Measure before adding anything.

### Google Gemini

Gemini has two mechanisms, and the difference matters ([caching](https://aistudio.google.com/docs/caching)).

Implicit caching is on by default for Gemini 2.5 and newer. It matches a prefix above the model floor and bills cached tokens at a discount. Retention is best effort: up to 24 hours in RAM, plus up to 12 hours in encrypted SSD for Gemini 4. The docs explicitly say that priming or periodic keep-alive requests do not guarantee that a prefix stays cached. A 3 to 5 hour absence may hit, but it is not something a plugin can promise.

Explicit caching creates a `CachedContent` resource with its own TTL. The default is 1 hour, there is no documented maximum, and the TTL can be extended with a `PATCH` that changes only `expireTime` or `ttl`. That is the cleanest warming mechanism in the market: no inference, only storage billing. It is limited to Gemini 3 and 2.5, not Gemini 4, and this plugin removed its Gemini route in 0.7.0 because Google's terms prohibit third-party clients. Not a target for this plugin, but worth knowing if the routing policy changes.

### DeepSeek

DeepSeek enables disk context caching on every request ([KV cache](https://api-docs.deepseek.com/guides/kv_cache)). It is not a plain longest-prefix cache: a request hits only if it fully matches a stored prefix unit, and units are persisted at request boundaries and at fixed token intervals. Retention is best effort, "usually within a few hours to a few days". There is no touch API. The cache hit price is roughly 2% to 3.3% of the miss price, so a cache hit is already very cheap. A 3 to 5 hour pause may still hit. The right move is to measure the actual hit rate, not to build a timer.

### xAI, Groq, Mistral, Z.ai, MiniMax

These providers have automatic prefix caches with no documented touch API and mostly undocumented TTLs:

- xAI caches per server, exposes `prompt_cache_key` or `x-grok-conv-id` for routing, and says entries can be evicted at any time. There is no TTL value in the docs. Cached input is about 0.25x.
- Groq caches in volatile memory, expires after 2 hours without use, and gives a 50% discount. No warm API.
- Mistral uses 64-token blocks and a `prompt_cache_key`, bills cached input at 10% by default, and documents no TTL or refresh.
- Z.ai calls it "cache recognition", gives no TTL value, and prices cached input around 18% to 19% of input in its table.
- MiniMax matches system, tools, then messages, and prices cache reads at about 10%.

None of these gives a plugin a reliable lever. A normal request is the only possible touch, and the provider does not promise that a touch preserves the entry. Measure first.

### Gateways and subscription surfaces

OpenRouter adds no cache of its own. It remembers the provider that served a cached request and routes the next one there, with sticky sessions that expire after 60 minutes of inactivity. It passes through `cache_control`, translates some forms, reports `cached_tokens` and `cache_write_tokens`, and exposes `cache_discount`. It cannot make a provider keep an entry longer.

Ollama Cloud documents no prompt cache. Local Ollama has a conversation KV cache and `keep_alive`, which is a different mechanism and not a billed cloud prompt cache. Do not confuse them.

Copilot uses Anthropic, Bedrock and Gemini caching internally. Gemini models use Google Durable Caching for up to 24 hours. Claude's TTL is not documented by GitHub, and no client API or header lets a plugin influence it.

NanoGPT and ClinePass are gateways. They pass through upstream caching, with optional Claude `cache_control` helpers and affinity routing. They do not add a cache that a timer in this plugin can preserve.

### What the table means

Only Anthropic has all four pieces this feature needs: a documented TTL, a documented refresh on read, a documented pre-warm that produces no output, and a usage field that proves whether a ping hit. OpenAI has a better native answer for 3 to 5 hours (12-hour TTL) but only on newer models and possibly not on the Codex subscription backend. Gemini has the best lease-renewal mechanism but is not routed here. Every other provider is either already long-lived, undocumented, or uninfluenceable.

## 4. How existing tools do it

Two open-source implementations already ship this feature. Their choices are the best available evidence for what works, and their gaps are the best evidence for what to change.

### OpenCode

OpenCode has a first-class "session warming" plugin, `opencode.warming`, in `packages/core/src/plugin/warming.ts` (commit `5b2875ca`, [docs](https://opencode.ai/docs/warming)). It is off by default. The configuration is a boolean or an object with `prompt`, `interval` and `duration` in any OpenCode config file. The defaults are a 30-minute window and `interval: "auto"`. The keep-alive prompt is "This is a keep-alive request. Do not perform any work or use tools. Reply with exactly: OK".

The scheduling model is hook-driven, not a daemon. One Effect fiber per session lives in a `FiberMap`. Every real request on the `context`, `compaction` or `generate` hook replaces the fiber, which restarts the window from the time the request was sent. The loop sleeps until `min(sent + interval, sent + duration)`. With `auto`, the interval is 90% of the model's `cache.ttl`, or 4 minutes when the model has none. A cache that outlives the window, such as 1 hour with the 30-minute default, is not warmed at all; it logs once and stops.

Each ping calls `ctx.session.generate({sessionID, prompt})`. That path appends the prompt as a transient user message to the current session context, makes one model call, and discards the response without mutating durable history. It does not use `max_tokens: 0` and does not abort early. The request uses the session's current model, agent, instructions, tools and conversation. Subagent sessions are skipped via `session.parentID`. Pings wait for a running request, and a request that outlasts the cache ends the loop rather than writing a new entry.

The cache-miss check is one line: if `result.tokens.cache.read < result.tokens.cache.write`, stop warming that session until the next real request. A provider that reports no cache usage never counts as a miss because `0 < 0` is false. Ping failures are logged and swallowed; the model retry layer handles retries. There is no persistence across restarts, no global concurrency cap, and no fairness between sessions.

The tests are worth reading. `packages/core/test/plugin/warming.test.ts` has 314 lines and a fake clock. It covers the 90% interval, the cache-outlives-window skip, an explicit interval, hit and miss stop, resume after a real request, send-time counting, waiting for a running request, on/off flapping, no ping during compaction, session deletion, and plugin shutdown.

The important lesson is that a transient user message is enough. OpenCode does not replay the exact request bytes, does not use pre-warming, and still refreshes the cache. The second lesson is that a cache-miss check is cheap and prevents a loop that keeps rebuilding a cache it cannot keep.

### OpenChamber

OpenChamber is a web and desktop UI for OpenCode. It ships "Keep warm" as a per-session feature plus a global mode (commit `6689c03`, v2.9.0, [source](https://github.com/openchamber/openchamber/tree/main/packages/web/server/lib/session-warming)). The server module is `packages/web/server/lib/session-warming/`.

There are three modes: `off`, `all` (writes OpenCode's global `warming` config and disables the local runtime), and `session` (removes the global key and enables per-session warming). The duration steps are 30, 60, 120 and 180 minutes, default 60. The UI is a sidebar menu item and a fire icon on the work-status Context row, with a live countdown tooltip in four states: off, waiting for the turn to end, remaining `m:ss`, and expired.

The server keeps a `session-warming.json` file in its data directory with `enabled`, `minutes`, and per-session `{ directory, warmUntil }`. It writes atomically through a temporary file and rename, reads synchronously at startup, and renames a corrupt file to `.corrupt-<time>` instead of overwriting it. Every change increments a revision and broadcasts the full snapshot over SSE. The client ignores out-of-order revisions and resets on a runtime switch.

The scheduler is one `setTimeout` chain per session. The interval is 90% of the cache lifetime, or 4 minutes. The window starts at the end of the last turn, not at the start of the request. A ping is skipped if the next one would land at or after `warmUntil`, so a 1-hour cache with a 30-minute window sends no pings. A session that is running is not pinged; the runtime asks `/api/session/active` after a restart or a reconnect because it may have missed the event. A failed status read is retried after 30 seconds and is never treated as idle. A ping that returns 404 forgets the session. Any other ping failure logs and keeps the beat.

The request is `POST /api/session/:id/generate?directory=...` with `{prompt: WARMING_PROMPT}`. The body is cancelled immediately, so the response is not read. The prompt is deliberately OpenCode's own string, so if OpenCode's global warming is also on, OpenCode treats the ping as a keep-alive and does not restart its own window.

Provider handling is where OpenChamber has the most to teach. It reads the session's model from `/api/session/:id` and `/api/model`. A model's configured `settings.cache.ttl` wins. If the model is `claude-agent` on a subscription, and no user-configured price marks it as key-billed, it assumes the 1-hour Claude Code TTL. A configured price is ignored for this check, because a subscriber may set a price just to see spending. A key-billed `claude-agent` stays at 4 minutes. If the TTL is unreadable, it falls back to 4 minutes, which suits every cache.

The known limitation in its own documentation is exactly the one this research is about: a Claude subscriber who goes over the plan limit drops to the 5-minute TTL, and the warmer "loses the warming between pings". The same happens behind a custom gateway base URL that lists no price. There is no cache-miss detection; the response body is discarded, so the runtime cannot tell a hit from a rewrite. There is no output cap. Subagents are excluded in the UI but the server route does not reject a child session. Sessions in an isolated space are refused because they run on a different OpenCode instance.

The tests are `runtime.test.js` (429 lines, 20 tests, fake timers and a fake OpenCode) and `routes.test.js`. They cover cadence, the 7-pings-per-hour case, busy pause and restart, first-ping timing, the active-session fallback, reconnect, failed ping, 404 and delete, disabled refusal, duration shift and restart, revisions, `isSessionWarm`, corrupt state, and the cache-lifetime matrix.

### Claude Code

Claude Code is the reference for the policy, not for a warming loop. On a Claude subscription within the plan's included usage, it requests the 1-hour TTL for the main conversation and 5 minutes for subagents, workflows, forks, compaction and titles. When it draws on usage credits, the main conversation drops to 5 minutes. The controls are `FORCE_PROMPT_CACHING_5M`, `CLAUDE_CODE_PROMPT_CACHE_TTL`, `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL`, the `promptCacheTtl` setting, subagent frontmatter, and `ENABLE_PROMPT_CACHING_1H`. Claude Code does not run a keep-alive loop; it relies on the 1-hour TTL and on the user continuing to work. It reports one-hour writes as `ephemeral_1h_input_tokens` and provides a `/usage` cache line and OpenTelemetry metrics.

This plugin already follows that policy: `auto` gives a main session 1 hour and a subagent 5 minutes, and it sends the extended beta on the OAuth path. The missing piece is what happens when the user is away for more than an hour. Claude Code has the same gap; its answer is "the cache expires".

### What to copy and what to change

| Decision | OpenCode | OpenChamber | Recommendation for this plugin |
|---|---|---|---|
| Scope | Every top-level session that requests | Chosen sessions or global | Chosen sessions, top-level only, opt-in |
| Configuration | Config file only | Settings UI, per-session toggle, duration steps | Settings default plus a per-session command and chip |
| Default | Off, 30 minutes | Off, 60 minutes | Off, 2 hours, 1-hour TTL |
| Timer | Fiber per session | `setTimeout` per session | One timer wheel with a global concurrency cap |
| Interval | 90% of TTL or 4 minutes | 90% of TTL or 4 minutes | 90% of TTL, 54 minutes for 1 hour |
| Request | Transient user prompt, full context | Same, through OpenCode's generate route | Exact body plus `max_tokens: 0` where allowed; transient prompt as fallback |
| Output cap | None | None | None with `max_tokens: 0`; 16 tokens otherwise |
| Cache-miss stop | Yes, `read < write` | No | Yes, stop on `read == 0 && write > 0` |
| Persistence | None | JSON state file, restart-aware | JSON state file, restart-aware |
| Account handling | Not applicable | Model route, Claude subscription heuristic | Capture the serving account and warm that account |
| Error handling | Log and wait; model retry | Log and wait; 404 deletes | Log and back off; 401 refresh once; 429 stop for the window; 400 disable |
| Cost visibility | Usage charged to session | None | Warm tokens and estimated avoided rewrite |

The biggest gap in both projects is account awareness. Neither has to deal with a pool of two accounts for one provider. This plugin does, so the design has to add it.

## 5. Feasibility assessment

"Reliable" in this report means three things: the provider documents the lifetime, the provider documents that a read refreshes it, and the response tells us whether the read hit. A warmer that lacks any one of those is a guess.

| Provider | Can a plugin keep a session warm? | Method | Confidence | Blockers |
|---|---|---|---|---|
| **Anthropic Claude** | Yes, up to the 1-hour TTL, then by repeated reads | `max_tokens: 0` pre-warm, or a transient user message, every 90% of the TTL | High for the mechanism; medium for the OAuth pre-warm path | Pre-warm rejects thinking and streaming; early eviction is not guaranteed; account must match |
| **OpenAI GPT-5.6+** | Not needed for 3-5 hours | `prompt_cache_options.ttl: "12h"` | High on the public Responses API; unknown on the Codex backend | Codex subscription is not the public API; parameter support unverified |
| **OpenAI earlier models** | Not reliably | `prompt_cache_retention: "24h"` is best effort; pings every 5-10 minutes | Low | TTL is not guaranteed; pings cost more than a cold turn over 3 hours |
| **Gemini 4** | No | Implicit caching only; docs say keep-alive does not guarantee retention | Low | No explicit cache on Gemini 4; best-effort 24h |
| **Gemini 3 / 2.5** | Yes, by lease renewal | Create an explicit `CachedContent` and `PATCH` its TTL | High | Not routed by this plugin; storage cost; 4,096/2,048-token minimum |
| **DeepSeek** | Probably unnecessary | Automatic cache with best-effort multi-hour retention | Low | No TTL value, no touch API |
| **xAI Grok** | No | Automatic per-server cache; eviction at any time | Low | No TTL, no touch API |
| **Groq** | No | Automatic 2-hour volatile cache | Low | No touch API |
| **OpenRouter** | No | Sticky routing only | Low | No own cache |
| **Ollama Cloud** | No | None documented | Low | No cache to preserve |
| **Mistral** | No | Automatic 64-token block cache | Low | No TTL, no touch API |
| **Bedrock** | Yes, where the model supports it | `cachePoint` / `cache_control` write plus a hit refresh | Medium | Not a plugin route; 5m/1h only |
| **Vertex AI** | Yes, explicit caches | Create and update expiration | High | Not a plugin route |
| **Kimi** | Yes, where routed | 5m/1h TTL, hit refresh | Medium | Not a plugin route |
| **Z.ai / MiniMax** | No | Automatic cache, undocumented TTL | Low | No touch API |
| **Copilot** | No client control | Service-side caching | Low | No API or header |
| **NanoGPT / ClinePass** | No | Gateway pass-through | Low | No own cache |

### Claude is the only viable first target

Anthropic has all three properties. The 1-hour TTL is documented. A read refreshes it for no write charge. The response reports `cache_read_input_tokens` and `cache_creation_input_tokens`, so the warmer can tell a hit from a rewrite. The pre-warm form is documented and produces no output.

There are three request shapes, and they are not equally good:

**1. `max_tokens: 0` pre-warm (best when it applies).** The request is the same prompt with the same cache breakpoints, `stream: false` and `max_tokens: 0`. It reads the prompt, writes the cache if needed, returns an empty content array and a usage block, and bills zero output tokens. It is the cleanest possible ping. The restrictions are the problem: it is rejected with `stream: true`, extended thinking, structured outputs, or a forced `tool_choice`. The plugin's adapter always streams, so it needs a separate non-streaming path. It also needs the same thinking and effort configuration as the real request, because those values are rendered into the prompt. A pre-warm with different thinking can write an entry the real request never hits.

**2. A transient user message (best fallback).** Append a user message such as "This is a keep-alive request. Do not perform any work. Reply with exactly: OK" after the last message, send a normal streaming request, and discard the response. The old prefix is unchanged, so the old entry is read. This works with thinking and streaming and is what OpenCode and OpenChamber do. It costs a few output tokens and a few uncached input tokens. It can emit a tool-call block if the model ignores the instruction, though the tool schemas are still in the request and nothing executes the block. It also moves the last cache breakpoint to the new message, which writes a tiny new entry; that is harmless.

**3. Replay the exact request and abort (only for thinking sessions).** Send the exact body, keep thinking and effort, and abort after `message_start`. `message_start` carries the usage block, including the cache read. This avoids adding a message and avoids output if the abort lands before generation. It is the only shape that can warm a session with extended thinking enabled. Whether an aborted request still refreshes the TTL is not documented. It must be tested before it is shipped.

A reasonable first release is: pre-warm for sessions without thinking, transient prompt for sessions with adaptive thinking, and no warming for sessions with `thinking.type: "enabled"` until the abort path is proven. That covers most coding sessions and avoids the riskiest code path.

### The account problem is bigger than the TTL problem

An Anthropic cache is scoped to an organization and, on the Claude API, a workspace. The plugin supports multiple accounts per provider and a quota-aware pool. The pool is sticky per session, but it can switch when the sticky account is exhausted or when a challenger's urgency beats it by the switch margin. After a 3 to 5 hour pause, quota windows may have reset and the pool may choose a different account. If it does, the warmed cache on the old account is irrelevant and the new request reports 0%.

This is a likely contributor to the reported behavior for a user with two Claude accounts. It is also a design constraint: the feature is not "keep session 123 warm". It is "keep the tuple of session, account, model and prefix warm". The warmer must capture the serving account, warm that account, and either pin the next real request to it or warn that a switch will discard the cache. Warming all accounts is possible but doubles the cost and the request count.

The pool currently stores a sticky member per session. A phase-2 change could expose "prefer this member while warm" to the pool, with a fallback when the member is unhealthy. That is a product decision, not a cache detail: pinning can spend a nearly exhausted account while a healthier one is available.

### The prefix problem

The warmer must reproduce the exact prefix. The provider's cache key includes tools, system and messages up to the breakpoint. The plugin's adapter already orders tools and system deterministically, and the DSH agent loop assembles the messages. The risk is not the ordering; it is the content:

- The system prompt can contain the working directory, platform, shell, date, git status, or a tool inventory. A restart or a directory change can alter it.
- The tool set can change when a tool is added, removed, or deferred.
- A compaction replaces the messages and invalidates the old prefix.
- An image added or removed anywhere invalidates the message cache.
- A model switch or an effort change invalidates the request.
- The plugin's Claude identity block and the CLI version can change after an update.

A warm loop that uses the session's current derived messages will reproduce the current prefix, not necessarily the prefix that was cached. If the prefix changed, the first ping is a miss and writes a new entry. The miss detector stops the loop, which is correct, but the user still pays one rewrite. The alternative is to capture the exact request body at the adapter and replay those bytes. That guarantees the old prefix, but it also means the cache is kept for a conversation state that may no longer be current. If the user resumes and the current state has changed, the old cache is useless anyway. The better rule is: warm only while the session is idle and the prefix has not changed, and stop on any new request.

### What "reliably" can and cannot mean

A 1-hour TTL with a 54-minute ping is the best available design, but it is not a guarantee. The provider can evict earlier; the docs only promise a minimum lifetime. A ping can be routed to a different machine; Anthropic does not document machine routing, OpenAI does. A network failure can skip a ping. A token refresh can fail. A pool can switch accounts.

The honest product claim is: "This keeps the cache warm in the normal case and stops when it detects a miss. It does not guarantee a hit." The cost model should assume a small miss rate, and the UI should show the actual hit and miss counts rather than a green "warm" badge that implies certainty.

## 6. Cost-benefit analysis

### The formula

Let `P` be the number of cacheable prefix tokens, `w` the cache-write price per token, `r` the cache-read price per token, `N` the number of warm pings, and `c` the small uncached input and output cost of one ping. The comparison is:

- Cold resume after the TTL: `P * w`
- Warm window: `N * (P * r + c)`
- Break-even ping count: `w / r`

The break-even count does not depend on the prefix size. It depends only on the ratio of the write price to the read price. That is why the 1-hour TTL changes the decision so sharply: a 1-hour write is 2x input and a current Claude read is 0.05x input, so the break-even is 40 pings, or about 36 hours at a 54-minute interval. A 5-minute write is 1.25x and the read is still 0.05x, so the break-even is 25 pings, or about 1.7 hours at a 4-minute interval. The 5-minute TTL is not viable for a multi-hour pause.

| Model | 5m write | 1h write | Read | Break-even, 5m | Break-even, 1h |
|---|---:|---:|---:|---:|---:|
| Opus 5.5 | 1.25x | 2x | 0.05x | 25 pings | 40 pings |
| Sonnet 5.5 | 1.25x | 2x | 0.05x | 25 pings | 40 pings |
| Sonnet 4.6 | 1.25x | 2x | 0.1x | 12.5 pings | 20 pings |
| Opus 4.5 | 1.25x | 2x | 0.1x | 12.5 pings | 20 pings |

### Scenario table

Assumptions: a 200k-token prefix, every ping hits, the warm request adds only a few uncached and output tokens, and the alternative is one cold resume. Prices are the 2026-12-05 Anthropic table. The 3-hour and 5-hour windows use a 54-minute interval for 1-hour TTL and a 4-minute interval for 5-minute TTL. The cold column is the cache-write cost of reprocessing the prefix, not the full request cost.

| Model | Cold resume, 1h | Warm 3h, 1h TTL | Warm 5h, 1h TTL | Warm 3h, 5m TTL | Warm 5h, 5m TTL | 5h saving with 1h TTL |
|---|---:|---:|---:|---:|---:|---:|
| Opus 5.5 | $1.60 | $0.12 (3 pings) | $0.20 (5 pings) | $1.76 (44 pings) | $2.96 (74 pings) | 87.5% |
| Sonnet 5.5 | $0.80 | $0.06 (3) | $0.10 (5) | $0.88 (44) | $1.48 (74) | 87.5% |
| Sonnet 4.6 | $1.20 | $0.18 (3) | $0.30 (5) | $2.64 (44) | $4.44 (74) | 75.0% |
| Opus 4.5 | $2.00 | $0.30 (3) | $0.50 (5) | $4.40 (44) | $7.40 (74) | 75.0% |

### Interval comparison

The user's proposed intervals are 5, 15 and 30 minutes. On a 200k Opus 5.5 prefix with a 1-hour TTL, the read cost is $0.04 per ping. The cold 1-hour write is $1.60.

| Interval | Pings in 3h | Cost in 3h | Pings in 5h | Cost in 5h | Note |
|---:|---:|---:|---:|---:|---|
| 5 minutes | 35 | $1.40 | 59 | $2.36 | Safe under a 1h TTL, but more expensive than the cold rewrite at 5h |
| 15 minutes | 11 | $0.44 | 19 | $0.76 | Safe, cheaper than cold, but 3.8x the reads of the 54-minute plan |
| 30 minutes | 5 | $0.20 | 9 | $0.36 | Safe, close to optimal |
| 54 minutes (90% of 1h) | 3 | $0.12 | 5 | $0.20 | Optimal for the documented 1h TTL |

A 5-minute interval only makes sense if the TTL is 5 minutes, and then the cost is the 74-ping row in the scenario table. For a 1-hour TTL, 15 or 30 minutes is a safety margin against early eviction; 54 minutes is the cheapest schedule that still reads before the documented expiry. The product can offer 30 minutes as the "safe" choice and 54 minutes as the "efficient" choice, or derive the interval from the TTL and let the user pick a multiplier.

The 5-minute rows are the warning. At a 4-minute interval, a 5-hour window costs more than the cold resume on every model, and it sends 74 requests. The 1-hour rows cost 12.5% to 25% of the cold resume and send 5 requests. There is no version of this feature that is both cheap and built on the 5-minute TTL.

For a 100k prefix the dollar values halve and the percentages are identical. For a 50k prefix the values quarter. Below the model's minimum cacheable length the cache never forms, so the saving is zero.

### What the table leaves out

**The 1-hour write is not free.** If a session already uses the plugin's `auto` policy, its main turns are already writing at the 2x rate, so the warm feature adds only reads. If a user forces `5m` and then enables warming, the next real turn pays 2x instead of 1.25x. On a 200k Opus 5.5 prefix that is an extra $0.60, against $1.40 saved by avoiding a cold 1-hour write. The net is still positive for a pause, but it is a loss if the user never pauses. The feature should either require the 1-hour TTL before it can be enabled or state the tradeoff.

**A missed ping is a cold write.** If a ping misses, it writes the whole prefix at the 1-hour rate. That is the same $1.60 as the cold resume the feature was trying to avoid. The stop detector prevents a second miss, but the first one can happen. The expected cost is therefore `N * read + p_miss * write`, not just the reads. At a 5% miss probability and five pings, the expected cost on Opus 5.5 is $0.20 + 0.05 * $1.60 = $0.28, still 17.5% of the cold resume. At a 30% miss probability it is $0.68, still less than half. The economics survive a meaningful miss rate, but the product should not claim a guaranteed saving.

**Output tokens are small but not zero.** A transient prompt can produce a short reply. The default prompt asks for "OK", which is usually one or two tokens. A model that ignores the instruction could produce more. A hard `max_tokens` cap, or `max_tokens: 0`, prevents that. This is why the pre-warm path is preferred: it removes the output cost and the tool-call risk.

**Cache reads and rate limits.** Anthropic's 1-hour cache section says one benefit is improved rate-limit utilization "because cache hits are not deducted against your rate limit". If that applies to the subscription path, warm reads may cost little or no quota, which makes the feature more attractive. The docs do not state how a Claude subscription weighs cache reads. The dollar model above is the conservative upper bound; the quota model may be better or worse. Measure before promising savings in the UI.

**Latency is not priced.** A cold 200k prefill adds seconds before the first token. A warm read is much faster. For an interactive coding session, that latency is often worth more than the token saving. The feature can be justified on responsiveness alone, but the cost model should not pretend the only benefit is dollars.

**Multiple sessions multiply the reads.** Five warm sessions with 200k prefixes and five pings each cost 25 reads, or $1.00 on Opus 5.5. That is still less than five cold writes ($8.00), but the aggregate is visible. A global cap of three concurrent warm requests and a per-user budget for warm tokens is prudent.

### OpenAI's native alternative

On GPT-5.6 and later, a 12-hour TTL changes the comparison. A 200k prefix at GPT-5.6's $5 input price costs $1.25 for a 30-minute write and $2.50 for a 12-hour write. If the session pauses once for 3 to 5 hours, the 12-hour write costs the same as two 30-minute writes and avoids the second one, so it is break-even before latency. If the session pauses repeatedly, it wins. If it never pauses, it costs an extra $1.25. There is no ping loop and no output cost. The correct design on that route is a TTL choice, not a warmer.

For earlier OpenAI models, the 24-hour retention is best effort and the read is 0.1x input with no write surcharge. A cold turn costs 1x input, a warm read costs 0.1x, so the break-even is 10 pings. A 3-hour window at a 5-minute interval is 36 pings, which is worse. At a 10-minute interval it is 18 pings, still worse. The in-memory TTL is 5 to 10 minutes, so a longer interval would miss. Pinging is not the right tool.

### When not to warm

Do not enable warming when:

- The context is below the model's minimum cacheable length. Nothing is cached, so there is nothing to keep.
- The user is away for less than the TTL. The 1-hour entry already covers a 30-minute break; no ping is needed.
- The session is a subagent. It uses the 5-minute bucket and finishes quickly.
- The provider has a documented longer native TTL that the route supports. Use the TTL instead.
- The session is likely to be abandoned. Every ping is a read the user pays for with no return.
- The account is about to be exhausted or the pool is likely to switch. Warm the pinned account or do not warm.
- The session uses extended thinking and the abort path has not been validated. Do not risk a rewrite on an unproven shape.

The feature should default to off and make the tradeoff explicit. A user who pauses for 10 minutes does not need it. A user who pauses for 3 hours and returns does.

## 7. Architecture for this plugin

The design has to answer four questions in order: what exactly is warmed, how the plugin gets the bytes, when the timer runs, and what stops it. The rest is plumbing.

### 7.1 What is warmed

The unit is not a session. It is a tuple:

`(provider, account, model, request body, cache breakpoint, TTL)`

A cache entry belongs to one account and one model. A body that differs by one byte is a different entry. A session that switches accounts, models, tools or system prompt is a different cache. The state should store the tuple, and the UI should show the account and model that are being kept warm.

For Claude, the body is the exact JSON the adapter sent, including `tools`, `system`, `messages`, `thinking`, `output_config` and `cache_control`. The cache breakpoints are inside that body. Reconstructing the body from the session is possible, but the adapter already built it, and the adapter is the only place that has resolved images, replay state and the final tool list. Capture it there.

### 7.2 Components

```text
+-------------------+       +----------------------+       +-------------------+
| DSH agent loop    | ----> | ClaudeAdapter        | ----> | Anthropic API     |
| (one turn)        |       | request()            |       | (real request)    |
+-------------------+       +----------+-----------+       +-------------------+
                                       |
                                       | onRequestBody(body, account, ttl)
                                       v
                            +----------------------+
                            | WarmStore            |
                            | LRU, one per session |
                            | no prompts on disk   |
                            +----------+-----------+
                                       |
                                       | enable(sessionId, duration)
                                       v
                            +----------------------+
                            | WarmScheduler        |
                            | timer wheel, caps    |
                            +----------+-----------+
                                       |
                                       | prewarm(body, account)
                                       v
                            +----------------------+
                            | ClaudeWarmer         |
                            | max_tokens: 0        |
                            | or transient prompt  |
                            +----------+-----------+
                                       |
                                       | usage
                                       v
                            +----------------------+
                            | WarmState            |
                            | JSON, metrics, UI    |
                            +----------------------+
```

**ClaudeAdapter** is the only component that sees the final request. It gets one new optional callback, `onRequestBody`, called after the body is serialized and before the fetch. It also already has `onResponse`, which is called with the resolved account and session id. Those two callbacks are enough to capture the tuple without touching the agent loop, the session log, or the pool.

**WarmStore** holds the last body per session in memory. It is bounded by count and bytes. It never writes prompts to disk. It is cleared when the session is disposed, when the account changes, or when the model changes. It also holds the enabled flag, duration, `warmUntil` and counters that are safe to persist.

**WarmScheduler** owns the timers. It is a single `setTimeout` chain to the next due session, not one interval per session. It enforces a global concurrency limit (three requests), a minimum spacing between requests (for example one per 10 seconds), jitter, and a per-session maximum. It cancels a warm request when a real request starts for the same session or when the user disables the feature.

**ClaudeWarmer** performs one warm request. It has two shapes:

- `max_tokens: 0` with `stream: false`, the exact body, and the same 1-hour cache marks. This is the default when the body has no extended thinking.
- A transient user message appended to the body, sent as a normal stream, with a small `max_tokens` cap and the response discarded. This is the fallback when `max_tokens: 0` is rejected or when the model uses adaptive thinking.

A third shape, replay and abort after `message_start`, is reserved for extended-thinking sessions and is not part of the first release.

**WarmState** is the durable part: `session-warming.json` under `dshHomePath('plugins', 'subscriptions')`, mode 0600, atomic write through a temporary file and rename. It stores `{ version, defaultDuration, sessions }` and, per session, `{ provider, model, account, enabledAt, warmUntil, intervalMs, ttlMs, lastRequestAt, lastPingAt, pingCount, readTokens, writeTokens, misses, state }`. It stores no prompt, no token, and no API key.

**WarmRpc** exposes status, enable, disable and duration to the client. It follows the existing auth RPC pattern in `src/auth/rpc.ts` and the client store pattern in `src/client/store.ts`.

### 7.3 Data flow

```mermaid
sequenceDiagram
    participant U as User
    participant A as Agent loop
    participant D as ClaudeAdapter
    participant S as WarmStore
    participant T as WarmScheduler
    participant W as ClaudeWarmer
    participant API as Anthropic API

    U->>A: sends a turn
    A->>D: GenerateOptions
    D->>D: build body with cache_control
    D->>S: onRequestBody(session, body, account, ttl)
    D->>API: POST real request
    API-->>D: stream, usage
    D-->>A: chunks
    A-->>U: response
    Note over T: if warming is enabled, schedule at 90% of TTL
    T->>W: due
    W->>API: POST prewarm body
    API-->>W: usage {cache_read, cache_creation}
    W->>S: record hit or miss
    alt hit
        S->>T: reschedule while before warmUntil
    else miss
        S->>T: stop this session
    end
```

The real request and the warm request never share a connection or an agent turn. The warm request is a direct POST from the plugin, not `ctx.llm.stream`. That is deliberate:

- It does not enter the session log. DSH's session-log extension attaches pending events when a request carries a `sessionId`; the warm request carries none.
- It does not enter DSH's token meter, which measures committed assistant messages. The provider still bills it, so the warmer records the usage itself.
- It cannot execute tools. There is no agent loop to run a tool-call block.
- It cannot change conversation history. The body is a string that is serialized and discarded.
- It can use the exact account token and the exact body without the pool re-routing it.

The tradeoff is that the warmer owns the HTTP details. It must reuse the adapter's header builder, token refresh, proxy and error mapping so the warm request is not a second, divergent client. Factor those into small helpers in `src/providers/claude.ts` rather than copying them.

### 7.4 Capture

Add one optional callback to `ClaudeAdapterOptions`:

```ts
interface CapturedClaudeRequest {
  sessionId: string
  account: string
  model: string
  ttl?: PromptCacheTtl
  body: string
  at: number
}

onRequestBody?: (request: CapturedClaudeRequest) => void
```

Call it in `request()` after `JSON.stringify(body)`. Pass the resolved account key into `request()` from `streamCore`, which already resolves the served account for `onResponse`. Skip the callback when:

- `options.purpose !== undefined` (compaction, titles, auxiliary requests),
- `options.sessionId === undefined`,
- the session is a subagent (check `ctx.agents.get(sessionId)?.session.header` with the existing `isClaudeSubagentSession`),
- the body contains an image block,
- the body is larger than a configured cap (for example 4 MB),
- the model's thinking type is `enabled` and the pre-warm path is not proven (optional; the store can still capture for the fallback).

The callback should copy the body string and the account key, not the `GenerateOptions` object. The body is immutable after serialization. The account key is a stable identifier, not a token.

A bounded LRU keeps the last body for, say, six top-level sessions or 24 MB, whichever comes first. Six is enough for a user who alternates between a few sessions. If the session is not in the LRU when the user enables warming, the UI says "send one message, then keep warm" and the next request arms it. That is better than persisting prompts to disk or reconstructing a body that may not match.

An alternative capture point is the public `llm/stream` waterfall. It is documented, it carries the full `GenerateOptions`, and it works for any provider. It is also the wrong point for this feature: it fires before the adapter resolves the account and before it resolves replay state, so the bytes it sees are not necessarily the bytes that are sent. Use it for measurement, not for warming.

### 7.5 Scheduling

The interval is 90% of the documented TTL. For Claude that is 54 minutes for the 1-hour TTL and 4.5 minutes for the 5-minute TTL. Because the feature requires the 1-hour TTL, the practical interval is 54 minutes. A 3-hour window sends pings at 54, 108 and 162 minutes. A 5-hour window sends pings at 54, 108, 162, 216 and 270 minutes. The last ping is 30 minutes before the window ends, so the cache is still fresh if the user returns at the boundary.

The first ping is scheduled from the start of the last real request, not the end of its response. That matches Anthropic's documented clock. If a response takes 4 minutes, the first ping is at 50 minutes after the response, not 54. The scheduler should store `lastRequestAt` at send time, not at completion.

Do not ping while a real request is in flight. The capture callback fires at send time; the scheduler should mark the session busy and cancel any pending warm request. When the response finishes, the next real request will reset the window anyway. If a warm request is already in flight when a real request starts, abort it. The provider may still process part of it, but the user's request takes priority.

Do not ping after `warmUntil`. If the timer fires late because the process was suspended, check the wall clock before sending. If `now - lastPingAt > ttlMs`, the cache has almost certainly expired; sending would be a cold write with no user waiting. Mark the session expired and stop. This is the laptop-sleep case.

Use jitter of plus or minus 5% to avoid a thundering herd when several sessions are enabled. Use a global cap of three in-flight warm requests and a minimum spacing of 10 seconds. Use a per-session cap of `floor((duration - 1) / interval)` pings.

### 7.6 The warm request

For a non-thinking model, the body is the captured JSON with:

- `stream: false`,
- `max_tokens: 0`,
- the same `cache_control` marks,
- the same `thinking` absence and `output_config.effort`,
- the same `tools` and `system`.

The response is a JSON object, not an SSE stream. Read `usage.cache_read_input_tokens` and `usage.cache_creation_input_tokens`. If read is greater than zero, it was a hit; if read is zero and write is greater than zero, it was a miss; if both are zero, the prompt was below the minimum or the cache was not attempted. The `ephemeral_1h_input_tokens` field confirms the 1-hour write.

If the API returns 400 for `max_tokens: 0` because of thinking, structured outputs or a forced tool choice, fall back to the transient prompt. If it returns 400 for the beta or the TTL, share the adapter's `oneHourRejected` flag and stop warming until the next process.

For a thinking model, the transient prompt is:

```json
{ "role": "user", "content": "This is a keep-alive request. Do not perform any work or use tools. Reply with exactly: OK" }
```

Append it after the last message, keep `stream: true`, keep the model's thinking configuration, and cap `max_tokens` at the smallest value the thinking configuration allows. Read the usage chunk at the end; if read is zero and write is greater than zero, stop. The response is discarded. The appended message is transient; it is never written to the session.

Do not append the transient message to the captured body and then persist it. Keep it in memory for the request only.

### 7.7 Account handling

The account is captured from `onResponse` for the last successful real request. The warm request uses that account's token, even if the pool's current preference is different. This is the only way the warm cache is useful.

On the next real request, the pool may choose another account. The feature has three options:

1. **Warn and accept.** The UI shows "warming account A; a switch to B will discard the cache". The user can disable warming or pin the session.
2. **Soft pin.** Tell the pool to prefer the warmed member for this session while it is warm and healthy. If the member is exhausted or cooling down, fall back and mark the warm state lost.
3. **Warm every member.** Send a ping to each account in the pool. This doubles the reads and the request count but guarantees that whichever account serves has a warm cache. It is only reasonable for two accounts and short windows.

Start with option 1. Option 2 is the right long-term behavior for a user with two accounts. Option 3 is a fallback for users who cannot pin.

The state file stores the account key, not the token. The token manager resolves it at ping time. If the account was removed, the ping fails with an auth error and the session is disabled. If the token refresh fails permanently, the same.

### 7.8 Persistence and restart

The durable state is intent, not bytes. On startup:

1. Read `session-warming.json`. If it is corrupt, rename it to `.corrupt-<time>` and start empty.
2. For each session with `warmUntil > now`, mark it `dormant`. No body is in memory, so no ping can be sent.
3. When the user opens the session and sends a real request, the adapter captures a body. If the session is still marked enabled and its window has not expired, arm the timer from that request.
4. If the user never returns, no ping is sent. The cache expires, which is the correct outcome: no one is waiting, and a ping would spend quota for nothing.

This is deliberately less aggressive than OpenChamber, which resumes pinging after a restart. Resuming requires reconstructing the body from the session log, which is possible but adds a class of bugs around compaction and tool state. The product can say "warming resumes on the next message after a restart". A user who restarts and walks away does not get a warm cache, but a user who restarts and continues working does.

If the team wants restart-safe warming, the reconstruction path is available: `session.requestHeader()`, `session.deriveMessages()`, `session.toolHistory()` and the header's tools. The compaction summarizer already replays that envelope. It is a phase-3 enhancement, not a first-release requirement.

### 7.9 Errors, sleep, network, rate limits

| Event | Behavior |
|---|---|
| Cache miss on a ping | Record the miss, stop warming that session, keep the state visible as "cache lost" |
| 429 with `retry-after` | Stop until the reset, do not retry before it; keep the window countdown |
| 429 without a reset | Stop for the window, mark rate-limited |
| 401 | Refresh the account token once and retry; on a second failure, disable the session |
| 400 naming ttl, cache_control, beta or prompt cache | Set the adapter's one-hour rejection flag, disable warming for the process, log once |
| 400 naming max_tokens or thinking | Fall back to the transient prompt; if that also fails, disable the session |
| 5xx or transport error | Retry at the next interval; after three consecutive failures, pause the session and show the error |
| Timeout | Abort at 30 seconds, count a failure, retry next interval |
| Process sleep or laptop suspend | On wake, if the last successful ping is older than the TTL, mark expired and do not send |
| Network offline | Skip the ping, retry next interval; do not queue a burst on reconnect |
| Session disposed | Cancel the timer and forget the in-memory body; keep or drop the persisted state based on the user's choice |
| Provider outage | The next real request will fail independently; warming should not add load. Stop after two failures and resume on the next real request. |

The warmer should never throw into the plugin's main flow. Every failure is logged at warn level with the session id, the status, and a short error code, never the prompt or the token.

### 7.10 Provider adapter interface

The interface proposed in the request is a good starting point but too session-centric:

```ts
interface CacheWarmingProvider {
  isSupported(): boolean
  getCacheRetentionInfo(): Promise<CacheRetentionInfo>
  warmSession(sessionId: string): Promise<WarmSessionResult>
  getCacheMetrics(sessionId: string): Promise<CacheMetrics>
}
```

It hides the request body, which is the thing that must be exact. It makes retention asynchronous, although it is static per model. It puts metrics on the provider when they belong to the usage store. And `warmSession(sessionId)` invites a provider to reconstruct a session instead of replaying the bytes that were sent.

A narrower interface:

```ts
type WarmSupport =
  | { kind: 'supported'; ttlMs: number; method: 'prewarm' | 'transient' | 'replay' }
  | { kind: 'unsupported'; reason: string }

interface CacheWarmProvider {
  readonly id: string
  supports(body: CapturedRequest): WarmSupport
  retention(model: string): { ttlMs: number; documented: boolean }
  warm(body: CapturedRequest, signal: AbortSignal): Promise<WarmResult>
}

type WarmResult =
  | { kind: 'hit'; readTokens: number; writeTokens: number; usage: TokenUsage }
  | { kind: 'miss'; readTokens: 0; writeTokens: number; usage: TokenUsage }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'rate-limited'; retryAfterMs?: number }
  | { kind: 'auth'; message: string }
  | { kind: 'error'; status?: number; message: string }
```

The capture stays provider-neutral: a `CapturedRequest` is `{ provider, account, model, body, sessionId, at }`. `supports` decides whether the body can be pre-warmed (no thinking, no structured output, no forced tool choice). `retention` is synchronous and static. `warm` does one request and returns a discriminated result. The scheduler owns retries, windows, accounting and persistence, so each provider adapter stays small.

For this plugin, the first implementation is `ClaudeWarmProvider`. A `CodexWarmProvider` would return `unsupported` until the backend supports a TTL or a pre-warm. A `GeminiWarmProvider` would use explicit cache creation and TTL update, not a request. The interface supports all three without pretending they are the same.

### 7.11 What this costs in code

The smallest useful slice is:

- `src/providers/claude.ts`: an `onRequestBody` callback and a `prewarm` method that shares the header, token and error helpers. About 150 to 250 lines including tests.
- `src/warming/state.ts`: the JSON store, atomic write, validation, 100 to 150 lines.
- `src/warming/scheduler.ts`: the timer wheel, caps, cancel and resume, 150 to 250 lines.
- `src/warming/controller.ts`: enable, disable, duration, capture, ping, miss handling, 200 to 300 lines.
- `src/warming/provider.ts`: the interface and the Claude implementation, 100 to 150 lines.
- `src/index.ts`: wire the callbacks, the RPC, the disposal, 50 to 100 lines.
- Client: a command, a chip and a status store, 200 to 400 lines.
- Tests: 400 to 700 lines.

That is a 1,200 to 2,000-line feature, not a 100-line loop, because the account, persistence, error and UI edges are real. A Claude-only version with no UI, driven by a config field, is about 400 to 600 lines and is the right first slice.

## 8. User experience

The feature is a promise about a future request, so the UI has to be honest about uncertainty. A green badge that says "warm" when the provider may have evicted the entry is worse than no badge.

### 8.1 Entry points

**A per-session command.** `/warm` opens a small picker: 30 minutes, 1 hour, 2 hours, 3 hours, 5 hours, custom, and "Stop warming". The command is available only for a top-level Claude session with a captured body. It returns a one-line confirmation with the account and the next ping time.

**A composer chip.** A small flame or clock chip next to the existing speed control and usage gauge. It shows the remaining window and opens the same picker. When warming is off, it is a quiet outline; when on, it is filled and shows a countdown. The chip is the always-visible control; the command is the keyboard path.

**A Settings row.** The plugin's Settings section gets a "Keep session warm" group with the default duration, the maximum number of warmed sessions, and a switch for "require the 1-hour cache". The per-session choice stays on the session, not in Settings.

### 8.2 Status states

| State | What the user sees | What it means |
|---|---|---|
| Off | Outline chip, "Keep warm" | No timer; the cache will expire normally |
| Arming | "Next message arms warming" | Enabled, but no body captured yet; send one message |
| Waiting | "Warming after this turn" | A real request is in flight; the timer starts when it finishes |
| Warming | "Warm · 2h 14m left · next 0:54" | The timer is armed and the last ping hit |
| Pinging | "Checking cache…" | A warm request is in flight |
| Hit | "Cache read 198k · next 1:54" | The last ping read the prefix |
| Miss | "Cache lost · warming stopped" | The last ping wrote instead of read; the feature stopped |
| Expired | "Warm window ended" | The duration elapsed |
| Unsupported | "Claude 1-hour cache not available for this session" | Subagent, thinking-enabled without a proven path, image body, or too-small prompt |
| Account mismatch | "Warming account A; the next turn may use B" | The pool may switch; the cache would be lost |
| Rate-limited | "Paused until 14:20" | A 429 with a reset |
| Auth error | "Sign in to account A again" | The token refresh failed |

The chip's tooltip should show the account label, the model, the number of pings, the read and write tokens, and the estimated cost. A click opens a small panel with "Stop", "Change duration", and "Warm now".

### 8.3 Durations

Offer 30 minutes, 1 hour, 2 hours, 3 hours, 5 hours and a custom value. The duration is a window from the last real request, not a countdown from the moment the user enables it. That matches OpenCode and OpenChamber, and it is what a user means by "keep this session warm for the next 5 hours".

If the duration is less than or equal to the TTL, no ping is needed. The UI should say "1-hour cache covers this window; no pings" rather than pretending to work. If the duration is longer than the TTL, show the planned ping times and the count.

A custom duration should be bounded. Below 5 minutes it is a no-op. Above 12 hours the economics and the provider's patience are questionable. A 30-minute to 5-hour range covers the reported use case.

### 8.4 Cost visibility

The panel should show, for the current window:

- Pings sent and the next ping time.
- Cache read tokens and cache write tokens from the warm requests.
- Estimated cost at the model's published rates, labeled "API-equivalent".
- Estimated cost of the cold rewrite that was avoided, or "not yet avoided".
- If the provider reports no usage, "usage not reported" instead of zero.

The estimate needs a small price table for the Claude models the plugin routes. The table is already public and changes occasionally; a hard-coded map with a "last updated" date is acceptable. If the plugin does not want to own prices, show tokens only and link to the provider's pricing page. Tokens are honest; a wrong dollar figure is not.

Do not count warm reads as conversation usage in the chat header. They are not part of the turn. The existing usage history can record them under a separate kind so the chart does not imply the user sent more messages than they did.

### 8.5 Copy

Use short, factual copy. Examples:

- "Keep this session's prompt cache warm for 2 hours. Sends a cache read about every 54 minutes. Uses a small amount of quota and may stop if the cache is lost."
- "Warming stopped: the last check rebuilt the cache instead of reading it."
- "This session uses extended thinking, so automatic warming is not available yet."
- "The pool may serve the next turn from a different account. That would discard the warm cache."

Avoid "free", "guaranteed", and "saves 90%" in the UI. The cost model can show an estimate, but the provider's eviction and the user's return time decide the actual saving.

### 8.6 Edge cases

- **Subagent sessions**: no chip, no command, no warming. They use the 5-minute bucket and finish quickly.
- **Model switch**: the chip resets to "off" with a note that the cache is per model. The user can enable warming for the new model.
- **Compaction**: the next real request replaces the prefix. The captured body is refreshed, and the timer restarts. The old cache is gone; that is expected.
- **Session fork**: a fork has a different session id and may share the parent's prefix. Do not inherit the warm flag automatically; the parent may still be warming.
- **Pool switch**: show the account mismatch state. Do not silently claim the cache is warm.
- **Restart**: the chip shows "paused after restart; send a message to resume". The state file still has the window if it has not expired.
- **Laptop sleep**: on wake, if the cache is older than the TTL, show "expired while asleep" and do not send a ping.
- **Provider outage**: mark "paused after repeated errors" and retry on the next real request.
- **No body captured**: "send one message to arm warming". This is the common case if the user enables warming after a long pause.

## 9. Implementation roadmap

The phases are ordered by evidence. Do not build the timer before a single pre-warm is proven on the OAuth endpoint. Do not build the UI before the timer is proven to hit after 55 minutes.

### Phase 0: measurement and diagnosis (1 to 2 days)

**Goal:** know why the reported sessions hit 0%, and establish a baseline.

Add a debug record for each Claude turn: session id, account, model, effort, cache read, cache write, uncached input, time since the previous turn, and whether the turn was a cold rewrite. The existing usage history already stores token counts per account; extend it with a session id hash and a gap, or write a separate debug log under `.scratch` during development. Do not ship prompt text.

Optionally add Anthropic cache diagnostics to a debug mode: keep the previous response id and send `diagnostics.previous_message_id` on the next request. Read `cache_miss_reason.type`. This turns "0% again" into "system changed" or "messages changed" instead of a guess. It is a server-side fingerprint, not prompt storage.

**Exit criteria:** at least 20 real gaps over 30 minutes are classified by cause, with the account and model recorded. If most 3 to 5 hour gaps are simply TTL expiry, phase 2 is justified. If most are account switches or prefix changes, fix those first.

### Phase 1: one-shot "Warm now" (2 to 3 days)

**Goal:** prove that a pre-warm reads the cache on the Claude OAuth route.

Add `ClaudeAdapter.prewarm(body, account, signal)`. Build it from the captured body, set `stream: false` and `max_tokens: 0`, send it with the same headers and token, and parse the usage. Add an RPC method and a command that warms the current session once. No timer, no state file, no UI beyond the command result.

Test three shapes on the live account: a normal turn followed by an immediate pre-warm (expect read > 0 and write 0), a pre-warm after 55 minutes (expect read > 0), and a pre-warm after 65 minutes (expect read 0 and write > 0). Test a thinking-enabled session and confirm the 400 or the fallback behavior.

**Exit criteria:** a pre-warm after 55 minutes reports `cache_read_input_tokens > 0` on the OAuth route, and the beta/1-hour fields are present. If the OAuth route rejects `max_tokens: 0`, stop and use the transient prompt path instead.

### Phase 2: timed Claude warming (1 week)

**Goal:** the smallest production loop.

Scope: Claude only, top-level sessions only, opt-in per session, 1-hour TTL, 54-minute interval, 5-hour maximum, cache-miss stop, state file, config flag, no client UI beyond a status RPC. The request path is the phase-1 pre-warm; the fallback is the transient prompt.

Implement:

- The adapter capture callback and the body LRU.
- The account capture from `onResponse`.
- The scheduler with one timer, three concurrent requests, 10-second spacing and jitter.
- The state file with atomic write and restart-dormant behavior.
- The error table from section 7.9.
- A hard cap on warm tokens per hour and per session.

Do not implement account pinning, restart reconstruction, cost UI, or other providers in this phase.

**Exit criteria:** enable warming on a real session, send a turn, wait 55 minutes, confirm the pre-warm hits, wait another 55 minutes, confirm the next real turn reads the cache. Confirm that a new real request cancels the pending ping. Confirm that a forced miss stops the loop. Confirm that a restart leaves the state dormant and the next real request resumes.

### Phase 3: UX and cost (3 to 5 days)

**Goal:** make the feature understandable and safe.

Add the composer chip, the `/warm` command, the status store, the cost panel, and the warm-token history kind. Add the account-mismatch warning. Add the Settings default and the maximum-session count. Add the "1-hour cache covers this window, no pings" case.

**Exit criteria:** a user can enable warming for 2 hours, see the next ping, see the read and write tokens, stop it, and see why it stopped. The UI never says "warm" when the last ping missed.

### Phase 4: account pinning and restart reconstruction (3 to 5 days)

**Goal:** make the feature reliable for the two-account case and across restarts.

Add a pool preference: while a session is warm and its account is healthy, prefer that member. If the member is exhausted or cooling down, fall back and mark the cache lost. Add a session-log reconstruction path for restart: `requestHeader()`, `deriveMessages()`, `toolHistory()`, tools. Reconstruct only for a top-level session whose warm window is still open, and only if the last request header matches the current one.

**Exit criteria:** a session warmed on account A resumes on account A when healthy, and shows a clear warning when it cannot. A restart during a 5-hour window resumes pinging after the next message, or explicitly stays dormant if reconstruction is disabled.

### Phase 5: other providers (conditional)

Do not start until phase 0 measurement shows a real loss that a provider-native mechanism cannot fix.

- **OpenAI GPT-5.6+**: if the Codex backend accepts `prompt_cache_options.ttl: "12h"`, set it and remove warming for those models. This is a config change, not a timer.
- **OpenAI earlier models**: do not ping. The economics do not work over 3 hours.
- **Gemini**: not routed; no work.
- **DeepSeek, xAI, Groq, Mistral, Z.ai, MiniMax, Copilot, gateways**: measure, then leave alone unless a provider documents a touch API.
- **Bedrock/Vertex/Kimi**: not routes in this plugin; no work.

### Phase 6: decide whether to keep it

After a month, compare the warm cost, the hit rate, the cold-rewrite rate and the user feedback. If the feature mostly warms sessions that are never resumed, or if the miss rate is high enough that the expected cost exceeds the cold rewrite, remove it. A feature that spends quota to protect against a pause that does not happen is worse than no feature.

### Acceptance criteria for the first release

| ID | Criterion |
|---|---|
| AC-001 | A user can enable and disable warming for one session, and the choice survives a page reload |
| AC-002 | An enabled top-level Claude session uses the 1-hour TTL and sends `ttl: "1h"` on every cache mark |
| AC-003 | The first ping is scheduled at 90% of the TTL from the start of the last real request, not from its end |
| AC-004 | No ping is sent while a real request is in flight, and a new real request cancels a pending ping |
| AC-005 | A hit reschedules the next ping; a miss stops the session and records why |
| AC-006 | The state file is atomic, mode 0600, and a corrupt file is preserved, not overwritten |
| AC-007 | After a restart, the state loads and no ping is sent until the next real request |
| AC-008 | The warm request does not add a message to the session log or the DSH token meter |
| AC-009 | Warm read and write tokens are recorded separately from conversation turns |
| AC-010 | A 429, 401, 400, 5xx or timeout follows the error table and never crashes the plugin |
| AC-011 | `pnpm build` and `pnpm test` pass, with new tests for the scheduler, store and adapter |
| AC-012 | A live pre-warm after 55 minutes reports a cache read greater than zero on the OAuth route |

## 10. Testing and validation

The feature has three kinds of risk: the timer is wrong, the request is wrong, or the provider does not behave as documented. Test them separately.

### 10.1 Unit tests

| Test | What it proves |
|---|---|
| Interval from TTL | 1h TTL produces 54 minutes; 5m produces 4.5 minutes; an unknown TTL is refused |
| Ping count | A 3h window produces pings at 54, 108 and 162 minutes; a 5h window produces five |
| Cache-outlives-window | A 1h TTL with a 30m duration produces no pings |
| Capture filters | Subagents, auxiliary purposes, images and bodies over the cap are not captured |
| Account capture | The last successful response's account is the one used for warming |
| State round trip | Enable, reload, duration change, disable, corrupt file, mode 0600, atomic rename |
| Scheduler cancel | A real request cancels a pending ping; a session dispose removes the timer |
| Miss stop | `read == 0 && write > 0` stops the session; `read > 0` reschedules |
| Error mapping | 429, 401, 400, 5xx and timeout map to the behaviors in section 7.9 |
| No side effects | The warm call adds no event to the session log and no assistant message to the session |

Use a fake clock for the scheduler, as OpenCode does. Use a fake `fetch` for the adapter tests; assert the body bytes, the headers, `stream: false`, `max_tokens: 0` and the cache marks. Do not assert only that fetch was called.

### 10.2 Integration tests

Run the plugin against a local HTTP server that speaks the Anthropic Messages API shape. The server should:

- Record the exact request body and headers.
- Return a `message_start` with `cache_read_input_tokens` and `cache_creation_input_tokens`.
- Return the same body for a second request with the same prefix.
- Return a 400 for `max_tokens: 0` with thinking enabled.
- Return a 429 with `retry-after` on demand.

The test should prove:

1. The captured body is byte-identical to the real request except for `stream` and `max_tokens`.
2. The warm request uses the same account token and the 1-hour beta.
3. A hit updates the state and reschedules; a miss stops.
4. A 429 does not retry before the reset.
5. A 401 refreshes once and retries, then disables on a second failure.
6. The state file is written atomically and reloads after a restart.

This is where a query-builder-style mock would be dangerous. The body is the contract; assert the actual JSON.

### 10.3 Live experiments

The live tests are the only way to prove the provider behavior. Run them in this order. Use a small prompt above the model minimum for the mechanism tests, and one large prompt for the cost test.

**E1: pre-warm hit and TTL refresh (about 2 hours).**

1. Send a real request with a 1-hour TTL and a prefix above the minimum. Record `cache_creation_input_tokens`.
2. Immediately send the same body as a pre-warm. Expect `cache_read_input_tokens > 0` and zero output tokens.
3. Wait 55 minutes. Send the pre-warm again. Expect read greater than zero. If it is zero, the TTL refresh or the 1-hour path is not working.
4. Wait another 55 minutes. Send a real continuation. Expect read greater than zero. This is the end-to-end proof.

**E2: cold control (about 70 minutes).**

1. Send a real request with a 1-hour TTL.
2. Wait 65 minutes.
3. Send the pre-warm. Expect read 0 and write greater than zero. This proves the boundary and gives the miss detector a known case.

**E3: thinking fallback (about 1 hour).**

1. Send a real request with extended thinking enabled.
2. Immediately send `max_tokens: 0`. Expect a 400 naming thinking or max_tokens.
3. Send the transient prompt with the same thinking configuration. Expect a read greater than zero.
4. Check the output tokens. If the model produced more than a few tokens, cap `max_tokens` or stop supporting thinking sessions.

**E4: account switch (about 2 hours).**

1. With two accounts, warm account A and record the hit.
2. Force the next real request to account B by exhausting A or by pinning B.
3. Expect read 0. This proves the account scope and the need for pinning.
4. Pin A and repeat. Expect read greater than zero.

**E5: restart (about 1 hour).**

1. Enable warming, send a real request, and restart DSH before the first ping.
2. Confirm no ping is sent while the session is closed.
3. Open the session and send a message. Confirm the timer resumes and the next ping hits.

**E6: sleep (about 2 hours).**

1. Enable warming, send a real request, and suspend the machine for longer than the TTL.
2. On wake, confirm the scheduler does not send a ping and marks the session expired.
3. Confirm the next real request is a cold write, not a hidden warm rewrite.

**E7: cost (about 6 hours).**

1. Use a 200k-token prefix on Opus 5.5 or Sonnet 5.5.
2. Warm for 5 hours with the 54-minute interval.
3. Sum the warm reads and writes plus the small output.
4. Compare to a control session that is not warmed and resumes after 5 hours.
5. Record the actual dollar-equivalent and the quota movement.

**E8: rate limit.**

1. Simulate or wait for a 429 with `retry-after`.
2. Confirm the warmer sends nothing before the reset and stays within the window.
3. Confirm the state shows "paused until" rather than "warm".

### 10.4 Metrics

The minimum set:

- **Cache hit rate**: `cache_read / (cache_read + cache_creation + input)` per turn and per warm ping.
- **Warm hit rate**: hits divided by pings.
- **Cold rewrite rate**: turns with zero read and positive write.
- **Warm cost**: read and write tokens from warm requests, converted to dollars with a dated price table.
- **Avoided rewrite**: the cold write that would have happened at the resume, estimated from the last warm read size.
- **Time to first token**: warm vs cold, if the provider reports it.
- **Pings per session** and **sessions per user**.
- **Error rate** by status.

The existing usage history already stores `{ input, cacheRead, cacheWrite }` per reply under an account hash. Add an optional `kind` field for warm lines so the chart can exclude them or show them separately. Keep the default `v: 1` shape readable by old code.

### 10.5 Test matrix

| Area | Unit | Integration | Live |
|---|---|---|---|
| TTL and interval | Yes | Yes | E1, E2 |
| Pre-warm body | Yes | Yes | E1 |
| Thinking fallback | Yes | Yes | E3 |
| Account capture | Yes | Yes | E4 |
| State and restart | Yes | Yes | E5 |
| Sleep and clock | Yes | No | E6 |
| Cost | Yes | No | E7 |
| Rate limit | Yes | Yes | E8 |
| No history mutation | Yes | Yes | E1 |
| UI states | Component | Yes | Manual |

### 10.6 What not to test

Do not run the 200k-token cost test on every CI run; it spends real quota and takes hours. Keep the live tests in a manual checklist with a dated result. Do not use a real OAuth token in a test fixture. Do not assert a specific provider response beyond the fields the docs guarantee; a 200 with no usage is a legitimate "not reported" case.

## 11. Risks and open questions

### 11.1 Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The provider evicts the entry before the TTL | Low to medium | A ping misses and pays a full write | Stop on miss; show "cache lost"; do not retry the rewrite |
| The OAuth endpoint rejects `max_tokens: 0` | Medium | The clean pre-warm path is unavailable | Fall back to the transient prompt; test in phase 1 |
| The 1-hour beta is not accepted on the OAuth route | Low to medium | The 1-hour TTL degrades to 5 minutes | Existing adapter fallback; verify the warning and the write split |
| An aborted replay does not refresh the TTL | Medium | Thinking sessions cannot be warmed safely | Do not ship the abort path until E3 and a replay test prove it |
| The pool switches accounts during the pause | Medium to high with two accounts | The warmed cache is on the wrong account | Capture and pin the account; warn on mismatch |
| The user never returns | Medium | The warm reads are wasted | Opt-in, 5-hour cap, cost preview, auto-stop |
| Subscription quota weights cache reads more than the API | Unknown | The cost saving is smaller than modeled | Measure E7; show tokens, not only dollars |
| A transient prompt emits a tool-call block | Low | Unexpected output tokens, but no execution | Use `max_tokens: 0` where possible; cap output; the warm request never enters the agent loop |
| A restart loses the body | High | Warming stops until the next message | Dormant state; document; optional session-log reconstruction |
| Laptop sleep passes the TTL | Medium | A ping would be a cold write | Wall-clock check; mark expired; do not send |
| Rate limits or 429s | Medium | Pings fail or compete with real turns | Respect `retry-after`; pause; global cap |
| Prompt text is exposed in logs or state | Low if designed | Privacy | No prompts on disk; no prompt in logs; body only in memory |
| The UI overpromises | Medium | User trust | Status reflects hits and misses, not intent |
| Provider pricing or TTL changes | Certain over time | The cost model goes stale | Date the price table; measure; keep the feature configurable |
| The 1-hour TTL is not the subscription's actual bucket | Medium | The plugin warms a 5-minute cache and misses | Read the usage fields; if `ephemeral_1h_input_tokens` is zero, disable warming |

### 11.2 Open questions

1. **Does the Claude Code OAuth endpoint accept `max_tokens: 0`?** The public API does. The OAuth route presents as Claude Code, and Claude Code does not use pre-warming. Test with a small prompt before building the timer.
2. **Does a pre-warm hit refresh a 1-hour entry?** The docs say a hit refreshes "each time the cached content is used", and the 1-hour section does not carve out an exception. E1 proves it or disproves it.
3. **Does an aborted replay refresh the TTL and bill zero output?** This is the only path for extended thinking. Test with a 55-minute gap and a usage read at `message_start`.
4. **How does a Claude subscription weigh cache reads?** The API docs say cache hits are not deducted against rate limits. The subscription may use a different meter. E7 answers it.
5. **How often does the pool switch after 3 to 5 hours?** The pool is sticky, but quota changes can move it. Phase 0 measurement answers it.
6. **Does the Codex backend support `prompt_cache_options.ttl` or `prompt_cache_retention`?** The public Responses API does on newer models. The ChatGPT backend is undocumented. A single test request with `ttl: "12h"` and a 3-hour gap would answer it.
7. **Is the dated `extended-cache-ttl-2025-04-11` beta still required on the OAuth route?** The current docs say the 1-hour TTL is stable and show no beta. The plugin sends the beta for compatibility. Test one request with and without it, and compare `ephemeral_1h_input_tokens`.
8. **Can a pre-warm body end with an assistant message?** The docs' example uses a user placeholder. If the API rejects a prefill with `max_tokens: 0`, append a user message or use the transient prompt.
9. **Does a compaction or a tool-set change invalidate the captured body before the next ping?** The capture is refreshed on every real request, and the timer restarts. The window between the last request and the ping is where a change could happen. The miss detector catches it.
10. **Can the state file store the account key safely?** The account key is already in `auth.json` under the same 0600 directory. Storing it in the warm state adds no new secret, but the key should not be logged or sent to the client. A hashed label is enough for the UI.

### 11.3 What would make this feature not worth shipping

- The OAuth pre-warm path is rejected and the transient prompt costs enough output or tool calls to erase the saving.
- The miss rate is high enough that the expected warm cost exceeds the cold rewrite.
- The pool switches accounts often enough that warming the wrong account is the normal case.
- The user base mostly resumes within the 1-hour TTL, where the feature adds nothing.
- Anthropic changes the 1-hour TTL or the pricing so the break-even count falls below the number of pings a 5-hour window needs.

If two or more of those are true, the right answer is to keep the 1-hour TTL and remove the timer.

## 12. Sources

All pages were retrieved on 2026-12-05. Prices and TTLs are as of that date.

### Anthropic

- Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Cache diagnostics: https://platform.claude.com/docs/en/build-with-claude/cache-diagnostics
- Pricing: https://platform.claude.com/docs/en/about-claude/pricing
- Beta headers: https://platform.claude.com/docs/en/api/beta-headers
- Claude Code prompt caching: https://code.claude.com/docs/en/prompt-caching
- Claude Code gateway protocol: https://code.claude.com/docs/en/llm-gateway-protocol

Key facts used: 5-minute and 1-hour TTLs, refresh on read, lifetime measured from request start, 4 breakpoints, minimum cacheable lengths, pre-warm `max_tokens: 0` and its restrictions, 1.25x/2x write and 0.05x/0.1x read multipliers, organization and workspace isolation, usage fields, cache diagnostics.

### OpenAI

- Prompt caching: https://developers.openai.com/api/docs/guides/prompt-caching
- Pricing: https://developers.openai.com/api/docs/pricing

Key facts used: automatic caching, 1,024-token minimum on GPT-5.6+, `prompt_cache_options.ttl` 30m/12h, 1.25x/2.5x writes, 0.1x/0.05x reads, 30-minute read refresh, earlier-model `prompt_cache_retention` behavior, prewarm, per-machine routing, usage fields.

### Google

- Gemini caching: https://aistudio.google.com/docs/caching (the old `ai.google.dev/gemini-api/docs/caching` URL redirects here)
- Gemini explicit caching: https://aistudio.google.com/docs/caching?generate-content=true
- Gemini pricing: https://aistudio.google.com/docs/pricing
- Vertex AI context cache: https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/context-cache/context-cache-overview

Key facts used: implicit caching, best-effort 24-hour retention, Gemini 4 durable 12-hour tier, explicit `CachedContent` TTL and update, minimums, discounts and storage prices, usage fields.

### Other providers

- DeepSeek KV cache: https://api-docs.deepseek.com/guides/kv_cache
- DeepSeek pricing: https://api-docs.deepseek.com/quick_start/pricing
- xAI prompt caching: https://docs.grok.com/developers/advanced-api-usage/prompt-caching
- Groq prompt caching: https://console.groq.com/docs/prompt-caching
- OpenRouter prompt caching: https://openrouter.ai/docs/features/prompt-caching
- Ollama Cloud: https://docs.ollama.com/cloud
- Ollama FAQ (local KV cache): https://docs.ollama.com/faq
- Mistral prompt caching: https://docs.mistral.ai/inference/conversations/advanced/prompt-caching
- AWS Bedrock prompt caching: https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html
- Moonshot Kimi context caching: https://platform.kimi.ai/docs/guide/context-caching
- Z.ai cache: https://docs.z.ai/guides/capabilities/cache
- GitHub Copilot model hosting: https://docs.github.com/en/copilot/reference/ai-models/model-hosting
- MiniMax prompt caching: https://platform.minimax.io/docs/api-reference/text-prompt-caching
- NanoGPT prompt caching: https://docs.nano-gpt.com/api-reference/miscellaneous/prompt-caching
- ClinePass: https://docs.cline.bot/getting-started/clinepass
- Alibaba Qwen context cache: https://www.alibabacloud.com/help/en/model-studio/context-cache

### OpenCode and OpenChamber

- OpenCode warming docs: https://opencode.ai/docs/warming
- OpenCode source: `packages/core/src/plugin/warming.ts`, `packages/schema/src/config/warming.ts`, `packages/core/test/plugin/warming.test.ts`, commit `5b2875ca`
- OpenChamber docs: `packages/web/server/lib/session-warming/DOCUMENTATION.md`
- OpenChamber source: `packages/web/server/lib/session-warming/runtime.ts`, `routes.ts`, `contracts.ts`, `packages/ui/src/stores/useSessionWarmingStore.ts`, commit `6689c03`, v2.9.0
- OpenChamber tests: `packages/web/server/lib/session-warming/runtime.test.js`, `routes.test.js`

### DSH

- Installed build: `/opt/DSH NEXT/resources/app.asar`, 0.2.2-rc.5 sources, extracted to `/tmp/dsh-asar` during research
- Plugin typings: `node_modules/@deepseek-ai/dsh-llm/lib/types/index.d.ts`, `node_modules/@deepseek-ai/dsh-agent/lib/types/runtime-types.d.ts`
- `llm/stream` declaration: `dsh-llm/src/index.ts`, around the `declare module '@deepseek-ai/cordis'` block
- `agent.runMaintenance`: `dsh-agent-loop/src/agent.ts`, around the `runMaintenance` method
- Session request reconstruction: `dsh-session/src/index.ts`, `requestHeader()`, `deriveMessages()`, `toolHistory()`
- Compaction replay: `dsh-compaction-basic/src/summarizer.ts`
- Session log format: `dsh-session-persistence-jsonl/src/format.ts`
- Existing plugin timers: `src/index.ts` around the Claude sync timer and the catalog refresh

### Local evidence

The old research note decoded 1,146 Claude turns from `~/.dsh/sessions`. It found 16 turns after a gap over 5 minutes with zero cache read and a full rewrite, rewriting 3.70M tokens, and 12.3% of the weighted input cost. The gaps were mostly 6 to 37 minutes, with three long resumes at 95, 696 and 1,278 minutes. That sample predates the 1-hour `auto` policy and is not a measurement of the current plugin. It is still useful as a baseline for the share of cost that a single cold rewrite can represent.

| Measure | Value |
|---|---:|
| Claude turns sampled | 1,146 |
| Cache read tokens | 255.66M |
| Cache write tokens | 8.35M |
| Turns after a gap over 5 minutes with 0 read and a full rewrite | 16 |
| Tokens rewritten by those 16 turns | 3.70M |
| Share of weighted Claude input cost burned by those rewrites | 12.3% |

The gaps were 6, 6, 7, 7, 7, 7, 10, 11, 12, 16, 18, 32 and 37 minutes, plus three long resumes at 95, 696 and 1,278 minutes. One 7-minute wait rewrote 575,636 tokens; another rewrote 297,286. The same sample showed Codex cache reads after 6, 7 and 8 minute gaps, an Ollama read of 562,560 tokens after 8 minutes, and Copilot turns with no read at 6 and 8 minutes that more likely changed the prefix than expired a 1-hour TTL.


## 13. One-page summary

- Anthropic's maximum documented cache lifetime is 1 hour. A 3 to 5 hour pause always expires it. The 0% is expected.
- A 1-hour TTL plus a cache read every 54 minutes keeps the entry alive in the normal case. For 5 hours that is 5 pings.
- On current Claude models a read costs 0.05x input, so 5 pings cost about 12.5% of one cold 1-hour write. On older models it is 25%.
- A 5-minute TTL cannot be warmed economically over 3 to 5 hours. Do not build that.
- The clean ping is `max_tokens: 0` with `stream: false` and the exact body. It is rejected with thinking, streaming, structured outputs or a forced tool. The fallback is a transient user prompt.
- The account is part of the cache key. A pool switch can produce 0% even with a perfect timer. Capture the account, warm it, and pin it or warn.
- A cache miss on a ping must stop the loop. Otherwise the feature pays for repeated rewrites.
- OpenCode and OpenChamber both ship this. OpenCode has the cache-miss stop; OpenChamber has per-session state and a restart-aware file. Neither handles multiple accounts.
- OpenAI GPT-5.6+ has a native 12-hour TTL. Use it instead of pinging if the Codex backend supports it. Gemini explicit caching can renew a TTL without inference, but this plugin does not route Gemini.
- Build Claude first, opt-in, top-level only, 1-hour TTL, 54-minute interval, 5-hour cap, no history mutation, account-aware, with a miss stop and honest cost. Verify the OAuth pre-warm with one live request before building the scheduler.
