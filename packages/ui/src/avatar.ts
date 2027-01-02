// Avatar primitive: an image with fallback to initials or a person icon. Renders an `<img>` when `src`
// is provided and the image loads; if the image is missing, fails to load, or `src` is unset, shows
// a fallback: either `initials` text (if provided) or a person icon.
//
// An `<img>` the author wrote in the tag shows without scripts. It stays where it is: the tag is then the
// box, and when the image cannot be shown the element hides it, draws the fallback after it and takes
// the image's `alt` as its own name.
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
  type Additions,
  type ControlAdditions,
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
  control: {
    authored: 'img',
    markup: '<img alt="…">',
    native: ['alt', 'src'],
    // It renders no control.
    rendered: ':not(*)',
  },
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

// The written form: the tag is the box around the author's `<img>`.
const writtenBase =
  'sb:[&:not([hidden])]:inline-flex sb:align-top sb:shrink-0 sb:items-center sb:justify-center sb:overflow-hidden sb:rounded-full sb:bg-surface-muted sb:text-app-fg sb:[&_img]:h-full sb:[&_img]:w-full sb:[&_img]:object-cover';

/** What an authored `<img>` asks the browser for, to tell one failed request from the next. */
const requested = (image: Element): string =>
  `${image.getAttribute('src')} ${image.getAttribute('srcset')}`;

/**
 * `<sb-avatar>`: an image with a text-initials fallback. Write the `<img alt>` inside the tag to show
 * it without scripts; `alt` and `src` are then the image's own.
 *
 * ```html
 * <sb-avatar initials="MO"><img src="/maya.jpg" alt="Maya Okafor" width="40" height="40"></sb-avatar>
 * ```
 */
export class AvatarElement extends /* @__PURE__ */ declaredElement(avatarDeclaration) {
  /** The `src` whose load failed, so that an unchanged one is not requested again; for an authored
   * `<img>`, what it had asked for. */
  #failedSrc: string | null = null;
  /** The request of an authored `<img>` that was over before the element could hear it fail. */
  #decoded: string | undefined;

  public constructor() {
    super();
    // `error` does not bubble, and an authored `<img>` is not one the element can bind to.
    this.addEventListener('error', this.#onAuthoredError, true);
  }

  protected override decorateTag(): Additions {
    const image = this.control;
    if (image === null) return {};
    const failed = requested(image) === this.#failedSrc;
    const alt: string = this.alt ?? '';
    return {
      attributes: {
        'aria-hidden': failed && alt === '' ? 'true' : undefined,
        'aria-label': failed && alt !== '' ? alt : undefined,
        'data-testid': this.testId,
        role: failed && alt !== '' ? 'img' : undefined,
      },
      class: cn(writtenBase, sizeClasses[this.size as AvatarSize], this.rootClass),
    };
  }

  protected override decorate(control: HTMLElement): ControlAdditions {
    const image = control as HTMLImageElement;
    const request = requested(image);
    const failed = request === this.#failedSrc;
    if (!failed) this.#checkLoaded(image, request);
    return {
      // Nothing is set: a change of these is a new request or a new name, so they are watched.
      attributes: { alt: undefined, src: undefined, srcset: undefined },
      class: failed ? 'sb:hidden' : '',
      content: failed ? this.#fallback() : nothing,
    };
  }

  /** An image in the page's HTML may have failed before the element was there to hear it. */
  #checkLoaded(image: HTMLImageElement, request: string): void {
    // `naturalWidth` is also 0 for an SVG image without a size, which `decode()` accepts.
    if (!image.complete || image.naturalWidth > 0 || request === this.#decoded) return;
    this.#decoded = request;
    void image.decode().catch(() => {
      if (requested(image) === request) this.#fail(request);
    });
  }

  #fail(request: string | null): void {
    this.#failedSrc = request;
    this.requestUpdate();
  }

  readonly #onAuthoredError = (event: Event): void => {
    const image = this.control;
    if (image !== null && event.target === image) this.#fail(requested(image));
  };

  /** Initials text or the person icon (see file header). */
  #fallback(): TemplateResult {
    const { initials } = this;
    return initials
      ? html`<span aria-hidden="true">${initials}</span>`
      : iconWithFallback(
          'User',
          svg`<path d="M7 8a5 5 0 1 0 10 0a5 5 0 1 0-10 0M20 21a8 8 0 0 0-16 0" />`,
          { size: sizeToIconSize[this.size as AvatarSize] }
        );
  }

  protected override template(): TemplateResult {
    const { src, testId } = this;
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

    // Fallback case, in the same sized container.
    const fallbackContent = this.#fallback();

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
    this.#fail((event.currentTarget as HTMLImageElement).getAttribute('src'));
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
