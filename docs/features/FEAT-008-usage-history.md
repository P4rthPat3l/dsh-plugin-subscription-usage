---
doc_type: feature
feature_id: FEAT-008
title: Usage history and trends
status: active
implementation_status: shipped_unverified
owner: Parth Patel
created: 2026-11-28
last_updated: 2026-11-29
version: 0.1.0
tags:
  - dsh-plugin
  - usage
  - history
dependencies:
  - "@deepseek-ai/dsh-llm >= 0.2.2-rc.1"
related_features:
  - FEAT-001
  - FEAT-004
---

# Usage history and trends

> The Usage page keeps 30 days of quota readings and shows each provider's trend, burn rate, and cache share, so "is this normal" has an answer.

## Outcome and scope

- In scope:
  - Record every successful quota snapshot, whether it came from a usage endpoint or a reply's headers.
  - Keep 30 days of readings on this machine, in files the plugin owns.
  - A History panel inside each provider block on Settings > Usage: one window at a time, a 24h, 7d, or 30d range, a chart, burn rate, peak, week comparison, and cache share.
  - Clear one account's history from the panel.
- Out of scope:
  - Alerts, notifications, exports, and sharing.
  - Cloud storage or sync.
  - Charts for model-scoped windows such as Claude's Opus lane. Those stay in the meters.
  - Backfilling data from before the feature ships.
  - A configurable retention period.

## Rules

1. A successful snapshot is recorded at most once per 5 minutes per provider and account. The floor is absolute: once it has passed, a sample is written only when a window's used percent moved at least 1 point, a window reset, or 6 hours passed since the last sample.
2. Only unscoped windows that are not "not started" are recorded. A snapshot with no such window writes nothing.
3. Samples older than 30 days are excluded from reads and deleted at startup and when the UTC date changes.
4. A line that is not valid JSON, carries an unknown version, or fails validation is skipped. One bad line never fails a read.
5. A line stores the provider id, a 16-hex hash of `provider + NUL + account`, a timestamp, and window kinds with used percent. It stores no account key, email, token, API key, or model id.
6. A history read makes no provider request and changes no usage snapshot.
7. A read returns one window kind over the requested range, bucketed at 1 hour for 1 day, 6 hours for 7 days, and 1 day for 30 days, with at most 60 points. Each point is the last used percent recorded in its bucket.
8. Between two samples, consumption is `max(0, used2 - used1)`. A reset never counts negative.
9. Daily consumption is bucketed by the UTC offset supplied with the request: each positive delta belongs to the local day of its later sample. The week comparison uses the 7 complete local days before today against the 7 before those, and is hidden unless both halves have at least 2 days with data and last week consumed at least one point.
10. The chart's current bucket uses the live usage snapshot when it is newer than the stored sample, so the end value always matches the meter. The Host computes the current rate, range average, peak, daily consumption, and week comparison from the raw samples; the client only draws the series and merges the live value. The current rate covers the last hour of readings, the range average spans the first to the last reading in the range, the peak is the highest reading in the range including the live value, and the week percent compares the 7 complete local days before today with the 7 before those.
11. The panel reads on open, when the account, window, or range changes, and when the usage revision moves while it is open, at most once per 60 seconds.
12. A clear rewrites every day file and token file without the selected account's lines. A successful response leaves no sample for that account. A failed file is reported and a retry clears the rest.
13. Token totals are summed over the selected range. Cache read share is `cacheRead / (input + cacheRead + cacheWrite)`, and the line is hidden when the denominator is zero or no usage chunk was recorded. A reply that fails over records each billed attempt's tokens, because those tokens were spent.
14. The History button appears only for a metered provider with at least one unscoped window. The panel is closed by default.
15. The panel header shows an account select only when the provider has two or more accounts, and a window select only when it has two or more unscoped windows.

## Flow

1. A usage fetch or a reply's headers update the shared tracker. The tracker passes the new snapshot to the recorder.
2. The recorder normalizes the snapshot, applies the sampling rule, appends a line to the current UTC day file, and prunes old days when the date changes.
3. The user opens History on a provider. The client calls `history` with the provider, account, window kind, day range, and UTC offset.
4. The Host reads the day files, filters to the account hash, buckets the selected window, computes the rate, average, peak, daily consumption, week comparison, and token totals, and returns the series.
5. The client draws the columns, merges the live value into the current bucket, and renders the stats, week comparison, and cache line. It reads again when the usage revision moves while open.
6. Clear rewrites the files without the selected account's lines. The panel then shows the empty state.

## Design

Reference: [design/usage-draft.html](../../design/usage-draft.html) v3 and the existing meter rows. The chart extends that language; it does not introduce a second one.

**Options**

- **A. History inside the provider block. Recommended.** A History ghost button sits in the provider header next to the pin and refresh buttons. It opens a panel under that provider's accounts. The page keeps its provider-first order, the panel is contextual, and a multi-account provider gets one account select inside the panel.
- **B. One Trends block below the provider list.** More chart room, but it needs its own provider selector, duplicates the provider list, and pushes history below every provider. It reads as a second page.
- **C. An inline sparkline only.** Good at a glance, but it cannot carry a range, a week comparison, a cache line, or a clear action.

Mockups use synthetic data and the live theme token values:

- [Option A, light](<../../design/history-option-a-light.png>)
- [Option A, dark](<../../design/history-option-a-dark.png>)
- [Option B, light](<../../design/history-option-b-light.png>)

The approved panel study is kept as [design/history-draft.html](../../design/history-draft.html), so the design decision stays with the repository.

The Usage section itself lives inside the host's Settings dialog: an 800 by 800 overlay at the app center, with a 576 pixel content column. The History button sits in each metered provider's header, before the pin, and the panel opens under that provider's account meters and above the next provider. The providers below move down and the dialog scrolls; the URL does not change. The full-shell placement mockup is the `Where usage history appears` design artifact; after approval it is exported beside the panel draft.

**Panel layout**

1. Header row: "History", the window select, the range segmented control. The account select joins them only when there are two or more accounts. The share note sits on its own line under the header, so it stays one line beside all three controls.
2. Chart row: the window label, the column series, the current value aligned with the meter value column.
3. Axis row: range start, midpoint, "now".
4. Stats row: current rate, range average, peak, week comparison.
5. Footer row: cache share and read and write totals, with Clear at the end.

**Chart grammar**

- One series of columns, one selected window, fixed 0 to 100 percent. Columns reuse the meters' bar language instead of adding a chart grammar.
- Faint gridlines at 50 and 100 percent from the border tokens.
- Columns use a neutral fill. Color means pace state, so color is kept for the current column, which uses the same state as the meter above it.
- No animation, no second series, and no overlaid comparison line. The week comparison stays a stat.
- The current column, the end value and the peak come from the live snapshot, so the chart and the meter agree.

**States**

- Loading: the panel keeps its height and shows a muted "Loading history".
- Empty: fewer than 2 buckets shows "Two readings are needed for the chart. Readings are kept for 30 days on this machine."
- Leading gap: when the range starts before the first stored reading, the share note appends "recording since {time}", so the empty columns read as the start of recording.
- Error: "History is unavailable." with a Retry button. The meters stay usable.
- One bucket: treated as empty, because one reading is not a trend.
- No live snapshot: the end is the last stored point and the axis says its time instead of "now".
- Multiple accounts: the account select defaults to the active account. If that account disappears, the panel moves to the active one or closes.
- Multiple windows: the window select defaults to the first unscoped window. The range defaults to 24h for a session window, 7d for a weekly window, and 30d for any other window, and resets to the new window's default when the window changes. A manual choice holds until then.
- Narrow width: the History label drops to its icon, the middle axis label drops, and the header wraps.
- Reduced motion: nothing animates.

**Copy**

History, "share of the 5h window, every hour", "share of the 5h window, every 6 hours", "share of the 5h window, every day", "recording since {time}", 24h, 7d, 30d, 5h window, 7d window, now, avg, peak, vs last week, "Cache {percent}% read", "Clear history", "History is unavailable.", "Two readings are needed for the chart. Readings are kept for 30 days on this machine.", "Clear history for {account}? This cannot be undone."

## Approach

Follows the meters in [src/client/meter.tsx](../src/client/meter.tsx) and the usage route in [src/auth/rpc.ts](../src/auth/rpc.ts).

- [src/providers/pool-usage.ts](../src/providers/pool-usage.ts) gains one optional snapshot callback, called at its two snapshot write points, the successful fetch and header ingestion. Routing and cooldowns are unchanged.
- [src/index.ts](../src/index.ts) constructs the recorder, passes the callback to the tracker, and implements the two new route handlers.
- A small append-only store and query live beside [src/usage/service.ts](../src/usage/service.ts). One NDJSON file per UTC day under `~/.dsh/plugins/subscriptions/usage-history/`, mode 0600, and one for tokens under `usage-tokens/`.
- [src/auth/rpc.ts](../src/auth/rpc.ts) adds the `history` and `historyClear` cases next to `usage`. [src/client/rpc.ts](../src/client/rpc.ts) mirrors them in the endpoint table.
- [src/client/Usage.tsx](../src/client/Usage.tsx) owns the toggle and panel. [src/client/styles.ts](../src/client/styles.ts) adds the panel and chart classes. [src/client/locales.ts](../src/client/locales.ts) adds the copy in English and Chinese.
- Token capture taps the chunk loop in [src/providers/replay.ts](../src/providers/replay.ts), which already sees every account-scoped stream. No new provider call.
- The columns are flex boxes like the meters. No chart dependency, and the client bundle gains no new runtime import.

## Decisions

1. **Representation: A, History inside the provider block.** B is more chart room but adds a second selection model and sits below the fold. C is too little. A keeps the page's provider-first order and makes the account and window explicit.
2. **Clear scope: the selected account.** The panel shows one account, so its Clear should remove what the user is looking at. Clearing every account from a per-account panel would surprise. The clear rewrites the day files, which is a small, bounded operation.
3. **Retention: fixed 30 days.** A configurable period adds a schema field and a control for little value. The panel names the window and has Clear.
4. **Week metric: quota points consumed per local day.** It is the only metric that compares like with like across resets. A peak comparison would reward a single heavy day and ignore steady burn. The 7 complete days before today avoid a partial-day bias.
5. **Cache share: in this feature, as the last slice.** The user asked for it, and the translators already produce the token counts. It ships after the quota chart so the chart can be reviewed without waiting on a second data store.

## Risks

- **File growth.** The 5-minute floor and the unscoped-window filter bound each account to about 288 lines per day, roughly 1 MB per 30 days. Checked by a test that simulates 30 days at the floor and asserts the line count and point cap.
- **Account hash stability.** `accountKeyOf` is stable for current sessions. A legacy session keyed by the refresh-token hash can split after a re-login, so that account starts a new history. Accepted; the alternative is storing raw account keys.
- **Partial or corrupt lines.** A crash can leave a partial last line. The reader skips it and reads the rest. Checked by a test with a truncated line between two valid ones.
- **History read cost.** A 30-day read parses about 9,000 lines. Checked manually in the live GUI after a month of data, and covered by a query test on a synthetic 30-day store.
- **Gaps while DSH is closed.** A bucket with no sample draws no column, so a gap is an empty slot. The chart is a trend, not a measurement log. The live current bucket and the axis keep that clear.
- **Missing token data.** Providers that emit no usage chunk leave the cache line hidden, never a false zero. Checked by a fake stream with no usage chunk.
- **Privacy.** Hashed account identity, no emails or keys, files at 0600. Checked by reading a written file and asserting it contains no account key, email, token, or API key.

## Done when

- [x] `pnpm build` and `pnpm test` pass. Rules 1 to 5 and 7 to 10 and 12 to 13 are tested in `test/usage/history.spec.ts`, rule 6 in `test/usage.spec.ts`, and rules 10 and 11 in `test/client/client.spec.ts`. Rules 14 and 15 are UI conditions covered by the live checks below.
- [x] A history read makes no provider request, checked with a fetcher that counts calls.
- [ ] On a fresh profile, the panel shows the empty state. After a few turns, it shows a chart whose end value matches the meter.
- [ ] 24h, 7d, and 30d re-read and redraw; the window and account selects work. The History button hides without an unscoped window, and a select appears only at two or more accounts or windows.
- [x] Clear removes the account's readings and token totals from disk. The empty state after a clear is part of the live check.
- [ ] The panel works in light and dark inside the 800×800 Settings dialog at 1440×900, and at a narrow width.
- [x] The day file is 0600 and contains no account key, email, token, or API key.

## Build order

1. Recorder, store, `history` route, and a minimal panel with one fixed 24h chart for the default window. This is the end-to-end slice.
2. Range, window, and account controls, with the read policy in rule 11.
3. Host-computed rate, average, peak, daily consumption, and week comparison, and their display.
4. Token capture and the cache line.
5. Clear, loading, empty, and error states, locales, narrow width, keyboard and screen reader checks.
6. Feature doc status, `docs/features/README.md`, and the README usage table.
