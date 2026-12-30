// What an application can import from the package: the modules of the README's table by their subpath,
// and no internal module.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { resolve } = createRequire(import.meta.url);
const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
const documented = [
  ...readme.matchAll(/^\| `([a-z-]+)` +\| (?:template|element|class|handle)/gm),
].map((match) => match[1]!);

describe('the subpaths of @statebloom/ui', () => {
  it('resolves every module of the README table', () => {
    expect(documented).toContain('empty-state');
    for (const name of documented) {
      expect(() => resolve(`@statebloom/ui/${name}`), name).not.toThrow();
    }
  });

  it.each(['cn', 'field-classes', 'modifier-keys', 'overlay-options', 'target-size', 'transition'])(
    'keeps %s internal',
    (name) => {
      expect(() => resolve(`@statebloom/ui/${name}`)).toThrow(/is not defined by "exports"/);
    }
  );
});
