// The height of a button, a field and a select trigger. One rule for all of them, so controls of one
// `size` line up in a row: the token `--sb-control-<size>`, and never less than the smallest target.
// The block padding of such a control is less than the floor leaves over. It shows only when text wraps.

/** Minimum block size per `size`: 32, 40 and 48px, or 25.6, 32 and 38.4px at compact density. */
export const CONTROL_MIN_BLOCK_CLASS = {
  sm: 'sb:min-h-[max(var(--sb-control-sm,2rem),var(--sb-target-min,24px))]',
  md: 'sb:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))]',
  lg: 'sb:min-h-[max(var(--sb-control-lg,3rem),var(--sb-target-min,24px))]',
} as const;
