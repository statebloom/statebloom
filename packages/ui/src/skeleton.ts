// Skeleton primitive. A stateless lit-html template function (D2, §3):
// `skeleton(opts) => TemplateResult`. A decorative placeholder shape for content still loading; the
// three `shape`s cover the silhouettes a loading list/card/avatar typically needs. No domain
// concepts, no `data-*` state (ADR-0008: purely decorative).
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
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { cn } from './cn.js';

/** What `<sb-skeleton>` takes: its attribute and the shared options of `skeleton()`. */
export const skeletonDeclaration = /* @__PURE__ */ declareElement({
  display: 'contents',
  props: {
    /** The silhouette. */
    shape: { type: ['text', 'block', 'circle'], default: 'text' },
  },
  rootClass: true,
});

/** Shape axis: the three placeholder silhouettes a loading list/card/avatar needs. Named `shape`,
 * not `variant`: `variant` is the naming spine's visual weight (`primary`/`outline`/`ghost`/`subtle`),
 * and a skeleton has one weight and three outlines. */
export type SkeletonShape = ElementOptions<typeof skeletonDeclaration>['shape'];

/** Options for `skeleton()`. */
export interface SkeletonOptions extends FactoryOptions<typeof skeletonDeclaration> {
  /**
   * Escape-hatch extra classes, merged last through `cn`; once `@statebloom/ui/merge` is loaded, a
   * conflicting utility beats the primitive's own (§9). Use this to override the default
   * width/height (e.g. `class: 'h-6 w-1/2'`).
   */
  readonly class?: string | undefined;
}

// `motion-reduce:animate-none`, as on `progress()`'s indeterminate bar: the placeholder stays a
// still muted shape when the user asks for reduced motion. Unlike a spinner, a still skeleton does
// not read as "hung", because it is a stand-in for content, not a progress signal.
const skeletonBase = 'animate-pulse motion-reduce:animate-none bg-surface-muted';

const skeletonShapes: Record<SkeletonShape, string> = {
  text: 'h-4 w-full rounded-control',
  block: 'h-24 w-full rounded-surface',
  circle: 'h-10 w-10 rounded-full',
};

/** Compose the resolved class string for a skeleton (exported for callers and tests). */
export function skeletonClass(options: SkeletonOptions = {}): string {
  const { shape = 'text', class: extra } = options;
  return cn(skeletonBase, skeletonShapes[shape], extra);
}

/**
 * The generic Skeleton primitive. Always `aria-hidden`: it is a decorative stand-in, never the
 * accessible loading announcement (pair it with a `spinner()` or a `role="status"` live region when one
 * is needed):
 *
 * ```ts
 * skeleton();                        // one text line
 * skeleton({ shape: 'circle' });     // an avatar placeholder
 * skeleton({ shape: 'block', class: 'h-40' }); // a card placeholder
 * ```
 */
export function skeleton(options: SkeletonOptions = {}): TemplateResult {
  // The type is written out because lit-analyzer cannot read the one derived from the declaration.
  const { testId }: { readonly testId?: string | undefined } = options;
  return html`<div
    class=${skeletonClass(options)}
    aria-hidden="true"
    data-testid=${testId ?? nothing}
  ></div>`;
}

/** `<sb-skeleton>`: {@link skeleton} as an element; without attributes it is one text line. */
export class SkeletonElement extends /* @__PURE__ */ declaredElement(skeletonDeclaration) {
  protected override template(): TemplateResult {
    return skeleton({ class: this.rootClass, shape: this.shape, testId: this.testId });
  }
}

/** StateBloom's default tag for the skeleton (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineSkeleton} to register under another. */
export const SKELETON_DEFAULT_TAG = 'sb-skeleton';

/**
 * Register {@link SkeletonElement} under `tag` (default {@link SKELETON_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineSkeleton(tag: `${string}-${string}` = resolveTag('skeleton')): void {
  defineElement(tag, SkeletonElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-skeleton': SkeletonElement;
  }
}
