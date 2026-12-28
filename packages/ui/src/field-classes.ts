// The classes of a single-line text field, shared by `input.ts` and `number-input.ts`.

// The height is a minimum (`control-size.ts`), so a value is never cut when its line is taller than the
// room: 16px type at compact density, or the text spacing of SC 1.4.12.
export const fieldBase =
  'font-[family-name:inherit] flex w-full rounded-control border bg-surface text-app-fg placeholder:text-text-soft focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';

// size → padding and type size. Shared by the bare `<input>` and the `<input>` inside an addon wrapper.
// Every size is 16px below `md` (`text-base`): iOS Safari zooms the page when a focused field computes
// under 16px. `sm` and `md` step down to `text-sm` from `md` up; `lg` stays `text-base`. The browser
// centers the one line of an `<input>`, so the block padding only has to leave it room.
export const fieldSizes: Record<'lg' | 'md' | 'sm', string> = {
  sm: 'px-3 py-0.5 text-base md:text-sm',
  md: 'px-3 py-0.5 text-base md:text-sm',
  lg: 'px-4 py-0.5 text-base',
};

// `forced-colors:border-dashed`: `border-destructive` vs. `border-border-control` is a color-only
// distinction, and both resolve to the same forced-colors border color once the author's palette is
// replaced. `border-style` is not color-adjusted, so a dashed border stays the invalid signal even when
// the color channel collapses (`aria-invalid` carries it for the accessibility tree). The border sits
// on the `<input>` without an addon and on the wrapper with one.
export const fieldBorderClass = (invalid: boolean): string =>
  invalid ? 'border-2 border-destructive forced-colors:border-dashed' : 'border-border-control';
