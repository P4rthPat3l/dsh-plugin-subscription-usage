---
doc_type: feature
feature_id: FEAT-006
title: Codex context window override in Models
status: active
implementation_status: shipped_unverified
owner: Parth Patel
created: 2026-11-16
last_updated: 2026-11-16
last_verified_commit: null
version: 0.1.0
tags:
  - dsh-plugin
  - subscriptions
  - codex
dependencies:
  - "@deepseek-ai/dsh-llm >= 0.2.2-rc.1"
  - "@deepseek-ai/dsh-client-ui-settings-models >= 0.2.2-rc.1"
related_features:
  - FEAT-001
---

# Codex context window override in Models

> A Codex model row shows its default context window and the ceiling the ChatGPT backend allows, and the user can raise the window up to that ceiling from the Manage panel instead of editing provider-settings.json.

## 1. Feature Snapshot

| Field | Details |
|---|---|
| Document status | Active |
| Implementation status | Shipped, GUI check pending |
| Owner | Parth Patel |
| Primary actor | DSH Web user signed in to a ChatGPT plan |
| Trigger | Opening Settings, Models, Manage, Models tab for the Codex provider |
| Outcome | The row shows "272K, up to 872K" and an override input; the saved value becomes the model's context window |
| Entry point | `settings.models.provider-card` Manage panel, Models tab |
| Data store | `~/.dsh/plugins/subscriptions/provider-settings.json`, field `providers.codex.contextWindows` |
| Related feature | [FEAT-001](FEAT-001-subscription-usage-in-models.md) |
| Last verified | Unit tests and server-rendered rows on 2026-11-16; no commit yet |

**Status legend.** **Current** is read in the code on 2026-11-16 in the uncommitted working tree. **Planned** is not implemented. **Inferred** is not directly verified. **Unknown** is unresolved.

## 2. Problem and Outcome

**Problem.** The Codex backend reports two windows per model: `context_window`, the default, and `max_context_window`, the ceiling allowed for overrides. The plugin resolves a model to `min(override, max)`, so the ceiling is already honored. Before this change, the Manage panel only showed the resolved number and nothing in the UI wrote the override. A user who wanted more than the default had to edit provider-settings.json by hand.

**Outcome.** The Models tab shows the default and the ceiling, and a small input lets the user pick a value up to the ceiling. Empty follows the default. A saved value applies to the next model resolution.

## 3. Scope

**Included**

- Shows `{default}K, up to {max}K` on Codex model rows that report both values.
- Adds a numeric context window input in thousands of tokens.
- Saves and clears the value through the existing `setProviderSettings` call.
- Clamps the value to the model ceiling before it is saved.
- English and Chinese copy.

**Excluded**

- Changing the default that the backend reports.
- Per-account context settings. The row uses one value per model.
- A picker or chat surface change. The resolved model info already carries the window.
- Context windows for providers other than Codex. The host rejects them.

## 6. User Journey

1. The user opens Settings, Models, then Manage on the ChatGPT (Codex) row.
2. The Models tab lists the models. A Codex model row now reads `gpt-6-astra 272K, up to 872K` with an empty input beside it.
3. The user types `872` and saves. The panel closes, the setting is written, and the next resolution of that model reports 872000.
4. The user reopens Manage. The input shows `872`.
5. The user clears the input and saves. The key is removed and the model resolves to the default 272000 again.

**Alternate paths**

| Trigger | Expected outcome |
|---|---|
| The user types a value above the ceiling | On blur and on save the value becomes the ceiling; the input shows the clamped number |
| The user types 0 or a non-numeric value | The override is cleared, not saved |
| The model has no reported ceiling | The row keeps the existing single-value note and shows no input |
| Two accounts report different ceilings | The row shows the lower ceiling; the adapter still clamps per account |
| Save fails | The panel stays open with the error and the stored setting is unchanged |

## 7. System Context

```mermaid
flowchart LR
    Backend[Codex models endpoint] --> Adapter[CodexAdapter]
    Adapter --> Resolve[resolveOwnModel]
    Settings[provider-settings.json] --> Resolve
    Resolve --> Session[Session model info]
    Manage[Manage Models tab] --> RPC[/subscriptions-auth.setProviderSettings/]
    RPC --> Settings
    Rows[/subscriptions-auth.providerSettings/] --> Manage
    Adapter --> Rows
```

The adapter is authoritative for the effective window. The Manage panel only reads the row metadata and writes a number into the existing settings document.

## 8. Control Flow

```mermaid
flowchart TD
    A[Model row render] --> B{default and max reported and max > default?}
    B -- No --> C[Existing note only]
    B -- Yes --> D[Note plus input]
    D --> E[User types K value]
    E --> F[Blur: parse, clamp, update draft]
    F --> G[Save]
    G --> H[Clamp every contextWindows entry to its model ceiling]
    H --> I[setProviderSettings]
    I --> J[Store writes provider-settings.json]
    J --> K[Next resolveModel uses min override max]
```

| Step | Status | Controlling component | Failure behavior |
|---|---|---|---|
| Row metadata | Current | `src/index.ts` `providerSettings` | Models without limits fall back to the resolved note |
| Resolve effective window | Current | `CodexAdapter.contextWindowFor` | Missing ceiling keeps the default |
| Row note and input | Current | `ProviderCard.tsx` `ModelRow` | Missing ceiling hides the input |
| Parse and clamp | Current | `src/client/model-context.ts` | Invalid input clears the override |
| Persist | Current | `ProviderSettingsStore.set` | Save error keeps the panel open |

## 9. Data Flow

`providerSettings` returns `defaultContextWindow` and `maxContextWindow` for each Codex model, computed as the minimum across the accounts whose catalog lists the model. The Manage panel reads those two fields, renders the note, and initializes the input from `settings.contextWindows[model]`.

On change, the panel updates the local draft. On blur and again on save, each K value becomes tokens, is clamped to the model ceiling, and is written to `contextWindows`. An empty field deletes the key. The existing `setProviderSettings` call persists the whole preferences document, so no new endpoint or schema is needed.

**Sensitive data.** The override is a token count. No credentials, prompts, or usage data move. provider-settings.json stays mode 0600.

## 11. Implementation Map

| Layer | Responsibility | Path | Status |
|---|---|---|---|
| Host payload | Rows carry default and max context windows | `src/index.ts` | Current |
| Host resolve | Effective window is `min(override, max)` | `src/providers/codex.ts` | Current |
| Client row type | Declare `defaultContextWindow` and `maxContextWindow` | `src/client/rpc.ts` | Current |
| Client helper | Format K, parse, clamp, clamp a settings copy | `src/client/model-context.ts` | Current |
| Client row | Note and override input | `src/client/ProviderCard.tsx` | Current |
| Client locales | English and Chinese copy | `src/client/locales.ts` | Current |
| Client styles | Compact numeric input | `src/client/styles.ts` | Current |
| Tests | Helper, rendered row, and RPC coverage | `test/client/context-override.spec.ts`, `test/provider-settings-rpc.spec.ts` | Current |

## 14. Business Rules

| ID | Status | Rule | Enforcement point | Test reference |
|---|---|---|---|---|
| BR-001 | Current | The row shows the backend default and ceiling, not the resolved value; the input shows the override | `ProviderCard.tsx` | AC-001 |
| BR-002 | Current | An empty input removes `contextWindows[model]` | `ProviderCard.tsx` save | AC-003 |
| BR-003 | Current | Values are integer thousands of tokens; a value above the ceiling is clamped to the ceiling on blur and on save | `model-context.ts` | AC-004 |
| BR-004 | Current | 0, negative, and non-numeric input clears the override and is never sent | `model-context.ts` | AC-005 |
| BR-005 | Current | The input appears only for Codex models whose ceiling is greater than the default | `ProviderCard.tsx` | AC-006 |
| BR-006 | Current | The adapter resolves the window as `min(override, max)`, per account | `CodexAdapter.contextWindowFor` | `test/models.spec.ts` |

## 15. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC-001 | A row with default 272000 and max 872000 shows "272K, up to 872K" and a context input whose placeholder is 272 and whose value is empty |
| AC-002 | Entering 872 and saving sends `contextWindows[model] = 872000`; reopening Manage shows 872; the host resolves the model to 872000 for the default account |
| AC-003 | Clearing the input and saving removes the model key; reopening shows empty; the host resolves 272000 |
| AC-004 | Entering 900 and saving stores 872000, not 900000; the input shows 872 after blur |
| AC-005 | Entering 0 or a non-numeric value clears the override; no invalid value reaches the host |
| AC-006 | A model without a reported ceiling, and every non-Codex model, shows the existing note and no input |
| AC-007 | With accounts whose ceilings are 872000 and 300000, the row shows 300K; a saved 872000 is clamped to 300000 on the 300K account and allowed on the 872K account when each serves a request |
| AC-008 | A failed save leaves the panel open with the error, and the stored preferences are unchanged |

Every criterion has an automated test except AC-008, whose save-failure path is the panel's existing error handling and is checked manually in the GUI.

## 17. Security and Privacy

| ID | Requirement | Enforcement |
|---|---|---|
| SEC-001 | The override is a local integer and never includes credentials or conversation data | `setProviderSettings` payload |
| SEC-002 | No new network destination | The UI reads the existing `providerSettings` payload and writes the existing settings store |

## 20. Testing

| Type | Coverage | Path |
|---|---|---|
| Unit | `contextLimits` accepts only a ceiling above the default; `parseContextOverride` handles K, empty, 0, and values above the cap; `clampContextWindows` clamps only known models | `test/client/context-override.spec.ts` |
| Unit | `providerSettings` rows carry both windows, and a saved override is returned in `settings.contextWindows` | `test/provider-settings-rpc.spec.ts` |
| Rendered | The row's note, placeholder, max, and saved value | `test/client/context-override.spec.ts` |
| Existing | Adapter resolves `min(override, max)` per account | `test/models.spec.ts` |
| Manual | Install the build in the web profile, set 872K, start a new session, confirm the context meter uses 872K | Owner check |

```bash
pnpm build
pnpm test
```

On 2026-11-16, `pnpm build` passed and `pnpm test` passed 777 tests. The GUI check is still pending.

## 24. Implementation Plan

Implemented in the working tree on 2026-11-16; no commit yet.

### Phase 1: data shape and helpers (done 2026-11-16)

- **Changes:** added the two fields to `ProviderModelRow`; added `src/client/model-context.ts` with `contextLimits`, `contextK`, `parseContextK`, `parseContextOverride`, `setContextWindow`, and `clampContextWindows`.
- **Validation:** `test/client/context-override.spec.ts` passes for AC-001, AC-003, AC-004, AC-005, AC-006, and AC-007.
- **Done when:** the helpers are pure and the client type matches the payload the host already sends.

### Phase 2: UI and save (done 2026-11-16)

- **Changes:** rendered the note and input in `ModelRow`; held the draft in `ManagePanel`; clamped on blur and save; added locale keys and the input style.
- **Validation:** the server-rendered row test checks the note, placeholder, max, and saved value; the RPC test checks persistence and clearing.
- **Done when:** AC-002, AC-003, AC-004, and AC-007 are covered by tests or a rendered check.

### Phase 3: documentation and manual check (documentation done; GUI check pending)

- **Changes:** Mode D update for this document and the FEAT-001 cross-reference.
- **Validation:** `pnpm build` and `pnpm test` pass; the owner loads the new build in the web profile and confirms the meter.
- **Done when:** the manual check passes or its risk is recorded.

## 26. Risks and Limitations

| ID | Risk | Impact | Mitigation |
|---|---|---|---|
| RISK-001 | A value at the ceiling may still fail or compact differently at request time | A long prompt fails | The existing error path reports it; clearing the override restores the default |
| RISK-002 | The web profile loads its own copy, so `pnpm build` does not update the GUI | The manual check sees old behavior | Reinstall into the profile before checking |
| RISK-003 | The row shows the minimum ceiling across accounts | One account's higher ceiling is not selectable | Keep the adapter's per-account clamp; note the limitation |
| RISK-004 | A larger window consumes plan quota faster | Shorter time between resets | The default stays one empty field away |

## 29. Decisions

| ID | Decision | Reason |
|---|---|---|
| DEC-001 | A numeric input in thousands of tokens, not a toggle | The stored setting is a token count and any value up to the ceiling is valid |
| DEC-002 | The note keeps showing the backend default and ceiling; the input shows the override | The note describes the plan; the input describes the choice |
| DEC-003 | Clamp on blur and again on save | A click on Save can land before the blur update is rendered |
| DEC-004 | Empty input deletes the key; values below the default are allowed | The setting already supports both and a smaller window can reduce quota use |

## 30. Changelog

| Date | Version | Change | Status | Author |
|---|---|---|---|---|
| 2026-11-16 | 0.1.0 | Plan for the Codex context window note and override | Planned | Parth Patel |
| 2026-11-16 | 0.1.0 | Implemented the row note, K input, save clamping, and the helper, rendered-row, and RPC tests | Current | Parth Patel |
