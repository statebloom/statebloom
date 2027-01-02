// How big the target of a control is, as class fragments (WCAG 2.2 SC 2.5.8 and 2.5.5).
//
// The floor is `--sb-target-min` from `tokens.css`: 24px, which is SC 2.5.8 (AA), and 44px, which is SC
// 2.5.5 (AAA), where any pointer is coarse. The fallback keeps the AA floor in an application that has
// the classes without `tokens.css`. `pnpm check:gallery` measures every target of the gallery: against
// 24px at the default density and at `data-density="compact"`, and against 44px with a coarse pointer.
//
// Why a floor beside the `h-*`, `p-*` and `size-*` steps
// ------------------------------------------------------
// Tailwind writes every spacing step as `calc(var(--spacing) * N)`, and `data-density="compact"` or a
// `--spacing` of the application makes them smaller: `h-6` goes from 24px to 19.2px and `h-7` from 28px to
// 22.4px at 0.2rem. A larger step would buy room by making the default larger too, and the next value of
// `--spacing` would fall through again. The floor does not follow `--spacing`, and it changes nothing
// where the step is already larger.
//
// Why block and inline are separate exports
// -----------------------------------------
// They are not interchangeable, and applying both by reflex is a bug. A flex item's default
// `min-width: auto` resolves to its content-based minimum size; an explicit `min-width` replaces that
// automatic content floor, which can let a text-bearing control squeeze below its own label instead
// of holding it. So the inline floor is for controls whose inline size is at risk and whose content
// is a single icon glyph (square icon-only shells: `p-1.5`/`h-7 w-7`), never for text buttons, whose
// measured inline size clears 24px through padding and label alone.
export const TARGET_SIZE_MIN_BLOCK_CLASS = 'sb:min-h-[var(--sb-target-min,24px)]';
/** Inline-axis counterpart of `TARGET_SIZE_MIN_BLOCK_CLASS`. */
export const TARGET_SIZE_MIN_INLINE_CLASS = 'sb:min-w-[var(--sb-target-min,24px)]';

/** Both axes, for square, icon-only pointer targets. See the inline/block note in this file's header. */
export const TARGET_SIZE_MIN_CLASS = `${TARGET_SIZE_MIN_BLOCK_CLASS} ${TARGET_SIZE_MIN_INLINE_CLASS}`;

/**
 * The AA floor alone, for a target that keeps its size with a coarse pointer: a breadcrumb link, which
 * is text, and the switch's track and the slider's thumb, whose row or track takes the press.
 */
export const TARGET_SIZE_FIXED_BLOCK_CLASS = 'sb:min-h-[24px]';

/**
 * For the `<label>` of a small box. With a fine pointer the row is as high as its text and SC 2.5.8 holds
 * by spacing. With a coarse one padding makes one line of it as high as the token.
 */
export const TARGET_ROW_CLASS =
  'sb:any-pointer-coarse:py-[calc((var(--sb-target-min,44px)-1lh)/2)]';

/**
 * For a plain link the author wrote in the action `<div>` of `sb-callout`, `sb-empty-state` or
 * `sb-error-state`: 4px of padding above and below makes its target 24px high, and the margin takes
 * the room back, so nothing moves when the element is defined. A link with a class of its own, such as
 * `buttonClass()`, keeps its own size.
 */
export const WRITTEN_ACTION_LINK_CLASS =
  'sb:[&>div>a:not([class])]:py-[4px] sb:[&>div>a:not([class])]:-my-[4px]';
