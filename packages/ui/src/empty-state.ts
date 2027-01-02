// EmptyState primitive. A stateless lit-html template function (D2, §3):
// `emptyState(opts) => TemplateResult`. One dashed-border-box shape for "no data" renders. Two
// `size`s: `lg` (icon + heading + body, for list views) and `sm` (a single compact line, for
// settings-panel-style lists). No domain concepts: copy, icon and any action button are all
// supplied by the caller (already translated at the call site), so this stays generic.
//
// `announce` speaks the text through the shared `announce()` regions. It is off by default: an empty
// state that is part of the page as it loads is read in place.
import {
  type Additions,
  declaredElement,
  declareElement,
  type ElementContent,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  html,
  nothing,
  ref,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { announcesContent } from './announce-content.js';
import { cn } from './cn.js';
import { WRITTEN_ACTION_LINK_CLASS } from './target-size.js';

/** Size axis of `emptyState()`: two steps of the naming spine's `sm`/`md`/`lg` scale, with the same
 * meaning as everywhere else (`lg` is the bigger box). There is no `md` step because there is no
 * look between "a list view's whole body" and "one compact line"; the default is `lg`, not `md`,
 * for the same reason. */
export type EmptyStateSize = 'lg' | 'sm';

/** The title's heading rank. Heading levels must not skip, so the caller picks the one
 * that follows its own outline; `1` is excluded because an empty state is never the page title. */
export type EmptyStateHeadingLevel = 2 | 3 | 4 | 5 | 6;

/** What `<sb-empty-state>` takes: its attributes, its properties and the shared options of
 * `emptyState()`. */
export const emptyStateDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  props: {
    /** The title, as a heading. An attribute takes text; the property also takes a template or a
     * DOM element. */
    heading: { type: 'string', rich: true },
    /** A sentence under the title. The property also takes a template or a DOM element. */
    description: { type: 'string', rich: true },
    /** Rank of the heading, 2 to 6. Heading levels must not skip, so pick the one that follows the
     * page's outline; an empty state is never the page title. The element defaults to `3`, so that
     * markup without the attribute still shows its message; `emptyState()` requires it. */
    headingLevel: {
      default: 3,
      validate: (level: number) => [2, 3, 4, 5, 6].includes(level),
    },
    /** `lg` (icon, heading and body) or `sm` (one compact line). */
    size: { type: ['lg', 'sm'], default: 'lg' },
    /**
     * Announce the title and description to screen readers, politely, when the empty state appears
     * and when a render changes their text. Set it when it answers something the user did, such as a filter
     * or a search that matches nothing. The action is not announced.
     */
    announce: false,
  },
  properties: {
    /** A rendered icon, such as `icon('Users', { size: 'lg' })`, shown dimmed above the title. */
    icon: undefined as ElementContent | undefined,
    /** A trailing control, such as a `<button>`. */
    action: undefined as ElementContent | undefined,
  },
  required: ['heading'],
  rootClass: true,
  control: {
    authored: '[data-empty-state-heading]',
    markup: '<h3 data-empty-state-heading>…</h3>',
    native: ['heading', 'description'],
    rendered: '[data-empty-state-action] > *',
  },
});

/** Options for `emptyState()`. */
export interface EmptyStateOptions extends Omit<
  FactoryOptions<typeof emptyStateDeclaration>,
  'headingLevel'
> {
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9).
   */
  readonly class?: string | undefined;
  /** Heading rank of the title. There is no default: only the caller knows the outline around it.
   * See {@link EmptyStateHeadingLevel}. */
  readonly headingLevel: EmptyStateHeadingLevel;
}

const emptyStateBase =
  'sb:flex sb:flex-col sb:items-center sb:justify-center sb:border sb:border-dashed sb:border-border sb:rounded-surface sb:bg-surface sb:text-center';

const emptyStateSizes: Record<EmptyStateSize, string> = {
  lg: 'sb:p-12',
  sm: 'sb:p-6',
};

const descriptionClass = 'sb:m-0 sb:text-sm sb:text-text-muted sb:max-w-[60ch] sb:text-start';

const titleClasses: Record<EmptyStateSize, string> = {
  lg: 'sb:mt-0 sb:mb-2 sb:text-lg sb:font-semibold sb:text-app-fg',
  // Upright, in the muted (not soft) text tone: easier to scan than italic soft text, and
  // consistent with `lg`'s upright title.
  sm: 'sb:m-0 sb:text-sm sb:font-normal sb:text-text-muted',
};

/** Compose the resolved class string for an empty state (exported for callers and tests). */
export function emptyStateClass(options: Pick<EmptyStateOptions, 'class' | 'size'> = {}): string {
  const { size = 'lg', class: extra } = options;
  return cn(emptyStateBase, emptyStateSizes[size], extra);
}

// The written form: the tag is the box, and these style the author's children in it.
const writtenBase =
  'sb:[&:not([hidden])]:flex sb:[&>[data-empty-state-icon]]:mb-4 sb:[&>[data-empty-state-icon]]:opacity-40 sb:[&>[data-empty-state-description]]:m-0 sb:[&>[data-empty-state-description]]:text-sm sb:[&>[data-empty-state-description]]:text-text-muted sb:[&>[data-empty-state-description]]:max-w-[60ch] sb:[&>[data-empty-state-description]]:text-start sb:[&>[data-empty-state-action]]:mt-4' +
  ' ' +
  WRITTEN_ACTION_LINK_CLASS;

const writtenTitles: Record<EmptyStateSize, string> = {
  lg: 'sb:[&>[data-empty-state-heading]]:mt-0 sb:[&>[data-empty-state-heading]]:mb-2 sb:[&>[data-empty-state-heading]]:text-lg sb:[&>[data-empty-state-heading]]:font-semibold sb:[&>[data-empty-state-heading]]:text-app-fg',
  sm: 'sb:[&>[data-empty-state-heading]]:m-0 sb:[&>[data-empty-state-heading]]:text-sm sb:[&>[data-empty-state-heading]]:font-normal sb:[&>[data-empty-state-heading]]:text-text-muted',
};

const WRITTEN_PARTS =
  ':scope > [data-empty-state-heading], :scope > [data-empty-state-description]';

/** The title and the description: the icon and the action sit in a `<div>` of their own. */
const ANNOUNCED_PARTS = ':scope > :not(div)';

// lit-html cannot bind a tag name (`<h${level}>` is not a valid template), so each rank is its own
// static template.
function emptyStateHeading(
  level: EmptyStateHeadingLevel,
  className: string,
  title: ElementContent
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
 *   heading: i18n.t('members.empty.title'),
 *   headingLevel: 2,
 *   description: i18n.t('members.empty.body'),
 *   testId: 'member.empty',
 * });
 * emptyState({ size: 'sm', heading: i18n.t('crews.empty'), headingLevel: 3 });
 * emptyState({
 *   announce: true, // the user filtered the list down to nothing
 *   heading: i18n.t('members.noMatch'),
 *   headingLevel: 2,
 *   action: button({ onClick: clearFilters }, i18n.t('filters.clear')),
 * });
 * ```
 */
export function emptyState(options: EmptyStateOptions): TemplateResult {
  const { heading, testId, icon, description, action, size = 'lg', headingLevel } = options;
  return html`<div
    class=${emptyStateClass(options)}
    data-testid=${testId ?? nothing}
    ${ref(options.announce ? announcesContent(ANNOUNCED_PARTS) : undefined)}
  >
    ${icon ? html`<div class="sb:mb-4 sb:opacity-40">${icon}</div>` : nothing}
    ${emptyStateHeading(headingLevel, titleClasses[size], heading)}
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
      description ? html`<p class=${descriptionClass}>${description}</p>` : nothing
    }
    ${action ? html`<div class="sb:mt-4">${action}</div>` : nothing}
  </div>`;
}

/** `<sb-empty-state>`: {@link emptyState} as an element. With `announce` it speaks the title and
 * description when it appears and when they change. */
export class EmptyStateElement extends /* @__PURE__ */ declaredElement(emptyStateDeclaration) {
  public override attributeChangedCallback(
    name: string,
    old: string | null,
    value: string | null
  ): void {
    super.attributeChangedCallback(name, old, value);
    // One that is shown again is announced again.
    if (name === 'hidden') this.requestUpdate();
  }

  protected override decorateTag(): Additions {
    if (this.control === null) return {};
    return {
      attributes: { 'data-testid': this.testId },
      class: cn(
        emptyStateBase,
        emptyStateSizes[this.size],
        writtenBase,
        writtenTitles[this.size],
        this.rootClass
      ),
    };
  }

  protected override updated(): void {
    if (this.control !== null && this.announce) announcesContent(WRITTEN_PARTS)(this);
  }

  protected override template(): TemplateResult {
    return emptyState({
      action: this.action,
      announce: this.announce,
      class: this.rootClass,
      description: this.description,
      heading: this.heading!,
      headingLevel: this.headingLevel as EmptyStateHeadingLevel,
      icon: this.icon,
      size: this.size,
      testId: this.testId,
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
