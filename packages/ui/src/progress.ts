// Progress primitive. A stateless lit-html **template function** (decision D2,
// guides/design_system_authoring.md §3): `progress(opts) => TemplateResult`, like
// `spinner.ts`/`button.ts`. A progress bar's entire appearance is a pure function of its options (a
// determinate fill width, or an indeterminate CSS animation); it has no interactive UI state of its
// own, so it does not earn a custom element (contrast the stateful
// `input`/`slider`/`switch`/`checkbox`).
//
// WAI-ARIA APG "progressbar" pattern (https://www.w3.org/WAI/ARIA/apg/patterns/meter/; the
// progressbar role shares the meter pattern's value semantics): `role="progressbar"` always,
// `aria-valuenow`/`aria-valuemin="0"`/`aria-valuemax` in determinate mode. In indeterminate mode
// `aria-valuenow` (and its min/max siblings) are omitted entirely: a progressbar with no
// `aria-valuenow` is itself the ARIA-correct signal that progress cannot be quantified, not a state
// to layer an extra attribute on top of. Getting a truly absent attribute (not an empty string)
// out of a single lit-html template requires each binding's type to stay a definite string in every
// branch (lit-analyzer, run in the commit gate, rejects `nothing`/`undefined` on attributes it
// expects typed), so the determinate and indeterminate cases are two separate `html` branches
// below rather than one template threading `ifDefined`/`nothing` through the aria-value* trio.
//
// State (ADR-0008): `data-state="determinate"|"indeterminate"` on the track, a two-value state (not
// a single flag), the same `data-state="on"|"off"` idiom `switch.ts`/`tabs.ts` use.
//
// Label: like `spinner.ts`'s `label` and `switch.ts`'s `label`, a progressbar has no content of its
// own to fall back to for accessible-name computation, and unlike spinner's generic "Loading"
// fallback there is no sensible generic default for "what is progressing", so `label` is required
// here (following `switch.ts`'s reasoning, not spinner's).
//
// Motion: the indeterminate fill uses the built-in `animate-pulse` utility (an opacity keyframe, not
// a layout-triggering width/position keyframe), so it passes the `pnpm run check:layout-animations`
// guardrail (which targets width/height/top/left/right/bottom/margin/padding
// transitions/keyframes), and pairs it with `motion-reduce:animate-none` so
// `prefers-reduced-motion: reduce` users get a static bar instead (design_system.md's motion-tokens
// convention). Both utilities are Tailwind built-ins, so no `@keyframes` are defined for this. A
// static two-fifths bar would read as 40%, so under reduced motion the fill covers the whole track
// in diagonal stripes, which no determinate value paints.
//
// Tone: omitted, the fill is the accent; a named tone paints it with that family's strong colour, in
// all three fills (determinate, indeterminate, stripes).
import {
  declaredElement,
  declareElement,
  type ElementOptions,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  html,
  nothing,
  styleProperties,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';

/** What `<sb-progress>` takes: its attributes and the shared options of `progress()`. */
export const progressDeclaration = /* @__PURE__ */ declareElement({
  display: 'contents',
  props: {
    /** The accessible name, written as `aria-label`; see the file header for why there is no
     * default. */
    label: { type: 'string' },
    /** Determinate value; clamped to `[0, max]`. */
    value: 0,
    max: 100,
    /** Indeterminate mode: ignores `value`, omits `aria-value*` and animates the fill. */
    indeterminate: false,
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
    /** Fill colour. Without it the fill is the accent colour, which is not the same as `neutral`.
     * Colour is not the only signal, and forced-colors mode replaces it: the `label` (or adjacent
     * text) must carry the meaning, such as "Upload failed, 40 percent". */
    tone: { type: ['neutral', 'info', 'success', 'warning', 'destructive'] },
  },
  rootClass: true,
});

/** One size scale everywhere (§1): track height only; the fill always fills the track. */
export type ProgressSize = ElementOptions<typeof progressDeclaration>['size'];

/** Semantic intent: the industry-norm tone set (§1). */
export type ProgressTone = NonNullable<ElementOptions<typeof progressDeclaration>['tone']>;

/** Options for `progress()`. */
export interface ProgressOptions extends FactoryOptions<typeof progressDeclaration> {
  /**
   * Escape-hatch extra classes on the track: **the override contract** (§2/§9). Merged last through
   * `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically
   * beats the primitive's own default.
   */
  readonly class?: string | undefined;
  /** The accessible name. */
  readonly label: string;
}

// Forced colors replace backgrounds, so the track and fill would both turn into the page colour and
// the value would vanish. The track gets an outline (not a border, which would eat into the 4px `sm`
// track) in `CanvasText`, and the fill is `Highlight`; a SystemColor the author names is left alone.
const trackBase =
  'relative w-full overflow-hidden rounded-full bg-[color:var(--surface-muted)] forced-colors:bg-[Canvas] forced-colors:outline forced-colors:outline-1 forced-colors:[outline-color:CanvasText]';

const trackSizes: Record<ProgressSize, string> = {
  sm: 'h-1',
  md: 'h-2',
  lg: 'h-3',
};

// Each colour is written out in full, solid and striped, so Tailwind sees every class.
interface FillColor {
  readonly solid: string;
  readonly stripes: string;
}

const accentFill: FillColor = {
  solid: 'bg-[color:var(--accent-strong)]',
  stripes:
    'motion-reduce:bg-[repeating-linear-gradient(135deg,var(--accent-strong)_0_4px,transparent_4px_8px)]',
};

const toneFills: Record<ProgressTone, FillColor> = {
  neutral: {
    solid: 'bg-[color:var(--neutral-strong)]',
    stripes:
      'motion-reduce:bg-[repeating-linear-gradient(135deg,var(--neutral-strong)_0_4px,transparent_4px_8px)]',
  },
  info: {
    solid: 'bg-[color:var(--info-strong)]',
    stripes:
      'motion-reduce:bg-[repeating-linear-gradient(135deg,var(--info-strong)_0_4px,transparent_4px_8px)]',
  },
  success: {
    solid: 'bg-[color:var(--success-strong)]',
    stripes:
      'motion-reduce:bg-[repeating-linear-gradient(135deg,var(--success-strong)_0_4px,transparent_4px_8px)]',
  },
  warning: {
    solid: 'bg-[color:var(--warning-strong)]',
    stripes:
      'motion-reduce:bg-[repeating-linear-gradient(135deg,var(--warning-strong)_0_4px,transparent_4px_8px)]',
  },
  destructive: {
    solid: 'bg-[color:var(--danger-strong)]',
    stripes:
      'motion-reduce:bg-[repeating-linear-gradient(135deg,var(--danger-strong)_0_4px,transparent_4px_8px)]',
  },
};

const determinateFill = ({ solid }: FillColor): string =>
  `h-full rounded-full ${solid} forced-colors:bg-[Highlight]`;
// The `motion-reduce:forced-colors:` pair repeats the stripes in `Highlight`: the plain
// `forced-colors:` fill would otherwise paint the whole track solid, which reads as 100%. Forced
// colors also drop every gradient, which would leave the track empty (0%), so the stripes opt out;
// they are drawn in a system color only.
const indeterminateFill = ({ solid, stripes }: FillColor): string =>
  `h-full w-2/5 rounded-full ${solid} animate-pulse motion-reduce:animate-none motion-reduce:w-full motion-reduce:bg-transparent ${stripes} forced-colors:bg-[Highlight] motion-reduce:forced-colors:bg-transparent motion-reduce:forced-colors:forced-color-adjust-none motion-reduce:forced-colors:bg-[repeating-linear-gradient(135deg,Highlight_0_4px,transparent_4px_8px)]`;

const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max);

/** Compose the resolved class string for the progress track (exported for callers and tests). Takes
 * only the axes that affect the track's class string (`label`/`value`/`max`/`indeterminate`/
 * `testId`/`tone` do not), so callers can omit the otherwise-required `label`. */
export function progressClass(
  options: Partial<Pick<ProgressOptions, 'class' | 'size'>> = {}
): string {
  const { size = 'md', class: extra } = options;
  return cn(trackBase, trackSizes[size], extra);
}

/**
 * The generic Progress primitive:
 *
 * ```ts
 * progress({ label: 'Uploading', value: 30 });          // determinate, 30/100
 * progress({ label: 'Syncing', indeterminate: true });   // indeterminate
 * ```
 */
export function progress(options: ProgressOptions): TemplateResult {
  // The types are written out because lit-analyzer cannot read the ones derived from the
  // declaration.
  const { label, testId }: { readonly label: string; readonly testId?: string | undefined } =
    options;
  const { indeterminate = false, tone } = options;
  const fill = tone === undefined ? accentFill : toneFills[tone];
  // Non-finite / non-positive `max` falls back to 100 and a non-finite `value` to 0, so an empty
  // batch's `done / total` (NaN) never renders `aria-valuenow="NaN"` or a full-width fill.
  const max = Number.isFinite(options.max) && options.max! > 0 ? options.max! : 100;
  const rawValue = Number.isFinite(options.value) ? options.value! : 0;
  const trackClass = progressClass(options);

  if (indeterminate) {
    return html`<div
      aria-label=${label || nothing}
      class=${trackClass}
      data-state="indeterminate"
      data-testid=${testId ?? nothing}
      role="progressbar"
    >
      <div class=${indeterminateFill(fill)}></div>
    </div>`;
  }

  const clamped = clamp(rawValue, max);
  const pct = (clamped / max) * 100;
  return html`<div
    aria-label=${label || nothing}
    aria-valuemax=${max}
    aria-valuemin="0"
    aria-valuenow=${clamped}
    class=${trackClass}
    data-state="determinate"
    data-testid=${testId ?? nothing}
    role="progressbar"
  >
    <div class=${determinateFill(fill)} ${styleProperties({ width: `${pct}%` })}></div>
  </div>`;
}

/** `<sb-progress>`: {@link progress} as an element. The `role="progressbar"` node is inside the tag. */
export class ProgressElement extends /* @__PURE__ */ declaredElement(progressDeclaration) {
  protected override template(): TemplateResult {
    return progress({
      class: this.rootClass,
      indeterminate: this.indeterminate,
      label: this.label ?? '',
      max: this.max,
      size: this.size,
      testId: this.testId,
      tone: this.tone,
      value: this.value,
    });
  }
}

/** StateBloom's default tag for the progress bar (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineProgress} to register under another. */
export const PROGRESS_DEFAULT_TAG = 'sb-progress';

/**
 * Register {@link ProgressElement} under `tag` (default {@link PROGRESS_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineProgress(tag: `${string}-${string}` = resolveTag('progress')): void {
  defineElement(tag, ProgressElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-progress': ProgressElement;
  }
}
