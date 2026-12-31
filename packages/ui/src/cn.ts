// The styled layer's class-merge helper. `@statebloom/ui`'s factories compose a base class string
// with an optional consumer `class` override, and pass the consumer's `class` last, so on a Tailwind
// conflict (`px-3` vs a consumer's `px-6`) a registered `tailwind-merge` keeps the last value and
// the override wins.
//
// `cx` (the runtime's dependency-free class joiner from `@statebloom/view`) resolves
// conditional/array/object class inputs to a flat string. By default that string is returned as is:
// `tailwind-merge` (~8.7 KB gzip) is not imported here, so a page that renders one `badge()` does not
// pay for it. A host that wants a consumer `class` to win a Tailwind conflict (shadcn/ui's
// `twMerge(cx(...))` pattern) imports `@statebloom/ui/merge` once at boot; that entry registers
// `tailwind-merge` through `setClassMerger` below. `tailwind-merge` is a dependency of this styled
// package only: the framework-neutral `@statebloom/view` core takes no merge dependency and ships
// `cx` (no merge) instead. An application that re-exports `cn` from its own helper module inherits
// this one implementation, so there is exactly one merge behavior across the application and the
// package.
//
// These are the package's only two class helpers. A factory whose override must win a Tailwind
// conflict uses `cn` (with the merge entry loaded; a plain `cx` join keeps both classes and lets CSS
// source order pick the winner, so a smaller override can silently lose). A factory with no consumer
// `class` slot that only joins classes uses the runtime's `cx`, imported from whichever
// `@statebloom/view` entry the file already uses (date-picker, slider, tabs), never a file-local copy.
import { cx, type CxInput } from '@statebloom/view';
import { stylesheetCheck } from './stylesheet-check-gate.js';

type ClassMerger = (classes: string) => string;

let merger: ClassMerger | undefined;

/** Registers the Tailwind-conflict resolver `cn` applies after `cx`. Called by `@statebloom/ui/merge`. */
export function setClassMerger(fn: ClassMerger): void {
  merger = fn;
}

/** Joins class inputs with `cx`, then applies the registered merger, if any. */
export function cn(...inputs: Array<ClassValue>): string {
  stylesheetCheck?.(); // development only: is the stylesheet on the page?
  const joined = cx(...inputs);
  return merger ? merger(joined) : joined;
}

/** The accepted class input shape: `cx`'s recursive `CxInput`, kept under this name for consumers. */
export type ClassValue = CxInput;
