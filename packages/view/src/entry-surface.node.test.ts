// @vitest-environment node
// Node only: reads the package manifest and imports every entry point without a DOM.
//
// What the entry points export, as values. The root entry is a list an application developer can read
// from top to bottom, so a name joins it by a decision, made here, and not because a module it exports
// grew one. Every other name has one home, so that "where do I import it from" has one answer.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
  exports: Record<string, { default: string } | string>;
};

const CORE = {
  components: ['defineView', 'enumProp', 'eventType', 'AriaDefaults'],
  errors: [
    'DefineViewFlushLoopError',
    'DefineViewInvalidAttributeError',
    'MountHostFlushLoopError',
  ],
  signals: [
    'batch',
    'computed',
    'effect',
    'fromObject',
    'onCleanup',
    'readonly',
    'signal',
    'untrack',
  ],
  templates: [
    'html',
    'svg',
    'nothing',
    'render',
    'ifDefined',
    'live',
    'keyedRepeat',
    'createRef',
    'ref',
  ],
  values: ['cx', 'styleProperties', 'safeUrl', 'trustedHtml', 'trustedUrl', 'resolveTextDirection'],
  elements: ['defineElement', 'setDefaultDisplay', 'upgradeProperties'],
  tags: ['DEFAULT_TAG_PREFIX', 'configureTagPrefix', 'getTagPrefix', 'tag'],
  looks: ['icon', 'iconClass', 'registerIcons', 'visuallyHiddenClass'],
  motion: [
    'MOTION_DURATION_BASE',
    'MOTION_DURATION_FAST',
    'MOTION_DURATION_SLOW',
    'MOTION_EASE_STANDARD',
  ],
  page: ['announce', 'teardownAnnouncer', 'skipLink', 'installUnregisteredElementCheck'],
};

/** Names on the root entry and on one subpath; `signals-entry.ts` and `DESIGN.md` say why. */
const SHARED: Readonly<Record<string, readonly string[]>> = {
  './announcer': ['announce', 'teardownAnnouncer'],
  './signals': ['batch', 'computed', 'effect', 'onCleanup', 'readonly', 'signal', 'untrack'],
};

const surface = new Map<string, Record<string, unknown>>();

beforeAll(async () => {
  for (const [subpath, target] of Object.entries(manifest.exports)) {
    if (typeof target === 'string') continue;
    const source = target.default.replace('./dist/', '../src/').replace(/\.js$/, '.ts');
    // Dynamic on purpose: the list of entries is the manifest's.
    surface.set(subpath, await import(source));
  }
});

describe('the entry points', () => {
  it('each has a size budget', () => {
    const budgets = JSON.parse(readFileSync(join(packageDir, 'size-budget.json'), 'utf8')) as {
      entries: Record<string, number>;
    };
    expect(Object.keys(budgets.entries).sort()).toEqual([...surface.keys()].sort());
  });

  it('the root exports the core and nothing else', () => {
    expect(Object.keys(surface.get('.')!).sort()).toEqual(Object.values(CORE).flat().sort());
  });

  it('a name is on one entry, except the ones the root shares with a subpath', () => {
    const home = new Map<string, string>();
    const shared: Record<string, string[]> = {};
    for (const [subpath, module] of surface) {
      for (const name of Object.keys(module)) {
        const first = home.get(name);
        if (first === undefined) home.set(name, subpath);
        else {
          expect(first, `${name} is on ${first} and on ${subpath}`).toBe('.');
          expect(module[name], name).toBe(surface.get('.')![name]);
          (shared[subpath] ??= []).push(name);
        }
      }
    }
    for (const names of Object.values(shared)) names.sort();
    expect(shared).toEqual(SHARED);
  });
});
