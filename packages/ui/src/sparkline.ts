// Minimal inline trend-line primitive. It is not an icon: it renders a data-driven polyline chart,
// not a fixed 24x24 lucide glyph, so it does not fit the icon() shape (variable viewBox, dynamic
// `points`, no stroke-width/currentColor convention). Views use it instead of raw inline `<svg>`
// markup, which the design-token-inline-svg guardrail forbids outside sanctioned modules.
import {
  defineElement,
  html,
  ifDefined,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { TemplateElement } from './configuration-element.js';

const WIDTH = 200;
const HEIGHT = 32;

/** Options for `sparkline()`. */
export interface SparklineOptions {
  /**
   * Accessible name. Given, the chart is exposed as an image with this name (`role="img"`, also on
   * the placeholder shown without enough data); omitted, the drawing is hidden from assistive
   * technology and the caller describes the data in adjacent text.
   */
  readonly label?: string;
}

/**
 * A tiny inline trend sparkline. Renders a dimmed empty bar when there isn't enough data to draw a
 * line.
 *
 * ```ts
 * sparkline(config.rollup?.trends.created ?? [], 'var(--accent-strong)');
 * sparkline(series, 'var(--accent-strong)', { label: 'Tasks created, last 30 days' });
 * ```
 */
export function sparkline(
  data: readonly number[],
  color: string,
  { label }: SparklineOptions = {}
): TemplateResult {
  const role = label === undefined ? undefined : 'img';
  // Non-finite samples (NaN/±Infinity) are dropped so one bad point cannot blank the line.
  const values = (data ?? []).filter(Number.isFinite);
  if (values.length < 2) {
    return html`<div
      role=${ifDefined(role)}
      aria-label=${ifDefined(label)}
      class="h-8 bg-[color:var(--surface-muted)] rounded-sm opacity-30"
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
      class="w-full h-8"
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

/** Configuration for `<sb-sparkline>`: the arguments of {@link sparkline}. */
export interface SparklineConfiguration extends SparklineOptions {
  /** The line's CSS colour, e.g. `var(--accent-strong)`. */
  readonly color: string;
  /** The samples, oldest first. Fewer than two finite ones render a dimmed empty bar. */
  readonly data: readonly number[];
}

/** `<sb-sparkline>`: {@link sparkline} as an element. */
export class SparklineElement extends TemplateElement<SparklineConfiguration> {
  protected template(configuration: SparklineConfiguration): TemplateResult {
    return sparkline(configuration.data, configuration.color, configuration);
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
