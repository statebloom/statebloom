// Runs in the page before any of its scripts (Playwright `addInitScript`). It wraps the DOM methods
// and setters that create or change nodes, watches the document with a MutationObserver, and
// leaves `window.domCounts` with `reset()` and `read()`.
//
// Two views of the same work: `calls` counts what the code asked for, including work on nodes that
// are not in the document yet; `changes` counts what happened to the document, whichever method did it.
(() => {
  // A fixed sequence, so the row labels are the same in every run.
  let seed = 1;
  Math.random = () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed / 2_147_483_647;
  };

  const calls = { create: 0, insert: 0, remove: 0, attribute: 0, text: 0, listener: 0 };
  let depth = 0;
  // Only the outermost call counts, so one native method implemented through another is one call.
  const counted = (kind, original) =>
    function wrapped(...args) {
      if (depth === 0) calls[kind] += 1;
      depth += 1;
      try {
        return Reflect.apply(original, this, args);
      } finally {
        depth -= 1;
      }
    };
  const methods = (prototype, kind, names) => {
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      if (typeof descriptor?.value !== 'function') throw new Error(`no DOM method ${name}`);
      Object.defineProperty(prototype, name, {
        ...descriptor,
        value: counted(kind, descriptor.value),
      });
    }
  };
  const setters = (prototype, kind, names) => {
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      if (descriptor?.set === undefined) throw new Error(`no DOM setter ${name}`);
      Object.defineProperty(prototype, name, { ...descriptor, set: counted(kind, descriptor.set) });
    }
  };

  const siblings = ['after', 'before', 'replaceWith'];
  const children = ['append', 'prepend', 'replaceChildren'];
  methods(Document.prototype, 'create', [
    'createComment',
    'createDocumentFragment',
    'createElement',
    'createElementNS',
    'createTextNode',
    'importNode',
  ]);
  methods(Node.prototype, 'create', ['cloneNode']);
  methods(Node.prototype, 'insert', ['appendChild', 'insertBefore', 'replaceChild']);
  methods(Element.prototype, 'insert', [
    ...children,
    ...siblings,
    'insertAdjacentElement',
    'insertAdjacentHTML',
    'insertAdjacentText',
  ]);
  methods(DocumentFragment.prototype, 'insert', children);
  methods(CharacterData.prototype, 'insert', siblings);
  methods(Node.prototype, 'remove', ['removeChild']);
  methods(Element.prototype, 'remove', ['remove']);
  methods(CharacterData.prototype, 'remove', ['remove']);
  methods(Element.prototype, 'attribute', [
    'removeAttribute',
    'setAttribute',
    'setAttributeNS',
    'toggleAttribute',
  ]);
  setters(Element.prototype, 'attribute', ['className', 'id']);
  methods(DOMTokenList.prototype, 'attribute', ['add', 'remove', 'replace', 'toggle']);
  methods(CharacterData.prototype, 'text', [
    'appendData',
    'deleteData',
    'insertData',
    'replaceData',
  ]);
  setters(CharacterData.prototype, 'text', ['data']);
  setters(Node.prototype, 'text', ['nodeValue', 'textContent']);
  setters(Element.prototype, 'text', ['innerHTML']);
  methods(EventTarget.prototype, 'listener', ['addEventListener', 'removeEventListener']);

  const changes = { added: 0, removed: 0, attributes: 0, text: 0 };
  const record = (records) => {
    for (const { type, addedNodes, removedNodes } of records) {
      if (type === 'attributes') changes.attributes += 1;
      else if (type === 'characterData') changes.text += 1;
      else {
        changes.added += addedNodes.length;
        changes.removed += removedNodes.length;
      }
    }
  };
  const observer = new MutationObserver(record);
  observer.observe(document, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });

  const clear = (counts) => {
    for (const key of Object.keys(counts)) counts[key] = 0;
  };
  window.domCounts = {
    reset() {
      observer.takeRecords();
      clear(calls);
      clear(changes);
    },
    read() {
      record(observer.takeRecords());
      return { calls: { ...calls }, changes: { ...changes } };
    },
  };
})();
