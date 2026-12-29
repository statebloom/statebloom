// Generic icon registry: a name-keyed SVG fragment registry, the `icon()` wrapper template, and
// `IconSize`/`iconClass` sizing. A consuming application registers its icon catalog via
// {@link registerIcons} at boot.
//
// Rules:
//   - The registry is module-level, not per application instance: an icon catalog is page-wide
//     boot-time configuration, like `configureTagPrefix` (see `define-element.ts`'s
//     "Multi-instance / multi-version").
// - Unregistered name: fail loud in dev/test, fail soft in production. Dev/test
//     throws, naming the icon. Production warns once per name and renders a blank `<svg>` with the
//     same size/viewBox/stroke/aria treatment as a real icon.
//   - Mode detection is `environment.ts`'s `isProductionEnvironment()`, read at call time so a test
//     can set and restore `NODE_ENV` around one `icon()` call. `environment.ts`'s header explains
//     the `process.env.NODE_ENV` read.
//
// Right-to-left (design_system_authoring.md §5j). An entry registered as `{ fragment, directional:
// true }` gets a `data-icon-directional` hook on the `<svg>` and an inner `<g>` that mirrors
// horizontally about the viewBox centre wherever that `<g>` is right-to-left by its `dir` ancestors:
//   - Mirror in CSS, per element. `icon()` is a template function and never reads a direction.
//   - Keyed on `[dir]` attribute ancestors, not `:dir()`, which a CSS minifier with an older target
//     rewrites into a `:lang()` list; and not Tailwind's `rtl:`, which ignores a `dir="ltr"` island.
//   - On the inner `<g>`, never the `<svg>`, so the caller's `class` transforms cannot overwrite the
//     mirror. A caller's own rotation stays physical: a disclosure chevron swaps
//     `ChevronRight`/`ChevronDown` by name rather than rotating.
//   - Mark only glyphs whose mirror image is the correct right-to-left glyph (arrows, chevrons);
//     never text, digits, clocks, checkmarks or brand marks.
//   - Known limits: RTL from `dir="auto"` or the CSS `direction` property does not mirror, nor does
//     a third nesting level (`rtl` inside `ltr` inside `rtl`).
//   - The mirror is two Tailwind utilities (`origin-center` and the `-scale-x-100` variant), shipped
//     the way every other runtime utility is.
//
// Design decisions and rejected alternatives: packages/view/DESIGN.md, `icon.ts`.
import { html, nothing, svg, type TemplateResult } from 'lit-html';
import { cx } from './cx.js';
import { UNREGISTERED_ICON } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { isProductionEnvironment } from './environment.js';

/**
 * Icon size scale. Each value is a Tailwind `size-*` utility resolving to `calc(var(--spacing) * n)`
 * (Tailwind v4), so every icon dimension is derived from the consumer's `--spacing` rhythm, never a
 * hardcoded px.
 */
export type IconSize = 'xs' | 'sm' | 'md' | 'lg';

// Kept private — consumers only need the resolved class string via `iconClass`.
const ICON_SIZES: Record<IconSize, string> = {
  xs: 'sb:size-3',
  sm: 'sb:size-4',
  md: 'sb:size-5',
  lg: 'sb:size-6',
};

/** Options for {@link icon} and {@link iconClass}: the accessible name, extra classes and size. */
export interface IconOptions {
  /**
   * Accessible name. When omitted (the default) the icon is `aria-hidden` decoration — correct when
   * it sits beside a visible text label. Provide a label ONLY for a standalone/icon-only control.
   */
  readonly ariaLabel?: string;
  /** Escape-hatch extra classes appended after the primitive's own (a plain join). */
  readonly class?: string;
  /** Spacing-token-derived size; defaults to `sm` (16px equivalent). */
  readonly size?: IconSize;
}

/**
 * Resolve the class string for an icon. `stroke-icon` sets `stroke-width: var(--sb-icon-stroke)` from
 * `@statebloom/ui`'s tokens; without that stylesheet it has no rule and the `<svg>`'s own
 * `stroke-width="2"` applies.
 */
export function iconClass(options: IconOptions = {}): string {
  const { size = 'sm', class: extra } = options;
  return cx(ICON_SIZES[size], 'sb:stroke-icon', extra);
}

/**
 * A catalog entry in its object form. The bare-fragment form (`` Name: svg`…` ``) is shorthand for
 * `{ fragment }` and stays the right form for a glyph with no inline direction.
 */
export interface IconDefinition {
  /**
   * The glyph points along the inline axis (a back/forward arrow, a drill-in chevron), so `icon()`
   * mirrors it horizontally wherever its directionality is right-to-left — `<html dir="rtl">`, any
   * RTL ancestor, live `dir` changes, and back to unmirrored inside a nested `dir="ltr"` island.
   * Mark an entry only when its mirror image is exactly the glyph an RTL reader expects (true of a
   * lucide arrow or chevron, whose left/right pair are exact reflections); see the module header.
   * Defaults to `false`.
   */
  readonly directional?: boolean;
  /** The icon's inner SVG fragment (no enclosing `<svg>`), authored with the `svg` tag. */
  readonly fragment: TemplateResult;
}

/** One `registerIcons()` catalog value: a bare fragment, or an {@link IconDefinition}. */
export type IconCatalogEntry = TemplateResult | IconDefinition;

interface RegisteredIcon {
  readonly directional: boolean;
  readonly fragment: TemplateResult;
}

// Module-level source of truth for the registered catalog (mirrors `currentTagPrefix` in
// define-element.ts). Catalog entries must be authored with this package's own `svg` tag (the
// SVG-namespaced sibling of `html`, exported from the root entry) so lit-html builds their nodes
// in the SVG namespace when interpolated into `icon()`'s wrapper below.
const iconCatalog = new Map<string, RegisteredIcon>();

/** Production fallback notices already emitted, so a name warns once rather than per render (an
 * unregistered icon inside a grid row would otherwise warn per row per re-render). */
const warnedMissingIcons = new Set<string>();

// The blank fallback's inner content — an empty svg-namespaced fragment (not `nothing`), so the
// production fallback path is built from the exact same "svg fragment interpolated into the
// wrapper" shape as every real, registered icon; it just happens to add no child nodes.
const EMPTY_ICON_FRAGMENT = svg``;

function isIconDefinition(entry: IconCatalogEntry): entry is IconDefinition {
  return 'fragment' in entry;
}

/**
 * Register a catalog of icons, keyed by name. Call once at boot with the application's full catalog.
 *
 * Each value is either a bare fragment or an {@link IconDefinition}:
 *
 * ```ts
 * registerIcons({
 *   Download: svg`<path d="…" />`,                                  // no inline direction
 *   ArrowLeft: { fragment: svg`<path d="…" />`, directional: true }, // mirrors under RTL
 * });
 * ```
 *
 * Merges into the existing registry: a later call adds or overrides individual entries rather than
 * replacing the whole catalog, so incremental registration (a base catalog plus an app-specific
 * extension, or a test fixture registering one extra icon) composes without callers needing to
 * re-supply everything already registered. A name registered twice keeps the last registration.
 */
export function registerIcons(catalog: Readonly<Record<string, IconCatalogEntry>>): void {
  for (const [name, entry] of Object.entries(catalog)) {
    iconCatalog.set(name, registered(entry));
  }
}

function registered(entry: IconCatalogEntry): RegisteredIcon {
  return isIconDefinition(entry)
    ? { directional: entry.directional === true, fragment: entry.fragment }
    : { directional: false, fragment: entry };
}

/**
 * The generic Icon wrapper primitive. Looks `name` up in the registered catalog and renders it into
 * a consistent, spacing-token-sized `<svg>`:
 *
 * ```ts
 * icon('Download');                        // 16px decorative icon beside a text label
 * icon('Trash2', { size: 'md' });          // a registered icon at 20px
 * icon('Users', { size: 'lg', ariaLabel: 'Members' }); // labelled standalone icon
 * ```
 *
 * Decorative by default (`aria-hidden`); pass `ariaLabel` to give it an accessible name
 * (`role="img"`). A `directional` entry mirrors under a right-to-left computed direction — see
 * {@link IconDefinition}. `name` not present in the registered catalog: throws in dev/test, warns and
 * renders a blank fallback in production — see the module header.
 */
export function icon(name: string, options: IconOptions = {}): TemplateResult {
  const entry = iconCatalog.get(name);
  if (entry === undefined) {
    if (!isProductionEnvironment()) {
      throw new Error(
        `[${UNREGISTERED_ICON.code}] icon(): "${name}" is not a registered icon name. It is not ` +
          'present in the currently registered catalog. Fix: register it via registerIcons() at ' +
          `boot, or correct the name. See: ${UNREGISTERED_ICON.url}.`
      );
    }
    if (!warnedMissingIcons.has(name)) {
      warnedMissingIcons.add(name);
      emitDiagnostic({
        code: UNREGISTERED_ICON.code,
        message:
          `icon(): "${name}" is not a registered icon name; rendering a blank fallback. ` +
          `Fix: register it via registerIcons() at boot, or correct the name. See: ${UNREGISTERED_ICON.url}.`,
        severity: 'warn',
      });
    }
  }
  return iconSvg(entry, options);
}

/**
 * {@link icon} for an element that has a glyph of its own: the host's catalog entry for `name`, or
 * `fallback` where the catalog has none when the element draws. Both are sized, hidden or labelled
 * and mirrored alike.
 */
export function iconWithFallback(
  name: string,
  fallback: IconCatalogEntry,
  options: IconOptions = {}
): TemplateResult {
  return iconSvg(iconCatalog.get(name) ?? registered(fallback), options);
}

function iconSvg(entry: RegisteredIcon | undefined, options: IconOptions): TemplateResult {
  const { ariaLabel } = options;
  const labelled = ariaLabel !== undefined && ariaLabel !== '';
  const directional = entry?.directional === true;
  // A bare-fragment entry gets no hook attribute (`nothing`) and its fragment is interpolated
  // unwrapped. A directional one is wrapped in the RTL mirror: `scale: -1 1` about the viewBox
  // centre (an SVG `<g>`'s default `transform-box` is `view-box`, so `origin-center` is (12, 12) of
  // the 24×24 viewBox), applied only under right-to-left. See the module header for the selector
  // and why it sits on this `<g>` rather than the `<svg>`.
  const content =
    entry === undefined
      ? EMPTY_ICON_FRAGMENT
      : directional
        ? svg`<g class="sb:origin-center sb:[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:-scale-x-100">${entry.fragment}</g>`
        : entry.fragment;
  return html`<svg
    class=${iconClass(options)}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden=${labelled ? nothing : 'true'}
    role=${labelled ? 'img' : nothing}
    aria-label=${labelled ? ariaLabel : nothing}
    data-icon-directional=${directional ? '' : nothing}
  >
    ${content}
  </svg>`;
}
