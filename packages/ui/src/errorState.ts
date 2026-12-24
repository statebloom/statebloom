// ErrorState primitive: a stateless lit-html template function, `errorState(opts) =>
// TemplateResult`, rendering a view's typed `error` slot. `layout: 'page'` replaces a view's body
// with a centered block; `layout: 'banner'` is a compact strip above other content. Design
// reasoning: packages/ui/DESIGN.md, "errorState.ts".
//
// Rules:
//   - `role="alert"` is unconditional.
//   - The container uses the `danger-*` tokens, never the `destructive` alias (reserved for
//     destructive actions).
//   - Recovery actions are two typed fields, never an array or a markup slot: `action` renders
//     `variant: 'primary'`, then `secondaryAction` renders `variant: 'outline'`.
//   - Tone: both actions are `tone: 'neutral'`; a retry is neither destructive nor the error's verdict.
//   - Disabled vs `aria-disabled`: `ErrorStateAction.pending` is caller-owned and passed to
//     `button()`'s `loading` (`aria-busy` + `aria-disabled`, never native `disabled`), so the button
//     keeps focus and its tab-order place, and `button()` blocks a second click.
//   - `role="alert"` re-announcement: entering `pending` changes no text inside the alert, so it is
//     not announced again. An action's `label` must therefore not change during `pending`.
import {
  defineElement,
  html,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { contentOption, type ElementContent, TemplateElement } from './configuration-element.js';
import { button } from './button.js';

/** Layout of `errorState()`: an inline banner or a full page. The `layout` axis selects arrangement;
 * `variant` is the naming spine's visual weight (`primary`/`outline`/`ghost`/`subtle`). */
export type ErrorStateLayout = 'banner' | 'page';

/**
 * A typed recovery action. See packages/ui/DESIGN.md for why this is a structured object rather than an
 * arbitrary `TemplateResult` slot, and for the `pending` contract's full reasoning.
 */
export interface ErrorStateAction {
  /**
   * The visible and accessible label. Keep this constant across a `pending` transition; do not swap
   * it for e.g. "Retrying…" text (see the file header's `role="alert"` re-announcement reasoning).
   */
  readonly label: string;
  /** The recovery callback, e.g. re-run the failed load. Guarded by `button()`'s own loading/click
   * guard while `pending`, so it cannot double-fire from a repeat activation mid-flight. */
  readonly onActivate: () => void;
  /**
   * Caller-owned busy/in-flight flag; `errorState` has no internal state to hold this itself.
   * See the file header for the `disabled` vs. `aria-disabled` reasoning.
   */
  readonly pending?: boolean;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string;
}

/** Options for `errorState()`. */
export interface ErrorStateOptions {
  /**
   * The primary recovery action, e.g. retry. Rendered first in DOM/keyboard order via
   * `button({ variant: 'primary', tone: 'neutral' })`; see the file header for the tone reasoning.
   */
  readonly action?: ErrorStateAction;
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string;
  /** `page` (centered, replaces the view body, default) or `banner` (compact strip above content). */
  readonly layout?: ErrorStateLayout;
  readonly message: string | TemplateResult;
  /**
   * An optional secondary action, e.g. alternative navigation ("Go back"). Capped at exactly one by
   * being its own named field rather than an array: the hierarchy (rendered `variant: 'outline'`,
   * lower visual weight than `action`) and the max count (one) are both enforced by the structure
   * without relying on a call-site convention. Rendered after `action` in DOM/keyboard order.
   */
  readonly secondaryAction?: ErrorStateAction;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string;
}

// `forced-colors:` additions: `banner`'s visual weight is `bg-danger-soft`/`text-danger-soft-text`,
// two colors that forced-colors mode overrides to plain system colors, leaving an undecorated box
// indistinguishable from ordinary body copy except for its (unaffected) `role="alert"`: a real
// accessibility-tree signal, but no visual one for a sighted forced-colors user. `page` relies on
// `text-danger-soft-text` alone, the "color alone" case SC 1.4.1 flags. `border` + `underline` are
// forced-colors-safe channels (border-style and text-decoration-line are not color-adjusted); `page`
// gets `underline` since it already carries `font-medium` as its weight signal.
const errorStateLayouts: Record<ErrorStateLayout, string> = {
  banner:
    'rounded-control bg-danger-soft p-3 text-sm text-danger-soft-text forced-colors:border forced-colors:border-dashed',
  page: 'p-8 text-center font-medium text-danger-soft-text forced-colors:underline',
};

/** Compose the resolved class string for an error state (exported for callers and tests). */
export function errorStateClass(options: ErrorStateOptions): string {
  const { layout = 'page', class: extra } = options;
  return cn(errorStateLayouts[layout], extra);
}

/** Render one `ErrorStateAction` as a `button()` of the given emphasis. */
function errorStateActionButton(
  action: ErrorStateAction,
  variant: 'outline' | 'primary'
): TemplateResult {
  const { label, onActivate, pending = false, testId } = action;
  return button(
    {
      loading: pending,
      on: { click: onActivate },
      size: 'sm',
      tone: 'neutral',
      variant,
      ...(testId !== undefined ? { testId } : {}),
    },
    label
  );
}

/**
 * The generic ErrorState primitive:
 *
 * ```ts
 * errorState({ message: i18n.t('members.error'), testId: 'member.error' });
 * errorState({ message: c.error, layout: 'banner', testId: 'app.error' });
 * errorState({
 *   message: i18n.t('members.error'),
 *   action: { label: 'Retry', onActivate: retry, pending: isRetrying() },
 *   secondaryAction: { label: 'Go back', onActivate: goBack },
 * });
 * ```
 */
export function errorState(options: ErrorStateOptions): TemplateResult {
  const { message, testId, action, secondaryAction } = options;
  const hasActions = action !== undefined || secondaryAction !== undefined;
  return html`<div class=${errorStateClass(options)} role="alert" data-testid=${testId ?? nothing}>
    ${message}
    ${
      hasActions
        ? html`<div class="mt-3 flex flex-wrap items-center justify-center gap-2">
            ${action ? errorStateActionButton(action, 'primary') : nothing}
            ${secondaryAction ? errorStateActionButton(secondaryAction, 'outline') : nothing}
          </div>`
        : nothing
    }
  </div>`;
}

/** A recovery action of `<sb-error-state>`: {@link ErrorStateAction} with an optional callback, since
 * the element also dispatches `error-state-action`. */
export interface ErrorStateElementAction extends Omit<ErrorStateAction, 'onActivate'> {
  /** Called when the user activates the button, never while `pending`. */
  readonly onActivate?: () => void;
}

/** Configuration for `<sb-error-state>`. */
export interface ErrorStateConfiguration extends Omit<
  ErrorStateOptions,
  'action' | 'message' | 'secondaryAction'
> {
  /** The primary recovery action, e.g. retry. */
  readonly action?: ErrorStateElementAction;
  /** What went wrong: text, a DOM element or a template. */
  readonly message: ElementContent;
  /** An optional second action, e.g. "Go back". */
  readonly secondaryAction?: ErrorStateElementAction;
}

/** Detail of the `error-state-action` event of `<sb-error-state>`. */
export interface ErrorStateActionDetail {
  /** Which button was activated: `action` is `'primary'`, `secondaryAction` is `'secondary'`. */
  readonly action: 'primary' | 'secondary';
}

/**
 * `<sb-error-state>`: {@link errorState} as an element. Activating a button calls that action's
 * `onActivate` and dispatches `error-state-action`; neither happens while the action is `pending`.
 */
export class ErrorStateElement extends TemplateElement<ErrorStateConfiguration> {
  protected template(configuration: ErrorStateConfiguration): TemplateResult {
    const { action, message, secondaryAction, ...options } = configuration;
    return errorState({
      ...options,
      ...(action ? { action: { ...action, onActivate: this.#activatePrimary } } : {}),
      message: contentOption(message),
      ...(secondaryAction
        ? { secondaryAction: { ...secondaryAction, onActivate: this.#activateSecondary } }
        : {}),
    });
  }

  readonly #activatePrimary = (): void => {
    this.#activate('primary', this.configuration?.action);
  };

  readonly #activateSecondary = (): void => {
    this.#activate('secondary', this.configuration?.secondaryAction);
  };

  #activate(which: ErrorStateActionDetail['action'], action?: ErrorStateElementAction): void {
    action?.onActivate?.();
    this.dispatchEvent(
      new CustomEvent<ErrorStateActionDetail>('error-state-action', {
        bubbles: true,
        composed: true,
        detail: { action: which },
      })
    );
  }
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
    'error-state-action': CustomEvent<ErrorStateActionDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-error-state': ErrorStateElement;
  }
}
