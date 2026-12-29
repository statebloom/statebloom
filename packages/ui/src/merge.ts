// `@statebloom/ui/merge`: the one module that imports `tailwind-merge`. Importing it once at host
// boot registers the merger with `cn`, so a consumer `class` wins a Tailwind conflict (the override
// contract). Without it `cn` is a plain `cx` join and no `tailwind-merge` bytes ship.
// `package.json` lists `dist/merge.js` in `sideEffects` so bundlers keep this registration.
import { extendTailwindMerge } from 'tailwind-merge';
import { setClassMerger } from './cn.js';

// tailwind-merge only knows Tailwind's default scale. This package's own `@theme` tokens (tokens.json:
// the `shadow-*` and `z-*` tiers, `text-2xs`, `duration-fast/base/slow`, `ease-standard`,
// `rounded-control`/`rounded-surface`, `ring-focus`/`outline-focus`, `stroke-icon`) must be
// registered or a consumer `shadow-none`/`text-xs`/`duration-200`/`rounded-none` or z-index class
// would sit beside the default instead of replacing it. Unregistered, `ring-focus` and
// `outline-focus` would also read as colours and be dropped beside `ring-focus-ring`. Keep this
// list in step with tokens.json; override-contract.node.test.ts fails when a `shadow-*` or `z-*` tier is
// missing here.
const twMerge = extendTailwindMerge({
  // `sb:` marks a component's class (variants.css) and says nothing about when it applies, so a
  // consumer's `px-6` replaces the component's `sb:px-3`.
  experimentalParseClassName: ({ className, parseClassName }) =>
    parseClassName(className.startsWith('sb:') ? className.slice(3) : className),
  extend: {
    theme: {
      shadow: ['raised', 'sticky', 'overlay', 'toast'],
      text: ['2xs'],
      radius: ['control', 'surface'],
    },
    classGroups: {
      z: [{ z: ['base', 'raised', 'sticky', 'overlay', 'toast', 'dev'] }],
      duration: [{ duration: ['fast', 'base', 'slow'] }],
      ease: [{ ease: ['standard'] }],
      'ring-w': [{ ring: ['focus'] }],
      'outline-w': [{ outline: ['focus'] }],
      'stroke-w': [{ stroke: ['icon'] }],
    },
  },
});

setClassMerger(twMerge);
