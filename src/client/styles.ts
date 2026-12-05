/**
 * One stylesheet for every surface, prefixed `dsm-`, colored only through
 * `--dsw-alias-*` tokens. Card and button values copy the Models page
 * (`dsh-client-ui-settings-models` 0.2.2-rc.1); meters follow
 * design/usage-draft.html v3.
 */
export const css = `
.dsm-sub { display: flex; flex-direction: column; gap: 8px; min-width: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsm-sub .dsm-card-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.dsm-num, .dsm-w, .dsm-mini, .dsm-fresh { font-variant-numeric: tabular-nums; }

.dsm-btn { box-sizing: border-box; height: 28px; padding: 0 10px; border-radius: var(--dsw-radius-sm); font: inherit; font-size: 12px; line-height: 18px;
  cursor: pointer; border: .5px solid transparent; background: transparent; color: var(--dsw-alias-label-primary);
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, .5px) var(--dsh-button-outline-color, var(--dsw-alias-border-l3));
  display: inline-flex; align-items: center; justify-content: center; gap: 4px; white-space: nowrap; }
@media (hover: hover) { .dsm-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
.dsm-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }
.dsm-btn:disabled { cursor: not-allowed; opacity: .4; }
.dsm-btn:focus-visible, .dsm-fold:focus-visible, .dsm-chip:focus-visible, .dsm-gauge:focus-visible, .dsm-select:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsm-seg button:focus-visible, .dsm-tab:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: -2px; }
.dsm-btn.dsm-primary { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base));
  border-color: transparent; box-shadow: none; }
@media (hover: hover) { .dsm-btn.dsm-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-label-primary)); } }
.dsm-btn.dsm-ghost { border-color: transparent; box-shadow: none; color: var(--dsw-alias-label-secondary); }
.dsm-btn.dsm-danger { border-color: transparent; box-shadow: none; color: var(--dsw-alias-state-error-primary); }
.dsm-btn.dsm-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger, var(--dsw-alias-interactive-bg-hover)); }
.dsm-btn.dsm-icon { width: 28px; padding: 0; justify-content: center; border-color: transparent; box-shadow: none; color: var(--dsw-alias-label-secondary); }
.dsm-btn.dsm-icon.dsm-sm { width: 24px; height: 24px; }
.dsm-spinning svg { animation: dsm-spin .7s linear infinite; }
.dsm-btn.dsm-cooling { opacity: .5; cursor: default; }
.dsm-btn.dsm-cooling:hover { background: transparent; }
@keyframes dsm-spin { to { transform: rotate(360deg); } }

.dsm-acct { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsm-acct-head { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--dsw-alias-label-secondary); }
.dsm-acct-name { color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.dsm-tag { flex: none; font-size: 11px; line-height: 17px; font-weight: 500; padding: 1px 8px; border-radius: 999px; border: .5px solid var(--dsw-alias-border-l4); color: var(--dsw-alias-label-tertiary); }
.dsm-glyph { display: inline-flex; flex: none; color: var(--dsw-alias-label-tertiary); }
.dsm-glyph.dsm-star { color: var(--dsw-alias-state-warn-primary); }
.dsm-glyph.dsm-live { color: var(--dsw-alias-state-business-primary); }
.dsm-fresh { margin-left: auto; display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; flex: none; }
.dsm-fresh.dsm-stale { color: var(--dsw-alias-state-warn-primary); }
.dsm-live-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); }

/* Fixed label, value and time columns, so bars line up across accounts and providers. */
.dsm-wins { display: grid; grid-template-columns: fit-content(132px) minmax(48px, 1fr) 40px 92px; column-gap: 12px; row-gap: 6px; align-items: center; }
.dsm-w { display: contents; font-size: 12px; line-height: 18px; }
.dsm-wl { color: var(--dsw-alias-label-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; line-height: 18px; }
.dsm-wv { text-align: right; font-weight: 600; font-size: 13px; line-height: 18px; color: var(--dsw-alias-label-primary); }
.dsm-wt { text-align: right; color: var(--dsw-alias-label-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12px; line-height: 18px; }
.dsm-w.dsm-tight .dsm-wv, .dsm-w.dsm-tight .dsm-wt { color: var(--dsw-alias-state-warn-primary); }
.dsm-w.dsm-over .dsm-wv, .dsm-w.dsm-over .dsm-wt, .dsm-w.dsm-out .dsm-wv, .dsm-w.dsm-out .dsm-wt { color: var(--dsw-alias-state-error-primary); }

.dsm-bar { position: relative; display: block; border-radius: 3px; background: color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent); color: var(--dsw-alias-state-success-primary); }
.dsm-fill { position: absolute; top: 0; bottom: 0; left: 0; border-radius: inherit; background: currentColor; transition: width .5s cubic-bezier(.16, 1, .3, 1); }
.dsm-bar.dsm-tight { color: var(--dsw-alias-state-warn-primary); }
.dsm-bar.dsm-over, .dsm-bar.dsm-out { color: var(--dsw-alias-state-error-primary); }
.dsm-bar.dsm-unknown .dsm-fill { display: none; }

.dsm-minis { display: inline-flex; gap: 14px; flex: none; }
.dsm-mini { display: inline-grid; grid-template-columns: auto 32px 34px; align-items: center; gap: 5px; font-size: 11px; line-height: 16px; }
.dsm-mini i { font-style: normal; color: var(--dsw-alias-label-tertiary); max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsm-mini b { font-weight: 500; text-align: right; color: var(--dsw-alias-label-primary); font-size: 12px; white-space: nowrap; }
.dsm-mini.dsm-tight b { color: var(--dsw-alias-state-warn-primary); }
.dsm-mini.dsm-over b, .dsm-mini.dsm-out b { color: var(--dsw-alias-state-error-primary); }

.dsm-fold { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 0 6px 0 2px;
  border: 0; background: none; text-align: left; cursor: pointer; border-radius: var(--dsw-radius-md); font: inherit; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsm-fold:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsm-fold .dsm-chev { color: var(--dsw-alias-label-tertiary); transition: transform .2s cubic-bezier(.16, 1, .3, 1); }
.dsm-fold[aria-expanded="true"] .dsm-chev { transform: rotate(90deg); }
.dsm-fold-name { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dsm-fold-name > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsm-fold-body { display: flex; flex-direction: column; gap: 8px; padding: 2px 0 4px 24px; min-width: 0; }

.dsm-foot { display: flex; align-items: center; gap: 6px; }
.dsm-muted { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; margin: 0; display: inline-flex; align-items: center; gap: 6px; }
.dsm-alert { display: flex; gap: 8px; align-items: center; padding: 6px 6px 6px 10px; border-radius: var(--dsw-radius-lg);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.dsm-alert > svg { color: var(--dsw-alias-state-error-primary); }
.dsm-alert .dsm-btn { margin-left: auto; }

.dsm-panel { border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-2)); padding: 2px 12px 12px; display: flex; flex-direction: column; gap: 8px; }
.dsm-tabs { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 2px; padding: 2px; border-radius: calc(var(--dsw-radius-md) + 2px); background: var(--dsw-alias-interactive-bg-hover); margin: 0 0 4px; }
.dsm-tab { box-sizing: border-box; height: 30px; border: 0; border-radius: var(--dsw-radius-md); background: transparent; padding: 0 12px; font: inherit; font-size: 14px; line-height: 20px;
  color: var(--dsw-alias-label-secondary); cursor: pointer; transition: color 180ms ease; }
@media (hover: hover) { .dsm-tab:hover:not(:disabled) { color: var(--dsw-alias-label-primary); } }
.dsm-tab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font-weight: 500; box-shadow: inset 0 0 0 .5px var(--dsw-alias-border-l3); }
.dsm-tab:disabled { opacity: .4; cursor: default; }
.dsm-tabpanel { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dsm-row { display: flex; align-items: center; gap: 10px; min-height: 36px; font-size: 13px; }
.dsm-row + .dsm-row { border-top: .5px solid var(--dsw-alias-border-l1); }
.dsm-grow { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; }
.dsm-grow > .dsm-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.dsm-note { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.dsm-list { max-height: 280px; overflow-y: auto; }
.dsm-switch { box-sizing: border-box; width: 36px; height: 20px; border-radius: 999px; background: var(--dsw-alias-border-l3); border: 0; position: relative; cursor: pointer; flex: 0 0 auto; padding: 2px; }
.dsm-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-label-primary-foreground); transition: transform 120ms ease; }
.dsm-switch[aria-checked="false"]::after { background: var(--dsw-alias-switch-thumb); }
.dsm-switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); }
.dsm-switch[aria-checked="true"]::after { transform: translateX(16px); }
.dsm-switch:disabled { cursor: default; opacity: .5; }
.dsm-switch:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsm-input { box-sizing: border-box; height: 32px; width: 100%; border-radius: var(--dsw-radius-md); border: .5px solid var(--dsw-alias-border-l4);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); padding: 0 8px; font: inherit; font-size: 14px; line-height: 22px; }
.dsm-input::placeholder { color: var(--dsw-alias-label-dimmed); }
.dsm-input:focus-visible, .dsm-ctx-input:focus-visible { border-color: var(--dsw-alias-state-business-primary); outline: none; }
.dsm-select { box-sizing: border-box; height: 28px; border-radius: var(--dsw-radius-sm); border: .5px solid var(--dsw-alias-border-l4); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; padding: 0 6px; max-width: 160px; }
.dsm-ctx { display: inline-flex; align-items: center; gap: 3px; flex: none; }
.dsm-ctx-input { box-sizing: border-box; width: 60px; height: 28px; border-radius: var(--dsw-radius-sm); border: .5px solid var(--dsw-alias-border-l4);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; padding: 0 6px; text-align: right;
  -moz-appearance: textfield; appearance: textfield; }
.dsm-ctx-input::-webkit-outer-spin-button, .dsm-ctx-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.dsm-panel-foot { display: flex; justify-content: flex-end; align-items: center; gap: 8px; padding-top: 4px; }
.dsm-panel-foot .dsm-card-error { margin-right: auto; }
.dsm-seg { display: inline-grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 4px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-interactive-bg-hover); gap: 2px; flex: none; }
.dsm-seg button { box-sizing: border-box; border: 0; background: transparent; height: 28px; padding: 0 16px; border-radius: var(--dsw-radius-sm); font: inherit; font-size: 13px; line-height: 20px; font-weight: 500;
  color: var(--dsw-alias-label-secondary); cursor: pointer; white-space: nowrap; transition: color 120ms ease; }
@media (hover: hover) { .dsm-seg button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); } }
.dsm-seg button[aria-pressed="true"] { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-elevation-soft); }
.dsm-seg button:disabled { opacity: .4; cursor: default; }
.dsm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.dsm-chip { box-sizing: border-box; height: 24px; padding: 0 8px; border-radius: 999px; border: 0; background: var(--dsw-alias-bg-layer-2); font: inherit; font-size: 12px; line-height: 18px;
  cursor: pointer; display: inline-flex; align-items: center; gap: 4px; color: var(--dsw-alias-label-secondary); }
@media (hover: hover) { .dsm-chip:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
.dsm-chip[aria-pressed="true"] { background: var(--dsw-alias-button-ghost-active-fill); color: var(--dsw-alias-label-primary); box-shadow: inset 0 0 0 1px var(--dsw-alias-button-ghost-active-border); }
.dsm-chip:disabled { opacity: .4; cursor: default; }

.dsm-signin { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-2)); }
.dsm-steps { display: flex; gap: 16px; margin: 0; padding: 0; list-style: none; font-size: 12px; flex-wrap: wrap; }
.dsm-steps li { display: inline-flex; gap: 6px; align-items: center; color: var(--dsw-alias-label-tertiary); }
.dsm-steps li[data-s="done"] { color: var(--dsw-alias-state-success-primary); }
.dsm-steps li[data-s="now"] { color: var(--dsw-alias-label-primary); }
.dsm-spin { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid var(--dsw-alias-border-l3); border-top-color: currentColor; animation: dsm-spin .8s linear infinite; flex: none; box-sizing: border-box; }
.dsm-code { font: 600 20px/28px var(--dsw-font-family-mono, ui-monospace, Menlo, monospace); letter-spacing: .12em; padding: 4px 12px; border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1); border: .5px solid var(--dsw-alias-border-l2); }
.dsm-fallback summary { cursor: pointer; color: var(--dsw-alias-label-tertiary); font-size: 12px; list-style: none; display: inline-flex; gap: 4px; align-items: center; }
.dsm-fallback summary::-webkit-details-marker { display: none; }
.dsm-fallback[open] summary { margin-bottom: 6px; }

.dsm-footer-block { margin-top: 18px; padding-top: 14px; border-top: .5px solid var(--dsw-alias-border-l2); display: flex; flex-direction: column; max-width: 720px; }
.dsm-add { display: flex; flex-direction: column; gap: 8px; }
.dsm-add-options { display: flex; flex-wrap: wrap; gap: 6px; }
.dsm-footer-block h3 { margin: 0 0 4px; font-size: 14px; font-weight: 500; line-height: 22px; color: var(--dsw-alias-label-primary); }
.dsm-footer-block .dsm-row { min-height: 40px; color: var(--dsw-alias-label-primary); }

.dsm-gauge-slot { position: relative; display: inline-flex; min-width: 0; }
.dsm-gauge { display: inline-flex; align-items: center; gap: 10px; height: 24px; padding: 0 8px; border-radius: 12px; border: 0; background: transparent; cursor: pointer;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; min-width: 0; }
.dsm-gauge:hover, .dsm-gauge[aria-expanded="true"] { background: var(--dsw-alias-interactive-bg-hover); }
/* A crowded dock row narrows the meters instead of wrapping the name; the gauge drops a window in JS first. */
.dsm-gp { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.dsm-gp + .dsm-gp { padding-left: 10px; border-left: .5px solid var(--dsw-alias-border-l3); }
.dsm-gp-name { color: var(--dsw-alias-label-primary); flex: none; white-space: nowrap; }
.dsm-gp .dsm-minis { gap: 10px; flex: 0 1 auto; min-width: 0; }
.dsm-gp .dsm-mini { grid-template-columns: auto minmax(0px, 26px) auto; min-width: 0; }
.dsm-gauge-ghost { position: absolute; top: 0; left: 0; width: max-content; max-width: none; visibility: hidden; pointer-events: none; }

.dsm-pop { position: fixed; z-index: 1100; width: 420px; max-width: calc(100vw - 20px); box-sizing: border-box; background: var(--dsw-menu-surface-fill, var(--dsw-specific-menu, var(--dsw-alias-bg-overlay)));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none); border-radius: var(--dsw-radius-lg); box-shadow: var(--dsw-elevation-prominent, var(--dsw-elevation-panel, 0 12px 32px #0006));
  border: 0; padding: 4px; display: flex; flex-direction: column; color: var(--dsw-alias-label-primary);
  text-align: left; font-size: 13px; line-height: 20px; max-height: min(560px, calc(100vh - 24px)); overflow: hidden auto; }
.dsm-pop:focus { outline: none; }
.dsm-pop-head { display: flex; align-items: center; gap: 2px; padding: 2px 2px 6px 8px; }
.dsm-pop-head b { font-weight: 600; font-size: 13px; margin-right: auto; }
.dsm-psec { border-top: .5px solid var(--dsw-alias-border-l2); padding: 4px 0; }
.dsm-psec-head { display: flex; align-items: center; gap: 2px; }
.dsm-psec-head .dsm-fold { flex: 1; }
.dsm-psec-name { color: var(--dsw-alias-label-primary); font-weight: 500; font-size: 13px; }
.dsm-psec .dsm-fold-body { padding: 0 8px 6px 26px; gap: 6px; }
.dsm-psec .dsm-fold-body .dsm-fold-body { padding: 4px 0 0; }
.dsm-psec .dsm-fold-body .dsm-fold { margin-left: -24px; width: calc(100% + 24px); }
.dsm-pacct { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dsm-pacct .dsm-acct-head { font-size: 12px; line-height: 18px; }

.dsm-reset { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsm-reset-row { display: flex; align-items: center; gap: 8px; min-height: 36px; border-top: .5px solid var(--dsw-alias-border-l1); }
.dsm-reset-label { flex: none; font-size: 12px; font-weight: 500; line-height: 18px; color: var(--dsw-alias-label-primary); }
.dsm-reset-row .dsm-tag, .dsm-reset-row .dsm-btn { flex: none; }
.dsm-reset-title { flex: none; font-size: 13px; font-weight: 500; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsm-reset-confirm { padding-top: 12px; }
.dsm-reset-warning { color: var(--dsw-alias-state-warn-primary); }
.dsm-reset-status { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dsm-reset-status.dsm-ok { color: var(--dsw-alias-state-success-primary); }
.dsm-reset-status.dsm-warn { color: var(--dsw-alias-state-warn-primary); }
.dsm-reset-status .dsm-note { color: var(--dsw-alias-label-tertiary); }
.dsm-reset-status > svg { flex: none; }
.dsm-usage .dsm-card-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.dsm-reset > .dsm-card-error { display: block; }
.dsm-others { padding-bottom: 0; }
.dsm-others .dsm-psec { border-top: 0; padding: 0 0 0 16px; }
.dsm-gauge > svg { color: var(--dsw-alias-label-secondary); }
.dsm-pin { color: var(--dsw-alias-label-tertiary); }
.dsm-pin[aria-pressed="true"] { color: var(--dsw-alias-label-primary); }

.dsm-notice { display: flex; gap: 8px; align-items: center; padding: 6px 6px 6px 12px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-overlay)); border-radius: var(--dsw-radius-lg); border: .5px solid var(--dsw-alias-border-l2);
  box-shadow: var(--dsw-elevation-panel, 0 12px 32px #0006); animation: dsm-drop .45s cubic-bezier(.16, 1, .3, 1); }
.dsm-notice > svg { color: var(--dsw-alias-state-warn-primary); }
.dsm-notice.dsm-err > svg { color: var(--dsw-alias-state-error-primary); }
.dsm-notice-host { position: fixed; top: 52px; right: 20px; z-index: 1000; max-width: calc(100vw - 40px); }
@keyframes dsm-drop { from { opacity: 0; transform: translateY(-8px); filter: blur(4px); } }

.dsh-subscription-speed button:hover:not(:disabled) { --dsh-subscription-speed-hover: var(--dsw-alias-interactive-bg-hover); }
.dsh-subscription-speed button:active:not(:disabled) { --dsh-subscription-speed-hover: var(--dsw-alias-interactive-bg-active); }
.dsh-subscription-speed button:disabled { opacity: .4; cursor: default; }
.dsh-subscription-speed button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }

/* History panel: the selected window over the selected range, under its meters. */
.dsm-history { margin-top: 8px; padding-top: 10px; }
.dsm-history-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.dsm-history-controls { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 6px; margin-left: auto; }
.dsm-history-title { font-size: 12px; font-weight: 600; line-height: 16px; color: var(--dsw-alias-label-primary); }
.dsm-history .dsm-note { display: block; margin-top: 1px; line-height: 15px; }
.dsm-history-state { display: flex; align-items: center; gap: 8px; /* chart row plus stats row, so the panel does not jump */ min-height: 89px; margin: 10px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dsm-history-stats { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; line-height: 17px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); }
.dsm-history-stats b { font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsm-history-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.dsm-history-cache { font-size: 12px; line-height: 17px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); }
.dsm-history-clear { flex: none; margin-left: auto; }
.dsm-chart-row { display: grid; grid-template-columns: 30px minmax(0, 1fr) 40px; column-gap: 8px; margin-top: 10px; }
.dsm-chart-label { padding-top: 14px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dsm-chart-value { font-size: 13px; font-weight: 600; line-height: 18px; text-align: right; color: var(--dsw-alias-label-primary); }
.dsm-chart { position: relative; display: flex; align-items: flex-end; gap: 4px; height: 48px; }
.dsm-chart::before, .dsm-chart::after { content: ""; position: absolute; left: 0; right: 0; border-top: .5px solid var(--dsw-alias-border-l2); }
.dsm-chart::before { top: 0; }
.dsm-chart::after { top: 50%; }
.dsm-chart-col { flex: 1; min-width: 0; height: 100%; display: flex; align-items: flex-end; }
.dsm-chart-col > i { display: block; width: 100%; min-height: 2px; border-radius: 2px 2px 0 0; background: var(--dsw-alias-label-tertiary); opacity: .55; }
.dsm-chart-col.dsm-calm > i { background: var(--dsw-alias-state-success-primary); opacity: 1; }
.dsm-chart-col.dsm-tight > i { background: var(--dsw-alias-state-warn-primary); opacity: 1; }
.dsm-chart-col.dsm-over > i, .dsm-chart-col.dsm-out > i { background: var(--dsw-alias-state-error-primary); opacity: 1; }
.dsm-chart-axis { display: flex; justify-content: space-between; margin-top: 3px; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-tertiary); }
.dsm-history-btn[aria-expanded="true"] { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }


/* Session warming: one header chip and its portal popover. */
.dsm-warm-chip { box-sizing: border-box; height: 24px; padding: 0 8px; border-radius: 8px; border: .5px solid var(--dsw-alias-border-l3);
  background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 18px;
  display: inline-flex; align-items: center; gap: 5px; cursor: pointer; white-space: nowrap; }
.dsm-warm-chip:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsm-warm-chip:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dsm-warm-flame { font-size: 10px; line-height: 1; color: var(--dsw-alias-label-tertiary); }
.dsm-warm-armed, .dsm-warm-warming { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
.dsm-warm-armed .dsm-warm-flame, .dsm-warm-warming .dsm-warm-flame { color: var(--dsw-alias-state-business-primary); }
.dsm-warm-miss { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-state-warn-primary); border-color: var(--dsw-alias-state-warn-primary); }
.dsm-warm-miss .dsm-warm-flame { color: var(--dsw-alias-state-warn-primary); }
.dsm-warm-paused, .dsm-warm-expired { color: var(--dsw-alias-label-tertiary); }
.dsm-warm-pop { position: fixed; z-index: 1100; width: 340px; max-width: calc(100vw - 16px); box-sizing: border-box;
  background: var(--dsw-menu-surface-fill, var(--dsw-specific-menu, var(--dsw-alias-bg-overlay)));
  border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); padding: 14px;
  box-shadow: var(--dsw-elevation-prominent, var(--dsw-elevation-panel, 0 12px 32px #0006));
  display: flex; flex-direction: column; gap: 10px; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; text-align: left; }
.dsm-warm-head { display: flex; align-items: center; gap: 8px; }
.dsm-warm-head b { font-size: 13px; font-weight: 600; margin-right: auto; }
.dsm-warm-close { border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; cursor: pointer; padding: 2px 4px; border-radius: 6px; }
.dsm-warm-close:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dsm-warm-context { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.dsm-warm-status { display: flex; flex-direction: column; gap: 3px; padding: 10px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.dsm-warm-status-title { color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 600; line-height: 17px; }
.dsm-warm-miss { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-state-warn-primary); }
.dsm-warm-miss .dsm-warm-status-title { color: var(--dsw-alias-state-warn-primary); }
.dsm-warm-reason { color: var(--dsw-alias-state-warn-primary); }
.dsm-warm-for { color: var(--dsw-alias-label-secondary); font-size: 11px; font-weight: 600; }
.dsm-warm-durations { display: flex; flex-wrap: wrap; gap: 6px; }
.dsm-warm-duration { height: 26px; padding: 0 9px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l3); background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap; }
.dsm-warm-duration:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsm-warm-duration[aria-pressed="true"] { background: var(--dsw-alias-button-ghost-active-fill); color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-button-ghost-active-border); font-weight: 600; }
.dsm-warm-duration:disabled { opacity: .4; cursor: default; }
.dsm-warm-custom { box-sizing: border-box; height: 30px; width: 100%; padding: 0 8px; border-radius: 7px; border: .5px solid var(--dsw-alias-border-l3);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; }
.dsm-warm-actions { display: flex; align-items: center; gap: 8px; }
.dsm-warm-primary { height: 36px; padding: 0 14px; border: 0; border-radius: 8px; background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary));
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base)); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.dsm-warm-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-label-primary)); }
.dsm-warm-primary:disabled { opacity: .4; cursor: default; }
.dsm-warm-stop { height: 36px; padding: 0 6px; border: 0; background: transparent; color: var(--dsw-alias-state-error-primary); font: inherit; font-size: 12px; cursor: pointer; }
.dsm-warm-stop:hover { text-decoration: underline; }
.dsm-warm-warning { padding: 8px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-state-warn-primary); font-size: 10px; line-height: 14px; }

@media (prefers-reduced-motion: reduce) { .dsm-sub *, .dsm-pop *, .dsm-notice, .dsm-fill { animation: none !important; transition: none !important; } }
@media (max-width: 640px) {
  .dsm-wins { column-gap: 8px; grid-template-columns: fit-content(96px) minmax(40px, 1fr) 36px 84px; }
  .dsm-minis { gap: 8px; } .dsm-mini { grid-template-columns: auto 22px 32px; } .dsm-mini i { max-width: 56px; }
  .dsm-gp-name { display: none; }
  .dsm-footer-block .dsm-row { flex-wrap: wrap; padding: 6px 0; }
  .dsm-chart-axis span:nth-child(2) { display: none; }
  .dsm-history-btn-label { display: none; }
}
`
