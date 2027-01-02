// Callout primitive: `<sb-callout>` and `callout(options)`, a message that stays in the page, with a
// tone, a title, an optional description, an optional action and an optional close button. Design
// reasoning: packages/ui/DESIGN.md, "callout.ts".
//
// Rules:
//   - The tone is never colour alone: each has a glyph of its own shape and a hidden word from the
//     message catalog, which a screen reader reads before the title.
//   - No `role="alert"` and no live region. With `announce` the text goes through the shared polite
//     region. An urgent failure is `errorState()`, which is always an alert.
//   - The close button fires a cancelable `dismiss`, then sets `hidden` on the tag. Focus moves only if
//     it was inside or nowhere (a click in WebKit focuses no button): to `returnFocus()`, else to the
//     next Tab stop after the callout, else to the one before, else to `<main>`.
//   - The factory returns the tag, since a dismissed callout stays dismissed across renders.
import {
  type Additions,
  type ControlAdditions,
  declaredElement,
  declareElement,
  type ElementContent,
  elementFactory,
  type ElementOptions,
  type FactoryOptions,
} from '@statebloom/view/element';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import { focusTransiently, tabOrder } from '@statebloom/view/overlays';
import {
  defineElement,
  eventType,
  html,
  nothing,
  ref,
  render,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { announcesContent } from './announce-content.js';
import { button } from './button.js';
import { calloutGlyph } from './callout-icons.js';
import { cn } from './cn.js';
import { WRITTEN_ACTION_LINK_CLASS } from './target-size.js';
import type { EmptyStateHeadingLevel } from './empty-state.js';
import { INLINE_MESSAGE_CLASS } from './inline-message.js';
import type { CalloutMessages } from './messages.js';
import { TONE_FORCED_COLORS_CLASS } from './tone-forced-colors.js';

const calloutText: MessageSource<CalloutMessages> = /* @__PURE__ */ messageSource({
  callout: {
    danger: 'Error',
    dismiss: 'Dismiss',
    info: 'Information',
    neutral: 'Note',
    success: 'Success',
    warning: 'Warning',
  },
});

/** What `<sb-callout>` takes: its attributes, its properties, its event and the shared options of
 * `callout()`. */
export const calloutDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  events: {
    /** The user pressed the close button. Cancel it to keep the callout. */
    dismiss: eventType({ cancelable: true }),
  },
  messages: calloutText,
  props: {
    /** Semantic intent. It gives the colours, the icon and the word a screen reader hears. */
    tone: { type: ['neutral', 'info', 'success', 'warning', 'danger'], default: 'neutral' },
    /** The title. An attribute takes text; the property also takes a template or a DOM element. */
    heading: { type: 'string', rich: true },
    /** Text under the title. The property also takes a template or a DOM element. */
    description: { type: 'string', rich: true },
    /** Makes the title a heading of this rank, 2 to 6, the one that follows the page's outline.
     * Without it the title is plain text, since not every message starts a section. */
    headingLevel: {
      type: 'number',
      validate: (level: number) => [2, 3, 4, 5, 6].includes(level),
    },
    /**
     * Announce the message, politely, when it appears and when a render changes its text. Set it on a
     * callout that answers something the user did; one that is in the page as it loads is read in
     * place. The action is not announced.
     */
    announce: false,
    /** Shows a close button. */
    dismissible: false,
  },
  properties: {
    /** Trailing controls, such as one or two `<button>`s. */
    action: undefined as ElementContent | undefined,
    /** Where focus goes when the callout is closed while it has the focus. Without it, or when the
     * result cannot take focus, it goes to the next Tab stop, else the one before, else `<main>`. */
    returnFocus: undefined as (() => HTMLElement | null | undefined) | undefined,
  },
  required: ['heading'],
  rootClass: true,
  control: {
    authored: '[data-callout-heading]',
    markup: '<h3 data-callout-heading>…</h3>',
    native: ['heading', 'description'],
    rendered: 'button',
  },
});

/** Semantic intent: the industry-norm tone set (§1). */
export type CalloutTone = ElementOptions<typeof calloutDeclaration>['tone'];

/** Options for `callout()`. */
export interface CalloutOptions extends Omit<
  FactoryOptions<typeof calloutDeclaration>,
  'headingLevel'
> {
  /**
   * Escape-hatch extra classes on the box, merged last through `cn`; once `@statebloom/ui/merge` is
   * loaded, a conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string | undefined;
  /** Makes the title a heading of this rank. */
  readonly headingLevel?: EmptyStateHeadingLevel | undefined;
}

// `overflow-wrap: anywhere` lets a long word break, and lets the flex column shrink below it. A column
// narrower than its basis takes a row of its own: beside the glyph and the close button, large text in a
// wide font would leave no room for a button.
const calloutBase = `sb:relative sb:flex sb:flex-wrap sb:items-start sb:gap-3 sb:border ${INLINE_MESSAGE_CLASS} sb:[overflow-wrap:anywhere] sb:print:break-inside-avoid`;

// The families of `badge()` and `card()`, with the border styles that tell the tones apart where the
// colours are gone.
const calloutTones: Record<CalloutTone, string> = {
  neutral: `sb:border-border-control sb:bg-neutral-soft sb:text-neutral-soft-text ${TONE_FORCED_COLORS_CLASS.neutral}`,
  info: `sb:border-info-soft-border sb:bg-info-soft sb:text-info-soft-text ${TONE_FORCED_COLORS_CLASS.info}`,
  success: `sb:border-success-soft-border sb:bg-success-soft sb:text-success-soft-text ${TONE_FORCED_COLORS_CLASS.success}`,
  warning: `sb:border-warning-soft-border sb:bg-warning-soft sb:text-warning-soft-text ${TONE_FORCED_COLORS_CLASS.warning}`,
  danger: `sb:border-danger-soft-border sb:bg-danger-soft sb:text-danger-soft-text ${TONE_FORCED_COLORS_CLASS.danger}`,
};

/** Compose the resolved class string for a callout's box (exported for callers and tests). */
export function calloutClass(options: Pick<CalloutOptions, 'class' | 'tone'> = {}): string {
  const { tone = 'neutral', class: extra } = options;
  return cn(calloutBase, calloutTones[tone], extra);
}

/** The hidden word, the title and the description: not the action and not the close button. */
const ANNOUNCED_PARTS = ':scope > div > [data-callout-text]';

// lit-html cannot bind a tag name, so each rank is its own static template.
function calloutHeading(
  level: EmptyStateHeadingLevel | undefined,
  title: ElementContent
): TemplateResult {
  const classes = 'sb:m-0 sb:text-sm sb:font-semibold';
  switch (level) {
    case 2:
      return html`<h2 class=${classes} data-callout-text>${title}</h2>`;
    case 3:
      return html`<h3 class=${classes} data-callout-text>${title}</h3>`;
    case 4:
      return html`<h4 class=${classes} data-callout-text>${title}</h4>`;
    case 5:
      return html`<h5 class=${classes} data-callout-text>${title}</h5>`;
    case 6:
      return html`<h6 class=${classes} data-callout-text>${title}</h6>`;
    case undefined:
      return html`<div class=${classes} data-callout-text>${title}</div>`;
  }
}

// The written form: the tag is the box and the author's children are its lines. The element adds the icon
// and the spoken word before them, and the close button after them. Out of the flow, both keep the lines
// where they are without script.
const writtenBase =
  'sb:[&:not([hidden])]:block sb:ps-[calc(var(--spacing)*6+1.25rem)] sb:[&>[data-callout-heading]]:m-0 sb:[&>[data-callout-heading]]:text-sm sb:[&>[data-callout-heading]]:font-semibold sb:[&>[data-callout-description]]:mt-1 sb:[&>[data-callout-description]]:mb-0 sb:[&>[data-callout-action]]:mt-3 sb:[&>[data-callout-action]]:flex sb:[&>[data-callout-action]]:flex-wrap sb:[&>[data-callout-action]]:items-center sb:[&>[data-callout-action]]:gap-2' +
  ' ' +
  WRITTEN_ACTION_LINK_CLASS;

const WRITTEN_PARTS =
  ':scope > [data-callout-word] > span, :scope > [data-callout-heading], :scope > [data-callout-description]';

/** Where focus can go when `callout` closes, best first. Taken before the `dismiss` listeners run,
 * which may remove it. */
function focusTargets(callout: HTMLElement): HTMLElement[] {
  // A modal dialog makes everything outside it inert.
  const dialog = callout.closest('dialog');
  const stops = tabOrder(dialog ?? (callout.getRootNode() as Document | ShadowRoot)).filter(
    (stop) => !callout.contains(stop)
  );
  const side = (position: number) => (stop: HTMLElement) =>
    (callout.compareDocumentPosition(stop) & position) !== 0;
  return [
    stops.find(side(Node.DOCUMENT_POSITION_FOLLOWING)),
    stops.findLast(side(Node.DOCUMENT_POSITION_PRECEDING)),
    dialog ?? callout.ownerDocument.querySelector<HTMLElement>('main, [role="main"]'),
    callout.nextElementSibling as HTMLElement | null,
    callout.previousElementSibling as HTMLElement | null,
    callout.parentElement,
  ].filter((target) => target !== null && target !== undefined);
}

/** The focused element as `node` sees it: inside its shadow root, else in the page. */
function focused(node: Node): Element | null {
  return (node.getRootNode() as Document | ShadowRoot).activeElement ?? document.activeElement;
}

/** `<sb-callout>`: a message that stays in the page. */
export class CalloutElement extends /* @__PURE__ */ declaredElement(calloutDeclaration) {
  public override attributeChangedCallback(
    name: string,
    old: string | null,
    value: string | null
  ): void {
    super.attributeChangedCallback(name, old, value);
    // One that is shown again is announced again.
    if (name === 'hidden') this.requestUpdate();
  }

  /** The node before the author's children: the icon and the word a screen reader hears. */
  #lead: HTMLElement | undefined;

  protected override decorateTag(): Additions {
    if (this.control === null) return {};
    return {
      attributes: { 'data-testid': this.testId, 'data-tone': this.tone },
      class: cn(
        calloutClass({ tone: this.tone }),
        writtenBase,
        this.dismissible && 'sb:pe-[calc(var(--spacing)*6+var(--sb-control-sm,2rem))]',
        this.rootClass
      ),
    };
  }

  protected override decorate(): ControlAdditions {
    if (!this.dismissible) return {};
    // The button is `relative` of its own, so the box around it is what leaves the flow.
    const close = this.#dismissButton('sb:print:hidden');
    return { content: html`<span class="sb:absolute sb:top-2 sb:end-2">${close}</span>` };
  }

  protected override updated(): void {
    if (this.control === null) {
      this.#lead?.remove();
      return;
    }
    // Written once: the element watches its children, and each write would render it again.
    if (this.#lead === undefined) {
      this.#lead = this.ownerDocument.createElement('span');
      this.#lead.setAttribute('data-callout-word', '');
      this.#lead.className = 'sb:absolute sb:start-3 sb:top-3';
    }
    const lead = this.#lead;
    render(
      html`${calloutGlyph(this.tone)}<span class="sb:sr-only">${this.text[this.tone]}</span>`,
      lead
    );
    if (this.firstChild !== lead) this.prepend(lead);
    if (this.announce) announcesContent(WRITTEN_PARTS)(this);
  }

  #dismissButton(className: string): TemplateResult {
    return button(
      {
        class: className,
        label: this.text.dismiss,
        onClick: this.#dismiss,
        size: 'sm',
        tone: 'neutral',
        variant: 'ghost',
      },
      calloutGlyph('close')
    );
  }

  protected override template(): TemplateResult {
    const { action, tone } = this;
    const messages = this.text;
    return html`<div
      class=${calloutClass({ class: this.rootClass, tone })}
      data-testid=${this.testId ?? nothing}
      data-tone=${tone}
      ${ref(this.announce ? announcesContent(ANNOUNCED_PARTS) : undefined)}
    >
      ${calloutGlyph(tone)}
      <div class="sb:min-w-0 sb:grow sb:basis-24">
        <span class="sb:sr-only" data-callout-text>${messages[tone]}</span>
        ${calloutHeading(this.headingLevel as EmptyStateHeadingLevel | undefined, this.heading!)}
        ${
          this.description
            ? html`<div class="sb:mt-1" data-callout-text>${this.description}</div>`
            : nothing
        }
        ${
          // An inline box: the underline that marks some tones in forced colors stops at it, so the
          // buttons do not look like links.
          action
            ? html`<div
                class="sb:mt-3 sb:inline-flex sb:w-full sb:flex-wrap sb:items-center sb:gap-2 sb:align-top"
              >
                ${action}
              </div>`
            : nothing
        }
      </div>
      ${this.dismissible ? this.#dismissButton('sb:ms-auto sb:shrink-0 sb:print:hidden') : nothing}
    </div>`;
  }

  readonly #dismiss = (): void => {
    const before = focused(this);
    const held = this.matches(':focus-within') || before === null || before === document.body;
    const targets = held ? focusTargets(this) : [];
    if (!this.emit('dismiss')) return;
    this.hidden = true;
    if (!held) return;
    // A listener that moved focus itself has the last word.
    const now = focused(this);
    if (now !== null && now !== document.body && !this.contains(now)) return;
    const own = this.returnFocus?.();
    for (const target of own ? [own, ...targets] : targets) {
      if (target.tabIndex >= 0) target.focus();
      else focusTransiently(target);
      if (focused(target) === target) {
        target.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
  };
}

/**
 * `<sb-callout>` for a lit template:
 *
 * ```ts
 * callout({ tone: 'warning', heading: 'Your trial ends in 3 days' });
 * callout({
 *   tone: 'success',
 *   heading: 'Saved',
 *   announce: true, // it answers what the user did
 *   dismissible: true,
 *   action: button({ variant: 'outline', size: 'sm', onClick: undo }, 'Undo'),
 *   onDismiss: () => forget(),
 * });
 * ```
 *
 * There is no `alert()`: a factory of that name passes the type check without its import and opens the
 * browser's own alert. For a load that failed and can be retried, use
 * `errorState({ layout: 'banner' })`, which is announced at once.
 */
export const callout: (options: CalloutOptions) => TemplateResult = /* @__PURE__ */ elementFactory(
  CalloutElement,
  'callout'
);

/** StateBloom's default tag for the callout (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineCallout} to register under another. */
export const CALLOUT_DEFAULT_TAG = 'sb-callout';

/**
 * Register {@link CalloutElement} under `tag` (default {@link CALLOUT_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineCallout(tag: `${string}-${string}` = resolveTag('callout')): void {
  defineElement(tag, CalloutElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementEventMap {
    dismiss: CustomEvent<null>;
  }
  interface HTMLElementTagNameMap {
    'sb-callout': CalloutElement;
  }
}
