---
'@statebloom/view': minor
'create-statebloom': minor
'@statebloom/testing': patch
---

New entry `@statebloom/view/content-security-policy` (#576). `PAGE_POLICY` is the Content-Security-Policy that the browser tests of `view`, `ui` and `local-first` run under, Trusted Types included. `STORE_WORKER_POLICY` is the one for the response of a `@statebloom/local-first` store worker, which does not take the page's policy. `policyHeader(policy)` writes either as the value of the header. The module imports nothing, so a Vite config or a server can load it.

A new project from `create-statebloom` sends this policy from `npm run dev` and from the new `npm run preview`. Its build writes it to `dist/_headers`, which Cloudflare Pages and Netlify read. Add the origins your app uses in `content-security-policy.ts`.

`statebloom-verify` now runs the classic scripts that are files of the app, such as the scaffold's `/load-failure.js`, before the module scripts. It used to list them under "Not exercised". An error one throws fails the boot. `statebloom-verify --browser` can scan a page whose policy refuses inline scripts.
