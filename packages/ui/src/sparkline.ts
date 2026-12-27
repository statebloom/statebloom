// Minimal inline trend-line primitive. It is not an icon: it renders a data-driven polyline chart,
// not a fixed 24x24 lucide glyph, so it does not fit the icon() shape (variable viewBox, dynamic
// `points`, no stroke-width/currentColor convention). Views use it instead of raw inline `<svg>`
// markup, which the design-token-inline-svg guardrail forbids outside sanctioned modules.
import { declaredElement, declareElement, type FactoryOptions } from '@statebloom/view/element';
import {
  defineElement,
  html,
  ifDefined,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';

const WIDTH = 200;
const HEIGHT = 32;

/** What `<sb-sparkline>` takes: its attributes, its property and the shared options of
 * `sparkline()`. */
export const sparklineDeclaration = /* @__PURE__ */ declareElement({
  display: 'contents',
  props: {
    /**
     * Accessible name. Given, the chart is exposed as an image with this name (`role="img"`, also on
     * the placeholder shown without enough data); omitted, the drawing is hidden from assistive
     * technology and the caller describes the data in adjacent text.
     */
    label: { type: 'string' },
    /** The line's CSS colour, such as `var(--accent-strong)`. */
    color: { type: 'string' },
  },
  properties: {
    /** The samples, oldest first. Fewer than two finite ones render a dimmed empty bar. */
    data: undefined as readonly number[] | undefined,
  },
  required: ['color', 'data'],
  rootClass: true,
});

/** Options for `sparkline()`. */
export interface SparklineOptions extends FactoryOptions<typeof sparklineDeclaration> {
  /** Extra classes on the drawing, merged last through `cn`. */
  readonly class?: string | undefined;
}

/**
 * A tiny inline trend sparkline. Renders a dimmed empty bar when there isn't enough data to draw a
 * line.
 *
 * ```ts
 * sparkline({ data: config.rollup?.trends.created ?? [], color: 'var(--accent-strong)' });
 * sparkline({ data: series, color: 'var(--accent-strong)', label: 'Tasks created, last 30 days' });
 * ```
 */
export function sparkline(options: SparklineOptions): TemplateResult {
  // The types are written out because lit-analyzer cannot read the ones derived from the
  // declaration.
  const {
    color,
    data,
    label,
    testId,
  }: {
    readonly color: string;
    readonly data: readonly number[];
    readonly label?: string | undefined;
    readonly testId?: string | undefined;
  } = options;
  const role = label === undefined ? undefined : 'img';
  // Non-finite samples (NaN/±Infinity) are dropped so one bad point cannot blank the line.
  const values = (data ?? []).filter(Number.isFinite);
  if (values.length < 2) {
    return html`<div
      role=${ifDefined(role)}
      aria-label=${ifDefined(label)}
      class=${cn('h-8 bg-[color:var(--surface-muted)] rounded-sm opacity-30', options.class)}
      data-testid=${testId ?? nothing}
    ></div>`;
  }
  // Scale to the data's own [min, max] so negatives stay inside the viewBox and 0..1 ratio series
  // use the full height. A loop, not `Math.max(...values)`, which overflows the stack on large input.
  let min = values[0]!;
  let max = values[0]!;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min;
  const points = values
    .map((v, i) => {
      const y = range === 0 ? HEIGHT / 2 : HEIGHT - ((v - min) / range) * HEIGHT;
      return `${(i / (values.length - 1)) * WIDTH},${y}`;
    })
    .join(' ');
  // Forced colors leave SVG paint alone, so the polyline's class replaces the caller's colour there.
  return html`
    <svg
      aria-hidden=${ifDefined(label === undefined ? 'true' : undefined)}
      role=${ifDefined(role)}
      aria-label=${ifDefined(label)}
      class=${cn('w-full h-8', options.class)}
      data-testid=${testId ?? nothing}
      preserveAspectRatio="none"
      viewBox="0 0 ${WIDTH} ${HEIGHT}"
    >
      <polyline
        class="forced-colors:[stroke:CanvasText]"
        fill="none"
        points="${points}"
        stroke="${color}"
        stroke-width="1.5"
      />
    </svg>
  `;
}

/** `<sb-sparkline>`: {@link sparkline} as an element. */
export class SparklineElement extends /* @__PURE__ */ declaredElement(sparklineDeclaration) {
  protected override template(): TemplateResult {
    return sparkline({
      class: this.rootClass,
      color: this.color!,
      data: this.data!,
      label: this.label,
      testId: this.testId,
    });
  }
}

/** StateBloom's default tag for the sparkline (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineSparkline} to register under another. */
export const SPARKLINE_DEFAULT_TAG = 'sb-sparkline';

/**
 * Register {@link SparklineElement} under `tag` (default {@link SPARKLINE_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineSparkline(tag: `${string}-${string}` = resolveTag('sparkline')): void {
  defineElement(tag, SparklineElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-sparkline': SparklineElement;
  }
}
