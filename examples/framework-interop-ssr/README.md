# Server-rendering hosts

Next (App Router), Nuxt and Astro (with a React island), each with the same page: `sb-input` around
an authored input, `sb-button` around an authored button and `sb-pagination` set up from
attributes. The server writes the HTML, the framework hydrates it, and the elements wait behind
`defer-hydration` until it has.

`pnpm check:ssr-interop-conformance` builds the three and drives them in Chromium, Firefox and WebKit. A
`/mismatch/` page in each makes the server and the browser render different text, and the check
fails unless the framework reports it there.
