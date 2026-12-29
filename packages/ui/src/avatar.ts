// Avatar primitive: an image with fallback to initials or a person icon. Renders an `<img>` when `src`
// is provided and the image loads; if the image is missing, fails to load, or `src` is unset, shows
// a fallback: either `initials` text (if provided) or a person icon.
//
// Implemented as an element, not a template function, because avatar has stateful internal
// behavior: it tracks which image `src` failed to load in a private field that drives the
// fallback/image rendering decision. A stateless template function would need to expose load state
// to the caller. So `avatar()` returns the tag.
//
// **ARIA and decorative-vs-meaningful handling:** Avatar distinguishes between decorative and
// meaningful alt text per WAI-ARIA conventions:
//
//   - **Meaningful** (`alt` non-empty): in the image case the img element carries the alt text (the
//     img's own alt is the accessible name; the host needs no additional role). In the fallback case
//     the container gets `role="img"` + `aria-label=${alt}` so the element is named; the
//     initials/icon inside are marked `aria-hidden="true"` so they are not spelled out separately.
//
//   - **Decorative** (`alt` absent/empty): in the image case the img element has an empty alt=""
//     (the empty alt attribute is required; omitting it is incorrect). In the fallback case the
//     container gets `aria-hidden="true"` so neither initials nor icon are announced.
//
// **Icon fallback:** the host's `User` icon where `registerIcons` has one when the avatar draws, else
// a glyph of its own. An avatar from plain HTML needs no catalog (ADR-0041), and a framework that sets
// the properties after it inserts the element shows this state first, whatever `initials` it gives.
//
// Size axis (`sm | md | lg`) maps to height/width Tailwind utilities plus matching text sizes,
// following the button.ts pattern.
import {
  declaredElement,
  declareElement,
  elementFactory,
  iconWithFallback,
  type ElementOptions,
} from '@statebloom/view/element';
import {
  defineElement,
  html,
  type IconSize,
  nothing,
  svg,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { cn } from './cn.js';

/** What `<sb-avatar>` and `avatar()` take. */
export const avatarDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  props: {
    /** Accessible name. Present and non-empty: meaningful (`role="img"` in the fallback case);
     * absent or empty: decorative (the fallback gets `aria-hidden`), per WAI-ARIA conventions. */
    alt: { type: 'string' },
    /** Image URL. Without it the fallback shows directly, with no `<img>`. */
    src: { type: 'string' },
    /** Fallback text when there is no usable image, such as "JP". The caller decides the format. */
    initials: { type: 'string' },
    /** sm is 2rem, md 2.5rem and lg 3rem. */
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
  },
  rootClass: true,
});

/** Size axis of `avatar()`. */
export type AvatarSize = ElementOptions<typeof avatarDeclaration>['size'];

const sizeClasses: Record<AvatarSize, string> = {
  sm: 'sb:h-8 sb:w-8 sb:text-xs',
  md: 'sb:h-10 sb:w-10 sb:text-sm',
  lg: 'sb:h-12 sb:w-12 sb:text-base',
};

const sizeToIconSize: Record<AvatarSize, IconSize> = {
  sm: 'sm',
  md: 'md',
  lg: 'lg',
};

const containerBase =
  'sb:inline-flex sb:shrink-0 sb:items-center sb:justify-center sb:overflow-hidden sb:rounded-full sb:bg-surface-muted sb:text-app-fg';

/** `<sb-avatar>`: an image with a text-initials fallback. */
export class AvatarElement extends /* @__PURE__ */ declaredElement(avatarDeclaration) {
  /** The `src` whose load failed, so that an unchanged one is not requested again. */
  #failedSrc: string | null = null;

  protected override template(): TemplateResult {
    const { initials, src, testId } = this;
    const size: AvatarSize = this.size;
    const alt: string = this.alt ?? '';
    const isMeaningful = alt.length > 0;
    // The sized, round, clipping container wraps both the image and the fallback, so an image
    // avatar is a sized circle, not an unsized/unclipped raw <img> (the size/rounded/overflow classes
    // must not live only on the fallback branch). `root-class` is merged last per the override
    // contract.
    const containerClasses = cn(containerBase, sizeClasses[size], this.rootClass);

    // Image case: the <img> carries the accessible name itself (a meaningful `alt`, or `alt=""` for a
    // decorative image, which AT correctly ignores), so the wrapping container stays purely
    // presentational (no role / aria-*). Adding role="img"+aria-label here too would double up the
    // naming against the img's own alt.
    if (src && src !== this.#failedSrc) {
      return html`<div class=${containerClasses} data-testid=${testId ?? nothing}>
        <img
          alt=${alt}
          class="sb:h-full sb:w-full sb:object-cover"
          decoding="async"
          loading="lazy"
          src=${src}
          @error=${this.#onImageError}
        />
      </div>`;
    }

    // Fallback case: initials text or the person icon (see file header), in the same sized container.
    const fallbackContent: TemplateResult = initials
      ? html`<span aria-hidden="true">${initials}</span>`
      : iconWithFallback(
          'User',
          svg`<path d="M7 8a5 5 0 1 0 10 0a5 5 0 1 0-10 0M20 21a8 8 0 0 0-16 0" />`,
          { size: sizeToIconSize[size] }
        );

    // ARIA: meaningful alt makes the container the named image (role="img" + aria-label) with its
    // inner content hidden; decorative hides the whole container from AT.
    if (isMeaningful) {
      return html`<div
        aria-label=${alt}
        class=${containerClasses}
        data-testid=${testId ?? nothing}
        role="img"
      >
        ${fallbackContent}
      </div>`;
    }
    return html`<div aria-hidden="true" class=${containerClasses} data-testid=${testId ?? nothing}>
      ${fallbackContent}
    </div>`;
  }

  readonly #onImageError = (event: Event): void => {
    // Read the failing element's own src so a late `error` from a superseded <img> cannot mark the
    // current src as failed.
    this.#failedSrc = (event.currentTarget as HTMLImageElement).getAttribute('src');
    this.requestUpdate();
  };
}

/**
 * `<sb-avatar>` for a lit template:
 *
 * ```ts
 * avatar({ alt: 'Maya Okafor', initials: 'MO', src: maya.photo });
 * ```
 */
export const avatar = /* @__PURE__ */ elementFactory(AvatarElement, 'avatar');

/** StateBloom's default tag for the avatar (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag
 * to {@link defineAvatar} to register under another. */
export const AVATAR_DEFAULT_TAG = 'sb-avatar';

/**
 * Register {@link AvatarElement} under `tag` (default {@link AVATAR_DEFAULT_TAG}). Registration is
 * caller-invoked rather than a module-load side effect, so the module stays tree-shakeable; mirrors
 * @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and idempotent via `defineElement`.
 */
export function defineAvatar(tag: `${string}-${string}` = resolveTag('avatar')): void {
  defineElement(tag, AvatarElement);
}

// The default-prefix tag, so `document.createElement('sb-avatar')` and `querySelector`
// return the element type. A host registering under another prefix declares its own.
declare global {
  interface HTMLElementTagNameMap {
    'sb-avatar': AvatarElement;
  }
}
