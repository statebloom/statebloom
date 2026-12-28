---
'@statebloom/local-first': patch
---

The README now starts the store worker in a form that works where the page enforces Trusted Types (#576): `import workerUrl from './store.worker.ts?worker&url'`, with the address passed through a policy. The form it showed before, `new Worker(new URL('./store.worker.ts', import.meta.url))`, throws there in Chromium, Firefox and WebKit. The section "Content-Security-Policy" has the policy for the worker's response and the code that sends it from Vite.
