// Badge primitive. A stateless lit-html template function (D2, §3):
// `badge(opts, ...children) => TemplateResult`. A small tag for a short status/count label, carrying
// only the industry-norm `tone` axis of the §1 naming spine and emitting `@theme`-bridged utilities.
// No domain concepts, no interactive state (so no `data-*` per ADR-0008).
import {
  defineElement,
  html,
  ifDefined,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { ConfigurationElement } from './configuration-element.js';
import { TONE_FORCED_COLORS_CLASS } from './tone-forced-colors.js';

/** Semantic intent: the industry-norm tone set (§1). */
export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'destructive';

/** Options for `badge()`. */
export interface BadgeOptions {
  /** Accessible name, for a badge whose visible text alone does not convey full context. Setting it
   * also sets `role="img"`: ARIA 1.2 prohibits naming a role-less (`generic`) `<span>`, so assistive
   * technology may ignore the label; the name then replaces the visible text. */
  readonly ariaLabel?: string;
  /**
   * Escape-hatch extra classes: **the override contract** (§2/§9). Merged last through `cn`. Once
   * `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically beats the
   * primitive's own default (`badge({ class: 'rounded-none' })` drops the default radius).
   */
  readonly class?: string;
  readonly testId?: string;
  readonly tone?: BadgeTone;
}

// Size: `text-xs` (12px). The label renders in the case the caller passes, and mixed-case text needs
// the 12px step to stay legible; the 11px micro step is for dense table meta, not status words.
const badgeBase =
  'inline-flex items-center rounded-[var(--sb-radius-sm)] border px-2.5 py-0.5 text-xs font-semibold';

// tone → border/background/text. Same family choices as Card (§1): every named tone, including
// `info`/`neutral`, uses its own dedicated `-soft`/`-soft-border`/`-soft-text` family, except
// `neutral`'s border: `neutral-soft-border` is a faint, near-achromatic edge with no certified
// contrast guarantee. `border-control` (gray step 8, the ramp's ≥3:1 interactive-boundary token)
// replaces it, verified ≥3:1 against `neutral-soft`'s background in every theme (default 3.04:1,
// latte 3.32:1, mocha 4.08:1). The other 4 tones keep their own `-soft-border`: a colored border
// already reads distinctly against its own tinted background.
// `TONE_FORCED_COLORS_CLASS` (see `tone-forced-colors.ts`) appends a `forced-colors:`
// border-style/decoration combination per tone, the channel that still distinguishes tones once
// forced-colors mode replaces every `-soft*` color above with system colors.
const badgeTones: Record<BadgeTone, string> = {
  neutral: `border-border-control bg-neutral-soft text-neutral-soft-text ${TONE_FORCED_COLORS_CLASS.neutral}`,
  info: `border-info-soft-border bg-info-soft text-info-soft-text ${TONE_FORCED_COLORS_CLASS.info}`,
  success: `border-success-soft-border bg-success-soft text-success-soft-text ${TONE_FORCED_COLORS_CLASS.success}`,
  warning: `border-warning-soft-border bg-warning-soft text-warning-soft-text ${TONE_FORCED_COLORS_CLASS.warning}`,
  destructive: `border-destructive-soft-border bg-destructive-soft text-destructive-soft-text ${TONE_FORCED_COLORS_CLASS.destructive}`,
};

/** Compose the resolved class string for a badge (exported for callers and tests). */
export function badgeClass(options: BadgeOptions = {}): string {
  const { tone = 'neutral', class: extra } = options;
  // `extra` last so `cn` resolves conflicts for the consumer once `@statebloom/ui/merge`
  // is loaded (override contract, §2/§9).
  return cn(badgeBase, badgeTones[tone], extra);
}

/**
 * The generic Badge primitive. Options-first, content-last (§3):
 *
 * ```ts
 * badge({ tone: 'info' }, '3 pending');
 * ```
 */
export function badge(options: BadgeOptions = {}, ...children: unknown[]): TemplateResult {
  const { testId, ariaLabel } = options;
  return html`<span
    class=${badgeClass(options)}
    role=${ifDefined(ariaLabel === undefined ? undefined : 'img')}
    aria-label=${ariaLabel ?? nothing}
    data-testid=${testId ?? nothing}
    >${children}</span
  >`;
}

/**
 * `<sb-badge>`: {@link badge} as an element. The tag itself is the badge and its children belong to
 * the page, which can add, change and remove them at any time. `configuration.ariaLabel` puts
 * `role="img"` and the name on the tag.
 */
export class BadgeElement extends ConfigurationElement<BadgeOptions> {
  protected readonly displayClass = 'inline-flex';

  protected update(): void {
    const options = this.configuration ?? {};
    this.writeTagClasses(badgeClass(options));
    this.writeTagAttribute('role', options.ariaLabel === undefined ? undefined : 'img');
    this.writeTagAttribute('aria-label', options.ariaLabel);
    this.writeTagAttribute('data-testid', options.testId);
  }
}

/** StateBloom's default tag for the badge (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineBadge} to register under another. */
export const BADGE_DEFAULT_TAG = 'sb-badge';

/**
 * Register {@link BadgeElement} under `tag` (default {@link BADGE_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineBadge(tag: `${string}-${string}` = resolveTag('badge')): void {
  defineElement(tag, BadgeElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-badge': BadgeElement;
  }
}
