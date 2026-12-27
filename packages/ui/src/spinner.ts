// Spinner primitive. A stateless lit-html template function (D2, §3):
// `spinner(opts) => TemplateResult`. One visual language for loading indicators, carrying only the
// industry-norm `size` axis of the §1 naming spine and emitting `@theme`-bridged utilities. No domain
// concepts, no `data-*` state (ADR-0008: a spinner has no interactive state). The label is hidden text
// inside the `role="status"` node, and is spoken once, politely, when the spinner appears and when the
// label changes. It goes through the shared `announce()` regions, since a live region inserted with
// its text is often silent; `aria-live="off"` keeps the node itself from speaking it a second time.
//
// Callers pass a `label` that says what loads; "Loading" from the message catalog covers call sites that
// have nothing more specific to say.
import {
  defineElement,
  html,
  nothing,
  ref,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view/view';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { announcesContent } from './announce-content.js';
import { cn } from './cn.js';
import { MessageTemplateElement } from './configuration-element.js';
import type { SpinnerMessages } from './messages.js';

const spinnerText: MessageSource<SpinnerMessages> = /* @__PURE__ */ messageSource({
  spinner: { label: 'Loading' },
});

/** One size scale everywhere (§1). */
export type SpinnerSize = 'sm' | 'md' | 'lg';

/** Options for `spinner()`. */
export interface SpinnerOptions {
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string;
  /** Text announced when the spinner appears, rendered inside its `role="status"` node as visually
   * hidden text. Default: the `label` message, "Loading". A spinner inside `aria-hidden="true"`,
   * `hidden` or `inert` is not announced. */
  readonly label?: string;
  /** Overrides the built-in text. */
  readonly messages?: Partial<SpinnerMessages>;
  readonly size?: SpinnerSize;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string;
}

// Forced colors paint the transparent top side like the other three, which closes the ring and hides
// its turning, so there it takes the background colour.
const spinnerBase =
  'inline-block animate-spin rounded-full border-2 border-accent-strong border-t-transparent forced-colors:border-t-[Canvas]';

const spinnerSizes: Record<SpinnerSize, string> = {
  sm: 'h-4 w-4',
  md: 'h-8 w-8',
  lg: 'h-12 w-12',
};

/** Compose the resolved class string for a spinner (exported for callers and tests). */
export function spinnerClass(options: SpinnerOptions = {}): string {
  const { size = 'md', class: extra } = options;
  return cn(spinnerBase, spinnerSizes[size], extra);
}

/**
 * The generic Spinner primitive:
 *
 * ```ts
 * spinner();                                          // 32px, hidden text "Loading"
 * spinner({ size: 'sm', label: i18n.t('common.loading') });
 * ```
 */
export function spinner(options: SpinnerOptions = {}): TemplateResult {
  const { label = spinnerText.read(options.messages).label, testId } = options;
  return html`<div
    class=${spinnerClass(options)}
    role="status"
    aria-live="off"
    data-testid=${testId ?? nothing}
    ${ref(announcesContent())}
  >
    <span class=${visuallyHiddenClass()}>${label}</span>
  </div>`;
}

/**
 * `<sb-spinner>`: {@link spinner} as an element; without a configuration its label is "Loading". The
 * label is spoken when the element appears and when a new configuration changes it.
 */
export class SpinnerElement extends MessageTemplateElement<SpinnerOptions, SpinnerMessages> {
  protected override readonly defaultConfiguration = {};

  public constructor() {
    super(spinnerText);
  }

  protected template(configuration: SpinnerOptions): TemplateResult {
    return spinner(this.withMessages(configuration));
  }
}

/** StateBloom's default tag for the spinner (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineSpinner} to register under another. */
export const SPINNER_DEFAULT_TAG = 'sb-spinner';

/**
 * Register {@link SpinnerElement} under `tag` (default {@link SPINNER_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineSpinner(tag: `${string}-${string}` = resolveTag('spinner')): void {
  defineElement(tag, SpinnerElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-spinner': SpinnerElement;
  }
}
