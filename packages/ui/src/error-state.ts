// ErrorState primitive: a stateless lit-html template function, `errorState(opts) =>
// TemplateResult`, rendering a view's typed `error` slot. `layout: 'page'` replaces a view's body
// with a centered block; `layout: 'banner'` is a compact strip above other content. Design
// reasoning: packages/ui/DESIGN.md, "error-state.ts".
//
// Rules:
//   - `role="alert"` is unconditional.
//   - The container uses the `danger-*` tokens, never the `--color-danger` fill (reserved for
//     actions that delete or revoke).
//   - Recovery actions are two typed labels, never an array or a markup slot: `actionLabel` renders
//     `variant: 'primary'`, then `secondaryActionLabel` renders `variant: 'outline'`.
//   - Tone: both actions are `tone: 'neutral'`; a retry neither deletes nor is it the error's verdict.
//   - Disabled vs `aria-disabled`: `actionPending` is caller-owned and passed to `button()`'s
//     `loading` (`aria-busy` + `aria-disabled`, never native `disabled`), so the button
//     keeps focus and its tab-order place, and `button()` blocks a second click.
//   - `role="alert"` re-announcement: entering `pending` changes no text inside the alert, so it is
//     not announced again. An action's label must therefore not change while it is pending.
import {
  type Additions,
  declaredElement,
  declareElement,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  eventType,
  html,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { cn } from './cn.js';
import { WRITTEN_ACTION_LINK_CLASS } from './target-size.js';
import { button } from './button.js';
import { INLINE_MESSAGE_CLASS } from './inline-message.js';

/** Layout of `errorState()`: an inline banner or a full page. The `layout` axis selects arrangement;
 * `variant` is the naming spine's visual weight (`primary`/`outline`/`ghost`/`subtle`). */
export type ErrorStateLayout = 'banner' | 'page';

/** Detail of the `action-activate` event of `<sb-error-state>`. */
export interface ErrorStateActionActivateDetail {
  /** Which button was activated: `actionLabel` is `'primary'`, `secondaryActionLabel` is
   * `'secondary'`. */
  readonly action: 'primary' | 'secondary';
}

/** The `data-testid` of each recovery button. */
export interface ErrorStateTestIds {
  readonly action?: string;
  readonly secondaryAction?: string;
}

/** What `<sb-error-state>` takes: its attributes, its property, its event and the shared options of
 * `errorState()`. */
export const errorStateDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  events: {
    /** The user activated a recovery button. It does not fire while that action is pending. */
    'action-activate': eventType<ErrorStateActionActivateDetail>(),
  },
  props: {
    /** What went wrong. An attribute takes text; the property also takes a template or a DOM
     * element. */
    message: { type: 'string', rich: true },
    /** `page` (centered, replaces the view body) or `banner` (compact strip above content). */
    layout: { type: ['page', 'banner'], default: 'page' },
    /** The label of the primary recovery button, such as "Retry". It has no button without one.
     * Keep it the same while the action is pending (see the file header). */
    actionLabel: { type: 'string' },
    /** The action is running: the button stays focusable and ignores activation. */
    actionPending: false,
    /** The label of a second button, such as "Go back", with less visual weight. */
    secondaryActionLabel: { type: 'string' },
    secondaryActionPending: false,
  },
  properties: {
    /** The `data-testid` of each recovery button. */
    testIds: undefined as ErrorStateTestIds | undefined,
  },
  required: ['message'],
  rootClass: true,
  control: {
    authored: '[data-error-state-message]',
    markup: '<p data-error-state-message>…</p>',
    native: ['message', 'actionLabel', 'secondaryActionLabel'],
    rendered: 'button',
  },
});

/** Options for `errorState()`. */
export interface ErrorStateOptions extends Omit<
  FactoryOptions<typeof errorStateDeclaration>,
  'onActionActivate'
> {
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string | undefined;
  /** Called when the user activates a recovery button, with the native click. */
  readonly onActionActivate?:
    | ((detail: ErrorStateActionActivateDetail, event: MouseEvent) => void)
    | undefined;
}

// `forced-colors:` additions: `banner`'s visual weight is `bg-danger-soft`/`text-danger-soft-text`,
// two colors that forced-colors mode overrides to plain system colors, leaving an undecorated box
// indistinguishable from ordinary body copy except for its (unaffected) `role="alert"`: a real
// accessibility-tree signal, but no visual one for a sighted forced-colors user. `page` relies on
// `text-danger-soft-text` alone, the "color alone" case SC 1.4.1 flags. `border` + `underline` are
// forced-colors-safe channels (border-style and text-decoration-line are not color-adjusted); `page`
// gets `underline` since it already carries `font-medium` as its weight signal.
const errorStateLayouts: Record<ErrorStateLayout, string> = {
  banner: `${INLINE_MESSAGE_CLASS} sb:bg-danger-soft sb:text-danger-soft-text sb:forced-colors:border sb:forced-colors:border-dashed`,
  page: 'sb:p-8 sb:text-center sb:font-medium sb:text-danger-soft-text sb:forced-colors:underline',
};

/** Compose the resolved class string for an error state (exported for callers and tests). */
export function errorStateClass(options: Pick<ErrorStateOptions, 'class' | 'layout'> = {}): string {
  const { layout = 'page', class: extra } = options;
  return cn(errorStateLayouts[layout], extra);
}

/** Render one recovery button of the given emphasis, or nothing without a label. */
function errorStateActionButton(
  options: ErrorStateOptions,
  action: ErrorStateActionActivateDetail['action']
): TemplateResult | typeof nothing {
  const primary = action === 'primary';
  const label = primary ? options.actionLabel : options.secondaryActionLabel;
  if (!label) return nothing;
  const testId = primary ? options.testIds?.action : options.testIds?.secondaryAction;
  return button(
    {
      loading: (primary ? options.actionPending : options.secondaryActionPending) ?? false,
      onClick: (event) => options.onActionActivate?.({ action }, event),
      size: 'sm',
      tone: 'neutral',
      variant: primary ? 'primary' : 'outline',
      ...(testId !== undefined ? { testId } : {}),
    },
    label
  );
}

/**
 * The generic ErrorState primitive, for something that failed and is announced at once. A message
 * that stays in the page and is no failure, or one the user can close, is `callout()`.
 *
 * ```ts
 * errorState({ message: i18n.t('members.error'), testId: 'member.error' });
 * errorState({ message: c.error, layout: 'banner', testId: 'app.error' });
 * errorState({
 *   message: i18n.t('members.error'),
 *   actionLabel: 'Retry',
 *   actionPending: isRetrying(),
 *   secondaryActionLabel: 'Go back',
 *   onActionActivate: ({ action }) => (action === 'primary' ? retry() : goBack()),
 * });
 * ```
 */
export function errorState(options: ErrorStateOptions): TemplateResult {
  const { message, testId } = options;
  const hasActions = Boolean(options.actionLabel) || Boolean(options.secondaryActionLabel);
  return html`<div class=${errorStateClass(options)} role="alert" data-testid=${testId ?? nothing}>
    ${message}
    ${
      hasActions
        ? html`<div class="sb:mt-3 sb:flex sb:flex-wrap sb:items-center sb:justify-center sb:gap-2">
            ${errorStateActionButton(options, 'primary')}
            ${errorStateActionButton(options, 'secondary')}
          </div>`
        : nothing
    }
  </div>`;
}

// The written form: the tag is the box and the alert, and these style the author's children in it.
const writtenBase =
  'sb:[&:not([hidden])]:block sb:[&>[data-error-state-message]]:m-0 sb:[&>[data-error-state-actions]]:mt-3 sb:[&>[data-error-state-actions]]:flex sb:[&>[data-error-state-actions]]:flex-wrap sb:[&>[data-error-state-actions]]:items-center sb:[&>[data-error-state-actions]]:justify-center sb:[&>[data-error-state-actions]]:gap-2' +
  ' ' +
  WRITTEN_ACTION_LINK_CLASS;

/**
 * `<sb-error-state>`: {@link errorState} as an element. Activating a button fires `action-activate`,
 * which does not happen while that action is pending.
 */
export class ErrorStateElement extends /* @__PURE__ */ declaredElement(errorStateDeclaration) {
  protected override decorateTag(): Additions {
    if (this.control === null) return {};
    return {
      attributes: { 'data-testid': this.testId, role: 'alert' },
      class: cn(errorStateClass({ layout: this.layout }), writtenBase, this.rootClass),
    };
  }

  protected override template(): TemplateResult {
    return errorState({
      actionLabel: this.actionLabel,
      actionPending: this.actionPending,
      class: this.rootClass,
      layout: this.layout,
      message: this.message!,
      onActionActivate: this.#activate,
      secondaryActionLabel: this.secondaryActionLabel,
      secondaryActionPending: this.secondaryActionPending,
      testId: this.testId,
      testIds: this.testIds,
    });
  }

  readonly #activate = (detail: ErrorStateActionActivateDetail): void => {
    this.emit('action-activate', detail);
  };
}

/** StateBloom's default tag for the error state (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineErrorState} to register under another. */
export const ERROR_STATE_DEFAULT_TAG = 'sb-error-state';

/**
 * Register {@link ErrorStateElement} under `tag` (default {@link ERROR_STATE_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineErrorState(tag: `${string}-${string}` = resolveTag('error-state')): void {
  defineElement(tag, ErrorStateElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementEventMap {
    'action-activate': CustomEvent<ErrorStateActionActivateDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-error-state': ErrorStateElement;
  }
}
