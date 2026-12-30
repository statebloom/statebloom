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
  declaredElement,
  declareElement,
  type ElementOptions,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  html,
  nothing,
  ref,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { announcesContent } from './announce-content.js';
import { cn } from './cn.js';
import type { SpinnerMessages } from './messages.js';

const spinnerText: MessageSource<SpinnerMessages> = /* @__PURE__ */ messageSource({
  spinner: { label: 'Loading' },
});

/** What `<sb-spinner>` takes: its attributes and the shared options of `spinner()`. */
export const spinnerDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  messages: spinnerText,
  props: {
    /** Text announced when the spinner appears, rendered inside its `role="status"` node as visually
     * hidden text. Default: the `label` message, "Loading". A spinner inside `aria-hidden="true"`,
     * `hidden` or `inert` is not announced. */
    label: { type: 'string' },
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
  },
  rootClass: true,
});

/** One size scale everywhere (§1). */
export type SpinnerSize = ElementOptions<typeof spinnerDeclaration>['size'];

/** Options for `spinner()`. */
export interface SpinnerOptions extends FactoryOptions<typeof spinnerDeclaration> {
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string | undefined;
}

// Forced colors paint the transparent top side like the other three, which closes the ring and hides
// its turning, so there it takes the background colour.
const spinnerBase =
  'sb:inline-block sb:animate-spin sb:rounded-full sb:border-2 sb:border-accent-strong sb:border-t-transparent sb:forced-colors:border-t-[Canvas]';

const spinnerSizes: Record<SpinnerSize, string> = {
  sm: 'sb:h-4 sb:w-4',
  md: 'sb:h-8 sb:w-8',
  lg: 'sb:h-12 sb:w-12',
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
  const { testId } = options;
  const label = options.label ?? spinnerText.read(options.messages).label;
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
 * `<sb-spinner>`: {@link spinner} as an element; without a `label` it is "Loading". The label is
 * spoken when the element appears and when it changes.
 */
export class SpinnerElement extends /* @__PURE__ */ declaredElement(spinnerDeclaration) {
  public override attributeChangedCallback(
    name: string,
    old: string | null,
    value: string | null
  ): void {
    super.attributeChangedCallback(name, old, value);
    // One that is shown again is announced again.
    if (name === 'hidden') this.requestUpdate();
  }

  protected override template(): TemplateResult {
    return spinner({
      class: this.rootClass,
      label: this.label,
      messages: this.messages,
      size: this.size,
      testId: this.testId,
    });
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
