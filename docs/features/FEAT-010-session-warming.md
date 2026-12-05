---
doc_type: feature
feature_id: FEAT-010
title: Keep session warm for Claude
status: active
implementation_status: shipped_unverified
owner: Parth Patel
created: 2026-12-05
last_updated: 2026-12-05
last_verified_commit: null
version: 0.9.0
tags:
  - dsh-plugin
  - claude
  - prompt-cache
  - cost
dependencies:
  - "@deepseek-ai/dsh-llm >= 0.2.2-rc.1"
  - "@deepseek-ai/dsh-client-ui-conversation >= 0.2.2-rc.1"
related_features:
  - FEAT-004
---

# Keep session warm for Claude

> A session header chip keeps a Claude conversation's one-hour prompt cache alive by reading the captured prefix every 54 minutes, for a window the user chooses, and stopping when a check misses.

## 1. Feature Snapshot

| Field | Details |
|---|---|
| Document status | Active |
| Implementation status | Shipped, live wire check pending |
| Owner | Parth Patel |
| Primary actors | DSH user on a Claude subscription; the Claude adapter on every main request |
| Trigger | The user opens the Keep warm chip in a Claude session header |
| Outcome | A 3 to 5 hour pause no longer turns the next turn into a full-price prompt rewrite, in the normal case |
| Entry points | conversation.session.header.actions, warmStatus/warmSet/warmClear RPC, ClaudeAdapter.prewarm |
| Data stores | ~/.dsh/plugins/subscriptions/session-warming.json, mode 0600 |
| Feature flag | Per-session opt-in; Config warm.defaultMinutes and warm.maxMinutes |

**Status legend.** Current, Planned, Inferred, Unknown.

## 2. Problem and Outcome

**Problem.** Anthropic documents a 5-minute and a 1-hour prompt cache lifetime. A 3 to 5 hour pause always exceeds the 1-hour maximum, so the next request reports 0% cache read and pays a full 1-hour cache write. A two-account pool can produce the same result by serving the next turn from another account.

**Desired outcome.** A user can keep a selected top-level Claude session warm for 30 minutes to 5 hours. Each check reads the same prefix and account, refreshes the 1-hour lifetime, and records the read and write tokens. A miss stops the window instead of paying for another rewrite.

**How success is measured.** A live pre-warm after 55 minutes reports cache_read_input_tokens greater than zero; a real turn after another 55 minutes reports a cache read; a forced miss stops the session.

## 3. Scope

**Included**

- Capture the exact serialized body of a main Claude request that used the 1-hour cache.
- A non-streaming pre-warm with stream false and max_tokens 0, sent with the same account and headers.
- A per-session window from 30 to 300 minutes, default 120. Enabling sends one verification read, then checks every 90% of the TTL (54 minutes).
- Hit, miss, paused, expired and armed states, with read and write token counters.
- A session header chip and a portal popover with duration choice and account warning.
- A state file that survives restart; after restart the window is armed and resumes on the next real message.
- Unit tests for body preparation, the adapter wire, scheduling, miss stop and persistence.

**Excluded**

- Extended thinking with `thinking.type` set to `enabled`. The pre-warm endpoint rejects that mode; the chip stays hidden. Adaptive thinking is attempted and may pause on a 400.
- Image bodies, structured outputs and forced tool choices. They are rejected by the same endpoint.
- A transient keep-alive prompt. That is the fallback path for a later release.
- Account pinning. v1 warns when more than one Claude account is signed in; pinning is phase 2.
- Codex, Grok, Copilot and usage-only providers.
- A Settings section for the default duration. The Config fields are the v1 control.

## 4. User Journey

1. The user sends a Claude message with the one-hour cache.
2. The adapter captures the final body, account and model.
3. The Keep warm chip appears in the session header.
4. The user clicks it and chooses 2 hours.
5. The host sends one verification read, then arms the next check at 54 minutes.
6. Each check reads the prefix and reports the cache read and write counts.
7. The chip shows Warm 1h 42m, then Warm 42m, then Warm ended.
8. On a miss the chip turns amber, says Cache lost, and stops.

**Alternate paths**

| Journey | Trigger | Expected outcome |
|---|---|---|
| Miss | A check reports read 0 and write greater than 0 | State miss, no further checks |
| Pause | 429, auth, 5xx or transport error | State paused with a reason; Try again resets |
| Account warning | More than one Claude account | Amber note in the popover |
| Restart | DSH restarts during a window | State loads armed; no check until the next real message |
| Unsupported | Extended thinking, image, structured output or 5-minute cache | Chip hidden; no state |
| Model switch | The session moves to Codex | Chip hidden; the Claude window is irrelevant |

## 5. System Context

The adapter owns the exact request bytes. The manager owns intent, timers and the state file. The RPC is the only bridge to the browser. The header chip is the only new product surface.

    Agent loop -> ClaudeAdapter.request()
                       | onRequestBody(body, account, ttl, at)
                       v
                 WarmManager.capture()
                       | user enables
                       v
                 WarmManager timer (54m)
                       | ClaudeAdapter.prewarm(body, account)
                       v
                 Anthropic Messages API (stream false, max_tokens 0)
                       | usage
                       v
                 WarmManager state -> warmStatus -> WarmChip

## 6. Implementation Map

| Layer | Responsibility | Repository path | Main symbol |
|---|---|---|---|
| Adapter capture | Capture the one-hour body and serving account | src/providers/claude.ts | onRequestBody, requestHeaders |
| Adapter pre-warm | Send the body without output and parse usage | src/providers/claude.ts | prewarm, sendWarm |
| Body rules | Reject thinking, images, structured output and forced tools | src/warming/body.ts | inspectWarmBody, prepareWarmBody |
| Manager | Timers, window, miss stop, persistence | src/warming/controller.ts | WarmManager |
| RPC | warmStatus, warmSet, warmClear | src/auth/rpc.ts | dispatch, registerAuthRpc |
| Host wiring | Create the manager and pass it to RPC | src/index.ts | warmManager, warmDefaultMinutes |
| Client | Header chip and popover | src/client/WarmChip.tsx | WarmChip |
| Slot | Register in the session header action row | src/client/index.ts | conversation.session.header.actions |
| Styles | Chip and popover tokens | src/client/styles.ts | dsm-warm-* |
| Copy | English and Chinese strings | src/client/locales.ts | warm* keys |
| Tests | Body, adapter, scheduling and persistence | test/claude-warm.spec.ts | 9 tests |

## 7. Business Rules

| Rule ID | Status | Rule | Enforcement point | Test reference |
|---|---|---|---|---|
| BR-001 | Current | Warming is off until the user enables it for one session | WarmManager.set | manager tests |
| BR-002 | Current | Only a top-level Claude main request with the 1-hour cache is captured | ClaudeAdapter.request, isEligible | adapter capture test |
| BR-003 | Current | Enabling sends one verification read; later checks are at 90% of the TTL (54 minutes for 1 hour) | WarmManager.set, WarmManager.arm | schedule test |
| BR-004 | Current | A check sets stream false and max_tokens 0, preserving every cache mark | prepareWarmBody | body tests |
| BR-005 | Current | A hit adds the read and write tokens and schedules the next check | WarmManager.ping | schedule test |
| BR-006 | Current | A miss stops the session; it does not rewrite | WarmManager.ping | miss test |
| BR-007 | Current | The window ends at warmUntil; no check is sent at or after it | WarmManager.arm | schedule test |
| BR-008 | Current | No check is sent while a real request is in flight; capture aborts the check | WarmManager.capture | code review |
| BR-009 | Current | State persists intent, account, model and counters, never prompt text | WarmManager.persist | persistence test |
| BR-010 | Current | After restart, a window loads armed and waits for the next real message | WarmManager.load | persistence test |
| BR-011 | Current | Thinking, image, structured output and forced tool bodies are unsupported | inspectWarmBody | body test |
| BR-012 | Current | More than one signed-in Claude account adds a warning, not a pin | WarmManager.status | client code |

## 8. Acceptance Criteria

### AC-001: Enable and disable

Given a Claude session with a captured body, when the user chooses 2 hours, then the status is enabled, armed, 120 minutes, and a later Stop clears it.

### AC-002: Schedule

Given a 1-hour TTL and a 2-hour window, when the manager enables, then one verification read runs immediately, the next is due at 54 minutes, the third at 108 minutes, and the window expires after the third.

### AC-003: Hit

Given a check that returns cache_read_input_tokens greater than 0, then the state is warming, pings increments, read tokens add, and the next check is armed.

### AC-004: Miss

Given a check that returns read 0 and write greater than 0, then the state is miss, misses increments, and no next check is armed.

### AC-005: Persistence

Given an enabled window, when the process restarts, then the state file loads the entry as armed and no check is sent until the next real message.

### AC-006: Wire shape

Given a captured body, when prewarm runs, then the POST has stream false, max_tokens 0, accept application/json, the one-hour beta and the same account token, and a hit is read from the JSON usage block.

### AC-007: Unsupported

Given a body with thinking, an image, structured output or a forced tool, then inspect returns unsupported and no wire request is sent.

### AC-008: Build and tests

Given the final change, pnpm build and pnpm test pass. Current result: build passes; 742 tests pass.

### AC-009: Live pre-warm, deferred

Given the Claude account has usage, when a 55-minute-old body is pre-warmed, then cache_read_input_tokens is greater than zero and the next real turn reads the cache. Not yet run.

## 9. Risks and Limitations

| Risk | Impact | Mitigation |
|---|---|---|
| OAuth endpoint rejects max_tokens 0 | No clean pre-warm | Adapter returns unsupported; chip pauses; transient fallback is a later slice |
| One-hour beta rejected on OAuth | 5-minute cache, checks miss | Existing oneHourRejected flag; prewarm returns unsupported |
| Early eviction | A check misses and pays a write | Miss stops the session; no retry |
| Pool switches accounts | Cache lost on the next turn | Popover warning; pinning is phase 2 |
| Thinking sessions | Feature unavailable | Chip hidden; documented |
| Restart | No check until the next message | Intent persists; state loads armed |
| Subscription quota weighting unknown | Dollar estimate may differ | Show tokens and a conservative estimate; live measurement pending |
| UI cannot be tested against the new host in this session | Runtime chip unverified | Build and page load pass; restart DSH to load the host and verify |

## 10. Verification

- pnpm build passes.
- pnpm test passes: 742 tests, 9 in claude-warm.spec.ts.
- The client bundle contains dsm-warm-chip and the warmStatus call; only react, react-dom and react/jsx-runtime are required.
- The running Web GUI loads with no page errors after the client rebuild.
- Live pre-warm and the header chip against the new host are pending a DSH restart and a Claude account with usage.

## 11. Changelog

| Date | Version | Change | Status |
|---|---|---|---|
| 2026-12-05 | 0.1.0 | Capture, pre-warm, manager, RPC, header chip, tests, docs | Shipped, live check pending |
