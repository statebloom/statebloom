// EmptyState primitive. A stateless lit-html template function (D2, §3):
// `emptyState(opts) => TemplateResult`. One dashed-border-box shape for "no data" renders. Two
// `size`s: `lg` (icon + heading + body, for list views) and `sm` (a single compact line, for
// settings-panel-style lists). No domain concepts: copy, icon and any action button are all
// supplied by the caller (already translated at the call site), so this stays generic.
//
// `announce` speaks the text through the shared `announce()` regions. It is off by default: an empty
// state that is part of the page as it loads is read in place.
import {
  defineElement,
  html,
  nothing,
  ref,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { announcesContent } from './announce-content.js';
import { cn } from './cn.js';
import {
  contentOption,
  contentTemplate,
  type ElementContent,
  TemplateElement,
} from './configuration-element.js';

/** Size axis of `emptyState()`: two steps of the naming spine's `sm`/`md`/`lg` scale, with the same
 * meaning as everywhere else (`lg` is the bigger box). There is no `md` step because there is no
 * look between "a list view's whole body" and "one compact line"; the default is `lg`, not `md`,
 * for the same reason. */
export type EmptyStateSize = 'lg' | 'sm';

/** The title's heading rank. Heading levels must not skip, so the caller picks the one
 * that follows its own outline; `1` is excluded because an empty state is never the page title. */
export type EmptyStateHeadingLevel = 2 | 3 | 4 | 5 | 6;

/** Options for `emptyState()`. */
export interface EmptyStateOptions {
  /** An optional trailing control, e.g. `button({...}, 'Clear filters')`. */
  readonly action?: TemplateResult;
  /**
   * Announce the title and description to screen readers, politely, when the empty state appears and
   * when a render changes their text. Pass `true` when it answers something the user did, such as a
   * filter or a search that matches nothing. Default `false`. The action is not announced.
   */
  readonly announce?: boolean;
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string;
  readonly description?: string | TemplateResult;
  /** Heading rank of the title, default `3`. See {@link EmptyStateHeadingLevel}. */
  readonly headingLevel?: EmptyStateHeadingLevel;
  /** A rendered icon, e.g. `icon('Users', { size: 'lg' })`, shown dimmed above the title. */
  readonly icon?: TemplateResult;
  /** `lg` (icon + heading + body, default) or `sm` (one compact line). */
  readonly size?: EmptyStateSize;
  /** Passthrough to `data-testid`, the codebase-wide E2E/unit selector hook. */
  readonly testId?: string;
  readonly title: string | TemplateResult;
}

const emptyStateBase =
  'flex flex-col items-center justify-center border border-dashed border-border rounded-surface bg-surface text-center';

const emptyStateSizes: Record<EmptyStateSize, string> = {
  lg: 'p-12',
  sm: 'p-6',
};

const titleClasses: Record<EmptyStateSize, string> = {
  lg: 'text-lg font-semibold text-app-fg mb-2',
  // Upright, in the muted (not soft) text tone: easier to scan than italic soft text, and
  // consistent with `lg`'s upright title.
  sm: 'text-sm text-text-muted',
};

/** Compose the resolved class string for an empty state (exported for callers and tests). */
export function emptyStateClass(options: EmptyStateOptions): string {
  const { size = 'lg', class: extra } = options;
  return cn(emptyStateBase, emptyStateSizes[size], extra);
}

/** The title and the description: the icon and the action sit in a `<div>` of their own. */
const ANNOUNCED_PARTS = ':scope > :not(div)';

// lit-html cannot bind a tag name (`<h${level}>` is not a valid template), so each rank is its own
// static template.
function emptyStateHeading(
  level: EmptyStateHeadingLevel,
  className: string,
  title: string | TemplateResult
): TemplateResult {
  switch (level) {
    case 2:
      return html`<h2 class=${className}>${title}</h2>`;
    case 3:
      return html`<h3 class=${className}>${title}</h3>`;
    case 4:
      return html`<h4 class=${className}>${title}</h4>`;
    case 5:
      return html`<h5 class=${className}>${title}</h5>`;
    case 6:
      return html`<h6 class=${className}>${title}</h6>`;
  }
}

/**
 * The generic EmptyState primitive. Options-first (§3):
 *
 * ```ts
 * emptyState({
 *   icon: icon('Users', { size: 'lg' }),
 *   title: i18n.t('members.empty.title'),
 *   description: i18n.t('members.empty.body'),
 *   testId: 'member.empty',
 * });
 * emptyState({ size: 'sm', title: i18n.t('crews.empty'), testId: 'crews.empty' });
 * emptyState({
 *   announce: true, // the user filtered the list down to nothing
 *   title: i18n.t('members.noMatch'),
 *   action: button({ on: { click: clearFilters } }, i18n.t('filters.clear')),
 * });
 * ```
 */
export function emptyState(options: EmptyStateOptions): TemplateResult {
  const { icon, title, description, action, testId, size = 'lg', headingLevel = 3 } = options;
  return html`<div
    class=${emptyStateClass(options)}
    data-testid=${testId ?? nothing}
    ${ref(options.announce ? announcesContent(ANNOUNCED_PARTS) : undefined)}
  >
    ${icon ? html`<div class="mb-4 opacity-40">${icon}</div>` : nothing}
    ${emptyStateHeading(headingLevel, titleClasses[size], title)}
    ${
      // The container keeps `text-center` (the title and action want it), but a description
      // sentence, unlike a title or a button label, can run long (e.g. `capacity.empty.body`,
      // 163 chars/22 words), and center-set text reads badly past a short label. `max-w-[60ch]`
      // bounds it to a normal reading measure; the container's `flex items-center` centers it as a
      // block at that bounded width, so no extra centering utility is needed here. `text-start`
      // overrides the inherited center alignment so wrapped lines are ragged rather than centered.
      // Applied unconditionally, not gated on `size`: `description` renders outside any size check,
      // and `sm` call sites pass descriptions too, so there is no size for which an unbounded
      // center-set description is the desired result.
      description
        ? html`<p class="text-sm text-text-muted max-w-[60ch] text-start">${description}</p>`
        : nothing
    }
    ${action ? html`<div class="mt-4">${action}</div>` : nothing}
  </div>`;
}

/** Configuration for `<sb-empty-state>`: the options of {@link emptyState}, whose regions can also be
 * DOM elements. */
export interface EmptyStateConfiguration extends Omit<
  EmptyStateOptions,
  'action' | 'description' | 'icon' | 'title'
> {
  /** An optional trailing control, e.g. a `<button>` or an `<sb-button>`. */
  readonly action?: ElementContent;
  /** A sentence under the title. */
  readonly description?: ElementContent;
  /** An icon, shown dimmed above the title. */
  readonly icon?: ElementContent;
  /** The text of the heading. */
  readonly title: ElementContent;
}

/** `<sb-empty-state>`: {@link emptyState} as an element. With `announce: true` it speaks the title and
 * description when it appears and when a new configuration changes them. */
export class EmptyStateElement extends TemplateElement<EmptyStateConfiguration> {
  protected template(configuration: EmptyStateConfiguration): TemplateResult {
    const { action, description, icon, title, ...options } = configuration;
    return emptyState({
      ...options,
      ...(action ? { action: contentTemplate(action) } : {}),
      ...(description ? { description: contentOption(description) } : {}),
      ...(icon ? { icon: contentTemplate(icon) } : {}),
      title: contentOption(title),
    });
  }
}

/** StateBloom's default tag for the empty state (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineEmptyState} to register under another. */
export const EMPTY_STATE_DEFAULT_TAG = 'sb-empty-state';

/**
 * Register {@link EmptyStateElement} under `tag` (default {@link EMPTY_STATE_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineEmptyState(tag: `${string}-${string}` = resolveTag('empty-state')): void {
  defineElement(tag, EmptyStateElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-empty-state': EmptyStateElement;
  }
}
