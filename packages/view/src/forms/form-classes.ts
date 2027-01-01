// The class strings the form primitives share. A module of its own, so that `fieldArray()` and
// `formErrorSummary()` do not load the form-associated element.

/** Shared Tailwind class strings for form controls/buttons/errors, used by the form-associated element,
 * `field-array.ts` and `form-error-summary.ts`, so that they look alike. `field.ts` writes its own
 * label, hint and error classes. */
// Sizing policy for SC 1.4.12 Text Spacing (AA); the full rule is the "Text-bearing control sizing
// (SC 1.4.12)" section of `guides/design-system-authoring.md`: every height but that of `.select` is a minimum. `.button`,
// `.input` and `.select` are as high as a medium button of `@statebloom/ui`, `--sb-control-md`, and
// never under `--sb-target-min`.
export const formClasses = {
  button:
    'sb:inline-flex sb:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:items-center sb:justify-center sb:rounded-control sb:px-4 sb:py-1 sb:font-[family-name:inherit] sb:text-[length:inherit] sb:leading-[inherit] sb:font-medium sb:transition-colors sb:enabled:active:translate-y-px sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-[color:var(--sb-focus-ring)] sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-[color:var(--sb-surface)] sb:disabled:pointer-events-none sb:disabled:opacity-50',
  buttonGhost:
    'sb:border-0 sb:bg-transparent sb:text-[color:var(--sb-app-fg)] sb:hover:bg-[color:var(--sb-surface-muted)] sb:active:bg-[color:var(--sb-surface-muted)]',
  buttonOutline:
    'sb:border sb:border-[color:var(--sb-border-strong)] sb:bg-transparent sb:text-[color:var(--sb-app-fg)] sb:hover:bg-[color:var(--sb-surface-muted)] sb:active:bg-[color:var(--sb-surface-muted)]',
  // Forced colors replace the fill with the button face, so a transparent border, which they paint,
  // is what keeps the button's shape.
  buttonPrimary:
    'sb:border sb:border-transparent sb:bg-[color:var(--sb-accent-strong)] sb:text-[color:var(--sb-accent-contrast)] sb:hover:bg-[color:var(--sb-accent-strong-hover)] sb:active:bg-[color:var(--sb-accent-strong-hover)]',
  // The text color here must be `--sb-danger-soft-text` (ramp step 11), never `--sb-danger-strong`
  // (step 9). `-strong` is a solid-action token: it is guaranteed readable only as a fill behind
  // `--sb-danger-contrast` (guarantee G5) or as a border/shape (G4/G7), not as text on `--sb-danger-soft`
  // (step 3), where it measures 4.21:1 in the default theme and also fails Catppuccin Latte. Step 11
  // on step 3 is asserted >= 4.5:1 in light, dark, high-contrast, dark-high-contrast and the four
  // Catppuccin flavors by
  // `packages/ui/src/catppuccin-contrast.node.test.ts` and measures 6.09:1 in the default theme;
  // `field.ts` and `error-state.ts` use the same pairing. The
  // border stays `--sb-danger-strong`: a non-text pairing, so it keeps the error's visual prominence
  // without touching the readability guarantee.
  error:
    'sb:rounded-control sb:border sb:border-[color:var(--sb-danger-strong)] sb:bg-[color:var(--sb-danger-soft)] sb:p-3 sb:text-sm sb:text-[color:var(--sb-danger-soft-text)]',
  hint: 'sb:text-xs sb:text-[color:var(--sb-text-muted)]', // not-ui-text: a class list
  input:
    'sb:font-[family-name:inherit] sb:flex sb:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:w-full sb:rounded-control sb:border sb:border-[color:var(--sb-border-control)] sb:bg-[color:var(--sb-surface)] sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm sb:text-[color:var(--sb-app-fg)] sb:placeholder:text-[color:var(--sb-text-soft)] sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-[color:var(--sb-focus-ring)] sb:disabled:cursor-not-allowed sb:disabled:opacity-50',
  invalid: 'sb:border-[color:var(--sb-danger-strong)]',
  // The same visual treatment as `.invalid` above, but selector-gated rather than JS-toggled:
  // static in the class string, painted only while the browser's own `:user-invalid` matches
  // (post-interaction + currently invalid per native Constraint Validation, which
  // `applyValidityFromIssues`'s `setCustomValidity` mirroring keeps in sync with
  // `validationIssuesByField`; see that method). Tailwind 4 ships `user-invalid:` built in, so
  // no `@custom-variant` is needed (unlike `:state()`).
  userInvalid: 'sb:user-invalid:border-[color:var(--sb-danger-strong)]',
  // The inline per-field message. Same `--sb-danger-soft-text` (ramp step 11) reasoning as `.error`
  // above: never `--sb-danger-strong`, a solid-action token with no readability guarantee as text.
  // Sized like `.hint` (its non-error counterpart under a control) rather than like `.error`, which
  // is a boxed form-level banner.
  invalidText: 'sb:text-xs sb:font-medium sb:text-[color:var(--sb-danger-soft-text)]',
  // not-ui-text: utility classes
  label: 'sb:text-sm sb:font-semibold sb:text-[color:var(--sb-app-fg)]',
  // An outline rather than `.input`'s ring, in the same width and colour: Safari (macOS WebKit) does
  // not paint `box-shadow` on a natively drawn `<select>`, so a ring left it with no focus indicator.
  // `h-*`, because WebKit gives such a `<select>` its own height whatever the minimum is.
  select:
    'sb:font-[family-name:inherit] sb:flex sb:h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:w-full sb:rounded-control sb:border sb:border-[color:var(--sb-border-control)] sb:bg-[color:var(--sb-surface)] sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm sb:text-[color:var(--sb-app-fg)] sb:focus:outline-focus sb:focus:outline-[color:var(--sb-focus-ring)] sb:disabled:cursor-not-allowed sb:disabled:opacity-50',
  textarea:
    'sb:font-[family-name:inherit] sb:flex sb:min-h-27.5 sb:w-full sb:resize-y sb:rounded-control sb:border sb:border-[color:var(--sb-border-control)] sb:bg-[color:var(--sb-surface)] sb:px-3 sb:py-2 sb:text-base sb:md:text-sm sb:text-[color:var(--sb-app-fg)] sb:placeholder:text-[color:var(--sb-text-soft)] sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-[color:var(--sb-focus-ring)] sb:disabled:cursor-not-allowed sb:disabled:opacity-50',
} as const;
