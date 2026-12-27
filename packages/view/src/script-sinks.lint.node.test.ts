// @vitest-environment node
// Node only: reads the lint preset's fixtures through `node:fs`.
//
// The lint rules of `statebloom-lint-preset` report before the code runs what `render()` refuses for
// every value. This holds them to the guard: each position it always refuses needs a failing fixture.
// The preset's `ast-grep test` shows that the rules report those fixtures.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HTML_ATTRIBUTE, HTML_PROPERTY, SCRIPT_ADDRESS, templateSlots } from './script-sinks.js';

const fixtures = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../statebloom-lint-preset/rule-tests'
);

/** The strings a sink pattern matches, with `*` for any element. Fails on a construct it cannot read. */
function alternatives(pattern: RegExp): string[] {
  const source = pattern.source
    .replace(/^\^/, '')
    .replace(/\$$/, '')
    .replaceAll(String.raw`\S+`, '*');
  let at = 0;
  const choice = (): string[] => {
    const found = sequence();
    while (source[at] === '|') {
      at++;
      found.push(...sequence());
    }
    return found;
  };
  const sequence = (): string[] => {
    let found = [''];
    while (at < source.length && source[at] !== '|' && source[at] !== ')') {
      let part: string[];
      if (source.startsWith('(?:', at)) {
        at += 3;
        part = choice();
        at++;
      } else {
        const character = source[at++]!;
        if (!/[a-zA-Z :*]/.test(character)) throw new Error(`unreadable sink pattern: ${source}`);
        part = [character];
      }
      if (source[at] === '?') {
        at++;
        part = ['', ...part];
      }
      found = found.flatMap((head) => part.map((tail) => head + tail));
    }
    return found;
  };
  return choice();
}

/** The positions of the values in the failing fixtures of a rule, as the guard reads them. */
function refusedIn(rule: string): string[] {
  const file = readFileSync(join(fixtures, `${rule}-test.yml`), 'utf8');
  const failing = file.slice(file.indexOf('\ninvalid:'));
  return [...failing.matchAll(/(html|svg)`([^`]*)`/g)].flatMap(([, type, body]) =>
    templateSlots(body!.split(/\$\{[^}]*\}/), type === 'svg' ? 2 : 1).flatMap((slot) =>
      typeof slot === 'object'
        ? [
            slot.kind === 'handler'
              ? 'handler'
              : `${slot.tag} ${slot.name.startsWith('.') ? slot.name : slot.name.toLowerCase()}`,
          ]
        : []
    )
  );
}

describe('lint rules against the render() guard', () => {
  // The guard asks the platform which `on*` names a custom element has. Node has no `HTMLElement`, and
  // the fixtures of native elements do not need one.
  beforeAll(() => vi.stubGlobal('HTMLElement', class {}));
  afterAll(() => vi.unstubAllGlobals());

  it('has a failing fixture for every position the guard always refuses', () => {
    const covered = new Set(
      ['event-handler-attribute', 'unmarked-markup-binding', 'unmarked-script-address'].flatMap(
        refusedIn
      )
    );
    const required = [
      'handler',
      // The text between the tags of a script.
      'script text',
      ...alternatives(HTML_ATTRIBUTE),
      ...alternatives(HTML_PROPERTY).map((sink) => sink.replace(' ', ' .')),
      ...alternatives(SCRIPT_ADDRESS).flatMap((sink) => [sink, sink.replace(' ', ' .')]),
    ];
    const missing = required.filter((sink) =>
      sink.startsWith('* ')
        ? ![...covered].some((found) => found.endsWith(sink.slice(1)))
        : !covered.has(sink)
    );
    expect(missing).toEqual([]);
  });
});
