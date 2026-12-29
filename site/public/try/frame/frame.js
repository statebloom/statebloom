// The sandboxed frame of the editable example on /no-build/ (src/components/Playground.astro). The
// page sends the source of an HTML page; this puts it here, runs its scripts and reports every error
// back. The frame has an opaque origin (`sandbox`), so the code it runs cannot read the docs page.
// The bundle has no `process` of its own, and without one the diagnostics that only run in
// development, a bare signal read among them, stay off. Define it before the bundle loads.
globalThis.process = { env: { NODE_ENV: 'development' } };

const report = (text) => parent.postMessage({ statebloomError: text }, '*');
const describe = (value) =>
  value instanceof Error ? `${value.name}: ${value.message}` : String(value);

addEventListener('error', (event) => report(describe(event.error ?? event.message)));
addEventListener('unhandledrejection', (event) => report(describe(event.reason)));
for (const method of ['error', 'warn']) {
  const original = console[method].bind(console);
  console[method] = (...args) => {
    original(...args);
    report(args.map(describe).join(' '));
  };
}

addEventListener('message', (event) => {
  if (event.source !== parent || typeof event.data?.statebloomSource !== 'string') return;
  const source = new DOMParser().parseFromString(event.data.statebloomSource, 'text/html');
  const scripts = [...source.querySelectorAll('script')];
  for (const script of scripts) script.remove();
  document.head.append(...source.head.querySelectorAll('style'));
  document.body.replaceChildren(...source.body.childNodes);
  // A parsed script does not run; a new element with the same text does.
  for (const script of scripts) {
    const run = document.createElement('script');
    for (const { name, value } of script.attributes) run.setAttribute(name, value);
    run.textContent = script.textContent;
    document.body.append(run);
  }
});
parent.postMessage({ statebloomReady: true }, '*');
