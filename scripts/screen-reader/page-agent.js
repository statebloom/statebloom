// Runs inside the gallery page, added to it by server.mjs while a screen reader drives the browser.
// The harness controls real Safari, Firefox and Chrome windows, so it uses no browser automation
// protocol (one that takes the keyboard away from the screen reader would change what is tested).
// This script asks the local server for the next command, runs it in the page and posts the result.
// It never sends keys: those come from the screen reader driver, as they would from a user.
{
  const text = (value) => (value ?? '').replaceAll(/\s+/g, ' ').trim();

  /** An approximation of the accessible name, enough to say which control is meant. */
  const nameOf = (el) => {
    const byIds = text(
      (el.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent)
        .join(' ')
    );
    const labels = [...(el.labels ?? [])].map((label) => text(label.textContent)).join(' ');
    return byIds || text(el.getAttribute('aria-label')) || labels || text(el.textContent);
  };

  const STATES = [
    'aria-expanded',
    'aria-checked',
    'aria-pressed',
    'aria-selected',
    'aria-current',
    'aria-disabled',
    'aria-invalid',
    'aria-required',
    'aria-haspopup',
    'aria-valuenow',
    'aria-valuetext',
    'aria-sort',
    'aria-activedescendant',
  ];

  const describe = (el) => {
    if (!el || el === document.body || el === document.documentElement) return null;
    const states = {};
    for (const name of STATES) if (el.hasAttribute(name)) states[name] = el.getAttribute(name);
    if (el.required) states.required = true;
    if (el.type === 'checkbox' || el.type === 'radio') states.checked = el.checked;
    const active = document.getElementById(el.getAttribute('aria-activedescendant') ?? '');
    return {
      active: active === null ? null : nameOf(active).slice(0, 120),
      inDemo: el.closest('.gallery-demo') !== null,
      name: nameOf(el).slice(0, 120),
      role: el.getAttribute('role') ?? el.type ?? el.localName,
      states,
      tag: el.localName,
      value: typeof el.value === 'string' ? el.value.slice(0, 80) : null,
    };
  };

  const visible = (el) => el.checkVisibility({ visibilityProperty: true });

  window.__sr = {
    active: () => describe(document.activeElement),
    /** `'css'`, or `'css|name'` for the first visible match whose name is, else contains, `name`. */
    find(target) {
      const cut = target.lastIndexOf('|');
      const css = cut < 0 ? target : target.slice(0, cut);
      const wanted = cut < 0 ? null : target.slice(cut + 1);
      const all = [...document.querySelectorAll(css)].filter(visible);
      const found =
        wanted === null
          ? all[0]
          : (all.find((el) => nameOf(el) === wanted) ??
            all.find((el) => nameOf(el).includes(wanted)));
      if (!found) throw new Error(`nothing on the page matches ${target}`);
      return found;
    },
    /**
     * The trusted keys and pointer moves the page received since the last call: proof that a key
     * reached the browser, and a warning when a pointer nobody moved acted on the page.
     */
    received: () => ({ keys: keys.splice(0), pointer: pointer.splice(0) }),
  };

  const keys = [];
  const pointer = [];
  addEventListener(
    'keydown',
    (event) => {
      if (event.isTrusted) keys.push(event.key);
    },
    { capture: true }
  );
  addEventListener(
    'pointerover',
    (event) => {
      const { clientX, clientY, isTrusted, target } = event;
      if (isTrusted) pointer.push(`${clientX},${clientY} ${text(target.textContent).slice(0, 30)}`);
    },
    { capture: true }
  );

  // A control before and one after the demo, so that a Tab walk starts at a known place and ends inside
  // the page instead of in the browser's toolbar, and so that reading knows where the demo ends.
  const addEnds = () => {
    const main = document.querySelector('main');
    for (const [where, name] of [
      ['beforebegin', 'Start of demo'],
      ['afterend', 'End of demo'],
    ]) {
      const end = document.createElement('button');
      end.type = 'button';
      end.dataset.srEnd = name;
      end.textContent = name;
      main.insertAdjacentElement(where, end);
    }
  };

  const post = (path, body) =>
    fetch(path, {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

  const poll = async () => {
    addEnds();
    const page = crypto.randomUUID();
    await post('/__sr/hello', { page, url: location.href, userAgent: navigator.userAgent });
    for (;;) {
      const response = await fetch(`/__sr/next?page=${page}`, { cache: 'no-store' });
      if (response.status === 410) return;
      if (response.status !== 200) continue;
      const { code, id } = await response.json();
      let result;
      try {
        // The commands come from this harness's own server on the loopback interface.
        // oxlint-disable-next-line no-new-func
        result = { value: await new Function(`return (async () => { ${code} })()`)() };
      } catch (error) {
        result = { error: String(error?.message ?? error) };
      }
      await post('/__sr/result', { id, ...result });
    }
  };

  addEventListener('load', () => setTimeout(() => void poll().catch(() => {}), 100));
}
