// The per-component specification: for every shipped component, in every host, the steps an adopter's
// page goes through. The components are data (`component-cases.ts`), and so are the children the host
// renders; the host's own syntax is in `hosts/`.
//
// Each case: mount with a first configuration; let the user focus and change something; render again
// with equal, newly built input and find element, focus and change where they were; update; add and
// remove host-owned children; use the component and hear its events (and the callback in its
// configuration); unmount. The runner fails a case that writes to the console.
import { assertEqual, assertNotNull, assertSameNode, assertTrue } from '../spec/assert.js';
import type { ConformanceCase } from '../spec/conformance-spec.js';
import {
  COMPONENTS,
  type ComponentCase,
  type ComponentState,
  type HostName,
} from './component-cases.js';
import coverage from './coverage.json';
import type { ComponentInputs } from './types.js';

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Some elements render in a later task; wait for the answer, for at most a second. */
async function settlesTo(read: () => string, expected: string, what: string): Promise<void> {
  const deadline = performance.now() + 1000;
  while (read() !== expected && performance.now() < deadline) await turn();
  assertEqual(read(), expected, what);
}

const inputsOf = (state: ComponentState, items: readonly string[]): ComponentInputs => ({
  attributes: state.attributes ?? {},
  items,
  properties: {
    ...state.properties,
    // A new object each time, as a render function builds one.
    ...(state.configuration && { configuration: { ...state.configuration } }),
  },
});

const itemsOf = (element: HTMLElement): string =>
  [...element.querySelectorAll('[data-item]')].map((node) => node.getAttribute('data-item')).join();

async function runComponent(
  tag: string,
  definition: ComponentCase,
  adapter: Parameters<ConformanceCase['run']>[0],
  env: Parameters<ConformanceCase['run']>[1]
): Promise<void> {
  const { callback, children = [], focus, keeps, overwrites, read, triggers = {} } = definition;
  let reports = 0;
  const heard: string[] = [];
  const [first, second] = definition.states(() => {
    reports += 1;
  });
  definition.define();

  const handle = await adapter.mountComponent(env.createContainer(), {
    children,
    events: Object.keys(triggers),
    initial: inputsOf(first, ['a', 'b']),
    onEvent: (event) => heard.push(event.type),
    tag,
  });
  const element = assertNotNull(handle.element(), `<${tag}>`);
  await settlesTo(() => read(element), first.shows, 'what the first configuration shows');
  if (children.length > 0) assertEqual(itemsOf(element), 'a,b', "the host's children");

  // The user's focus and change survive a render with equal input.
  if (focus !== undefined) {
    const control = assertNotNull(element.querySelector<HTMLElement>(focus), focus);
    await handle.interact(() => control.focus());
    assertSameNode(document.activeElement, control, 'the focused element');
  }
  const untouched = keeps?.read(element);
  await handle.interact(() => keeps?.change(element));
  await turn();
  const changed = keeps?.read(element);
  assertTrue(keeps === undefined || changed !== untouched, "the user's change to show");
  // Opening a popup moves focus into it.
  const focused = focus === undefined ? null : document.activeElement;
  const assertKept = (when: string): void => {
    assertSameNode(handle.element(), element, `the element ${when}`);
    if (focused === null) return;
    assertTrue(element.contains(focused), `the focused control to stay in the element ${when}`);
    assertSameNode(document.activeElement, focused, `the focused element ${when}`);
  };
  await handle.update(inputsOf(first, ['a', 'b']));
  await turn();
  assertKept('after a render with equal input');
  assertEqual(
    keeps?.read(element),
    overwrites?.[adapter.name as HostName] === undefined ? changed : untouched,
    "the user's change after a render with equal input"
  );

  await handle.update(inputsOf(second, ['a', 'b']));
  await settlesTo(() => read(element), second.shows, 'what the second configuration shows');
  assertKept('after an update');

  if (children.length > 0) {
    const kept = element.querySelector('[data-item="a"]');
    await handle.update(inputsOf(second, ['a', 'c']));
    await turn();
    assertEqual(itemsOf(element), 'a,c', "the host's children after it changed them");
    assertSameNode(element.querySelector('[data-item="a"]'), kept, 'the child the host kept');
    assertEqual(read(element), second.shows, 'what shows after the children changed');
    assertKept('after its children changed');
  }

  for (const [name, trigger] of Object.entries(triggers)) {
    heard.length = 0;
    await handle.interact(() => trigger(element));
    await settlesTo(
      () => heard.filter((type) => type === name).join(),
      name,
      `the "${name}" events the host heard`
    );
  }
  if (callback !== undefined) {
    if (Object.keys(triggers).length === 0) {
      reports = 0;
      await handle.interact(() => callback(element));
    }
    await turn();
    assertTrue(reports > 0, 'the callback in the configuration to have been called');
  }

  await handle.unmount();
  await turn();
  assertTrue(!element.isConnected, 'the element to leave the document');
}

/** One case per component. Real browsers only: the components use dialogs, popovers and form
 * internals that happy-dom does not have. */
export const COMPONENT_CASES: readonly ConformanceCase[] = Object.entries(COMPONENTS).map(
  ([tag, definition]) => ({
    id: `component-${tag}`,
    requires: 'real-browser',
    run: (adapter, env) => runComponent(tag, definition, adapter, env),
    scenario: 'component',
    title: `<${tag}> in the host`,
  })
);

for (const [tag, { events = [] }] of Object.entries<{ readonly events?: readonly string[] }>(
  coverage
)) {
  const triggers = COMPONENTS[tag as keyof typeof COMPONENTS].triggers ?? {};
  const missing = events.find((name) => !(name in triggers));
  if (missing !== undefined)
    throw new Error(`component-cases: <${tag}> does not trigger "${missing}"`);
}
