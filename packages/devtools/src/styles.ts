// Inline styles for the devtools overlays. A package built with plain `tsc` has no CSS loader, so
// the stylesheets travel as string constants and are injected once into `document.head` (idempotent
// by id) the first time an overlay connects. This keeps the package self-contained — a consumer
// enables the tools with one call and needs no CSS build step. Dev-only, so the injected `<style>`
// never reaches a production bundle.
//
// The overlays render into the light DOM (no shadow root), so a single global `<style>` styles
// them. The tokens of `@statebloom/ui` (`--sb-surface`, …) are read with literal fallbacks, so the
// overlays are legible on a page without `tokens.css` and follow its theme on a page with it.
// `check:design-tokens` fails on a property that nothing here defines: a page could own that name. `--z-index-dev` has a very high literal
// fallback so a standalone adopter's overlays still float above app UI.

/**
 * The page's CSP nonce, if it publishes one: a `<meta property="csp-nonce" nonce="…">` (the
 * convention Vite's `html.cspNonce` writes), a `<meta name="csp-nonce" content="…">`, or the nonce of
 * any `<script>`/`<style>` already in the document. Without it a `style-src` that omits
 * `'unsafe-inline'` blocks the injected `<style>` and the overlays render unstyled. Read through the
 * `nonce` property first because browsers blank the content attribute once the element is parsed.
 */
function pageNonce(): string | null {
  const nonceOf = (el: Element | null): string | null =>
    el === null ? null : (el as HTMLElement).nonce || el.getAttribute('nonce') || null;
  return (
    nonceOf(document.querySelector('meta[property="csp-nonce"]')) ??
    document.querySelector('meta[name="csp-nonce"]')?.getAttribute('content') ??
    nonceOf(document.querySelector('script[nonce], style[nonce]'))
  );
}

/** Inject `css` into `document.head` under a stable id, at most once per document. */
function ensureStyleInjected(id: string, css: string): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  const nonce = pageNonce();
  if (nonce) style.setAttribute('nonce', nonce);
  style.textContent = css;
  document.head.append(style);
}

const INSPECTOR_CSS = `
.sb-inspector {
  position: fixed;
  right: 1rem;
  bottom: 1rem;
  z-index: var(--z-index-dev, 2147483000);
  width: min(40rem, calc(100vw - 2rem));
  max-height: min(32rem, calc(100dvh - 2rem));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sb-border, #55555c);
  border-radius: 8px;
  background: var(--sb-surface, #1b1b1f);
  color: var(--sb-app-fg, #eee);
  font: 12px/1.4 ui-monospace, monospace;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}
.sb-inspector__tabs {
  display: flex;
  gap: 0;
  border-bottom: 1px solid var(--sb-border, #55555c);
}
.sb-inspector__tab {
  padding: 6px 12px;
  background: transparent;
  border: 0;
  color: inherit;
  cursor: pointer;
}
.sb-inspector__tab[aria-selected='true'] {
  background: var(--sb-surface-muted, #2a2a30);
  font-weight: 600;
}
@media (forced-colors: active) {
  /* Backgrounds are replaced, so the selected tab needs a border. Its padding gives up the 1px the
     border takes, so the tab keeps its size. The outline stays free for the focus indicator. */
  .sb-inspector__tab[aria-selected='true'] {
    border: 1px solid CanvasText;
    padding: 5px 11px;
  }
}
.sb-inspector__body {
  overflow: auto;
  padding: 8px;
}
.sb-inspector__row {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 2px 0;
}
.sb-inspector__status {
  text-transform: uppercase;
  font-size: 10px;
  opacity: 0.8;
}
.sb-inspector__filters {
  display: flex;
  gap: 6px;
  margin-bottom: 6px;
}
.sb-inspector__table {
  border-collapse: collapse;
  width: 100%;
}
.sb-inspector__table th,
.sb-inspector__table td {
  padding: 2px 6px;
  text-align: right;
}
.sb-inspector__table th:first-child {
  text-align: left;
}
.sb-inspector__caption {
  margin: 6px 0 0;
  font-size: 11px;
  opacity: 0.7;
}
.sb-inspector__label {
  margin: 0;
  padding: 4px 8px;
  font-weight: 600;
  font-size: 11px;
  opacity: 0.85;
  border-bottom: 1px solid var(--sb-border, #55555c);
}
`;

const RENDER_HUD_CSS = `
.sb-render-hud {
  position: fixed;
  left: 1rem;
  bottom: 1rem;
  z-index: var(--z-index-dev, 2147483000);
  width: min(36rem, calc(100vw - 2rem));
  max-height: min(24rem, calc(100dvh - 2rem));
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--sb-border, #55555c);
  border-radius: 8px;
  background: var(--sb-surface, #1b1b1f);
  color: var(--sb-app-fg, #eee);
  font: 12px/1.4 ui-monospace, monospace;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}
.sb-render-hud__title {
  font-weight: 600;
  margin-bottom: 6px;
  opacity: 0.9;
}
.sb-render-hud__measures {
  margin: 0 0 8px;
}
.sb-render-hud__measures > div {
  display: flex;
  flex-wrap: wrap;
  gap: 0 10px;
  padding: 2px 0;
}
.sb-render-hud__measures dt {
  flex: 0 0 100%;
  font-weight: 500;
  opacity: 0.6;
  text-transform: uppercase;
  font-size: 10px;
}
.sb-render-hud__measures dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.sb-render-hud__none {
  opacity: 0.7;
}
.sb-render-hud__empty {
  margin: 0;
  opacity: 0.7;
}
.sb-render-hud__table {
  border-collapse: collapse;
  width: 100%;
}
.sb-render-hud__table th {
  text-align: right;
  font-weight: 500;
  opacity: 0.6;
  text-transform: uppercase;
  font-size: 10px;
  padding: 2px 6px;
}
.sb-render-hud__table th:first-child,
.sb-render-hud__table th:last-child {
  text-align: left;
}
.sb-render-hud__table td {
  padding: 2px 6px;
}
.sb-render-hud__name {
  text-align: left;
}
.sb-render-hud__num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
`;

const TIME_TRAVEL_CSS = `
.sb-time-travel-panel {
  position: fixed;
  right: 1rem;
  top: 1rem;
  z-index: var(--z-index-dev, 2147483000);
  width: min(34rem, calc(100vw - 2rem));
  max-height: min(30rem, calc(100dvh - 2rem));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sb-border, #55555c);
  border-radius: 8px;
  background: var(--sb-surface, #1b1b1f);
  color: var(--sb-app-fg, #eee);
  font: 12px/1.4 ui-monospace, monospace;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}
.sb-time-travel-panel__header {
  padding: 8px 10px;
  border-bottom: 1px solid var(--sb-border, #55555c);
}
.sb-time-travel-panel__title {
  font-weight: 600;
  margin: 0 0 6px;
}
.sb-time-travel-panel__slider {
  display: block;
  width: 100%;
  height: 18px;
  border-radius: 4px;
  background: var(--sb-surface-muted, #2a2a30);
  outline-offset: 2px;
  position: relative;
}
.sb-time-travel-panel__thumb {
  position: absolute;
  top: 2px;
  bottom: 2px;
  width: 8px;
  border-radius: 3px;
  background: var(--sb-app-fg, #eee);
  transform: translateX(-50%);
}
@media (forced-colors: active) {
  /* Backgrounds are replaced: a border draws the track (the outline stays free for focus). */
  .sb-time-travel-panel__slider {
    box-sizing: border-box;
    border: 1px solid CanvasText;
  }
  .sb-time-travel-panel__thumb {
    background: Highlight;
  }
}
.sb-time-travel-panel__body {
  overflow: auto;
  padding: 8px 10px;
}
.sb-time-travel-panel__row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  padding: 2px 0;
}
.sb-time-travel-panel__status {
  text-transform: uppercase;
  font-size: 10px;
  opacity: 0.8;
}
.sb-time-travel-panel__value {
  font-variant-numeric: tabular-nums;
  opacity: 0.9;
}
.sb-time-travel-panel__diff {
  color: var(--sb-warning-soft-text, #f90);
}
.sb-time-travel-panel__notice {
  margin: 0 0 6px;
  padding: 4px 6px;
  background: var(--sb-warning-soft, #3a2a00);
  border-left: 3px solid var(--sb-warning-soft-text, #f90);
  font-size: 11px;
}
.sb-time-travel-panel__section-title {
  font-weight: 600;
  margin: 8px 0 4px;
  opacity: 0.8;
}
`;

const SIGNAL_GRAPH_CSS = `
.sb-signal-graph-panel {
  position: fixed;
  left: 1rem;
  top: 1rem;
  z-index: var(--z-index-dev, 2147483000);
  width: min(30rem, calc(100vw - 2rem));
  max-height: min(30rem, calc(100dvh - 2rem));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sb-border, #55555c);
  border-radius: 8px;
  background: var(--sb-surface, #1b1b1f);
  color: var(--sb-app-fg, #eee);
  font: 12px/1.4 ui-monospace, monospace;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}
.sb-signal-graph-panel__header {
  padding: 8px 10px;
  border-bottom: 1px solid var(--sb-border, #55555c);
}
.sb-signal-graph-panel__title {
  font-weight: 600;
  margin: 0 0 6px;
}
.sb-signal-graph-panel__controls {
  display: flex;
  gap: 8px;
  align-items: center;
}
.sb-signal-graph-panel__controls select {
  max-width: 18rem;
}
.sb-signal-graph-panel__body {
  overflow: auto;
  padding: 8px 10px;
}
.sb-signal-graph-panel__node {
  margin: 0 0 6px;
  font-weight: 600;
  outline-offset: 2px;
}
.sb-signal-graph-panel__kind {
  text-transform: uppercase;
  font-size: 10px;
  font-weight: 400;
  opacity: 0.8;
}
.sb-signal-graph-panel__facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 2px 10px;
  margin: 0 0 4px;
}
.sb-signal-graph-panel__facts dt {
  opacity: 0.7;
}
.sb-signal-graph-panel__facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.sb-signal-graph-panel__section-title {
  font-weight: 600;
  margin: 8px 0 4px;
  opacity: 0.8;
}
.sb-signal-graph-panel__body ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.sb-signal-graph-panel__row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  padding: 2px 0;
}
.sb-signal-graph-panel__none,
.sb-signal-graph-panel__empty {
  margin: 0;
  opacity: 0.7;
}
`;

/** Injects the inspector overlay stylesheet once. Called from `InspectorElement.connectedCallback`. */
export function ensureInspectorStyles(): void {
  ensureStyleInjected('sb-devtools-inspector-styles', INSPECTOR_CSS);
}

/** Injects the render-HUD overlay stylesheet once. Called from `RenderHudElement.connectedCallback`. */
export function ensureRenderHudStyles(): void {
  ensureStyleInjected('sb-devtools-render-hud-styles', RENDER_HUD_CSS);
}

/** Injects the time-travel panel stylesheet once. Called from `TimeTravelPanelElement.connectedCallback`. */
export function ensureTimeTravelStyles(): void {
  ensureStyleInjected('sb-devtools-time-travel-styles', TIME_TRAVEL_CSS);
}

/** Injects the signal-graph panel stylesheet once. Called from `SignalGraphPanelElement.connectedCallback`. */
export function ensureSignalGraphStyles(): void {
  ensureStyleInjected('sb-devtools-signal-graph-styles', SIGNAL_GRAPH_CSS);
}
