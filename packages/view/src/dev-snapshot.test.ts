// `devSnapshot()`: the renders with their causes and the signal graph. The intent logs are tested where they
// are added, in packages/devtools/src/snapshot-source.test.ts.
import { afterEach, expect, it, onTestFinished } from 'vitest';
import { freshTag } from '@statebloom/testing';
import { devSnapshot, installRuntimeProfiler, resetRenderStats, type DevSnapshot } from './dev.js';
import { installDefineViewProfiler } from './define-view-instrumentation.js';
import { computed, defineView, effect, html, signal } from './index.js';
import { installMountHostProfiler } from './render-profiler.js';

afterEach(() => {
  installMountHostProfiler(false);
  installDefineViewProfiler(false);
  resetRenderStats();
  document.body.replaceChildren();
});

/** The names, or kinds, of the nodes of a snapshot. */
const shown = (snapshot: DevSnapshot): string[] =>
  snapshot.signals.map(({ kind, name }) => name ?? kind);

it('says why an element rendered, and survives JSON', async () => {
  installRuntimeProfiler();
  resetRenderStats();
  const email = signal<unknown>('ada@example.com', { name: 'snap.email' });
  const tag = freshTag();
  const View = defineView({ tag, state: () => ({}), template: () => html`${String(email())}` });
  document.body.append(new View());
  email.set({ toJSON: () => 'bob@example.com', id: 10n });

  const snapshot = await devSnapshot();
  expect(snapshot).toMatchObject({ stores: [], version: 1 });
  expect(snapshot.renders).toMatchObject([
    { count: 2, lastCauses: [{ kind: 'signal', name: 'snap.email' }], name: tag },
  ]);
  const text = JSON.stringify(snapshot);
  expect(JSON.parse(text)).toEqual(snapshot);
  expect(text).not.toContain('example.com');
});

it('has the graph around a named node, in both directions', async () => {
  const source = signal(1);
  const double = computed(() => source() * 2, { name: 'snap.double' });
  const label = computed(() => `${double()}`, { name: 'snap.label' });
  const other = signal(0, { name: 'snap.other' });
  onTestFinished(effect(() => void label(), { name: 'snap.effect' }));
  onTestFinished(effect(() => void other(), { name: 'snap.apart' }));
  source.set(2);

  const around = await devSnapshot({ signal: 'snap.double' });
  expect(shown(around)).toEqual(['signal', 'snap.double', 'snap.label', 'snap.effect']);
  const [first, second, third] = around.signals;
  expect(first).toMatchObject({
    changeCount: 1,
    createdAt: expect.stringMatching(/\/dev-snapshot\.test\.ts:\d+$/),
    dependents: [second!.id],
    lastChangedAt: expect.any(Number),
    sources: [],
  });
  expect(second).toMatchObject({ dependents: [third!.id], sources: [first!.id] });

  expect(shown(await devSnapshot())).toEqual(
    expect.arrayContaining(['signal', 'snap.double', 'snap.label', 'snap.other', 'snap.apart'])
  );
  expect((await devSnapshot({ signal: 'snap.none' })).signals).toEqual([]);
});
