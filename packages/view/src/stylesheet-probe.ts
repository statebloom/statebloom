// The class by which the stylesheet check of `@statebloom/ui` (packages/ui/src/stylesheet-check.ts) sees that a
// Tailwind build read this package, through its `@source` line. Tailwind reads the files of `dist`, so the class
// has to be written here; nothing imports this module, and no bundle has it.
export const VIEW_STYLES_PROBE = 'sb:[--sb-styles-view:1]';
