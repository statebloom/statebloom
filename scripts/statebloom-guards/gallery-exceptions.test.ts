import { describe, expect, it } from 'vitest';
import {
  applyCheckExceptions,
  findException,
  readAxeExceptions,
  readCheckExceptions,
} from '../lib/gallery/exceptions.mjs';

const problem = (changes: object = {}) => ({
  message: 'the message',
  section: 'menu',
  target: 'button#save "Save"',
  ...changes,
});
const apply = (entry: object, problems = [problem()], condition: string | null = null) => {
  const entries = readCheckExceptions(
    [{ check: 'keyboard', issue: 1, reason: 'known', section: 'menu', ...entry }],
    'file.json'
  );
  return { ...applyCheckExceptions('keyboard', problems, entries, condition), entries };
};

describe('applyCheckExceptions', () => {
  it('sets a covered problem aside and counts the match', () => {
    const { entries, excepted, failing } = apply({ target: '#save' }, [
      problem(),
      problem({ target: 'a#home "Home"' }),
      problem({ section: 'dialog' }),
    ]);
    expect(excepted).toBe(1);
    expect(entries[0].matched).toBe(1);
    expect(failing).toEqual(['menu: the message', 'dialog: the message']);
  });

  it('covers every target of the section when the entry names none', () => {
    expect(apply({}, [problem(), problem({ target: 'a' })]).excepted).toBe(2);
  });

  it('does not cover a problem of another check', () => {
    expect(apply({ check: 'rtl' }).failing).toHaveLength(1);
  });

  it('covers under its condition only', () => {
    const when = { when: 'macos-default-tab' };
    expect(apply(when).excepted).toBe(0);
    expect(apply(when, [problem()], 'macos-default-tab').excepted).toBe(1);
  });

  it('covers a small target by spacing only when its circle meets no other', () => {
    const entries = readCheckExceptions(
      [{ check: 'target-size', reason: 'spaced', section: 'menu', wcag: 'spacing' }],
      'file.json'
    );
    const problems = [problem({ spaced: true }), problem({ spaced: false })];
    expect(applyCheckExceptions('target-size', problems, entries, null)).toEqual({
      excepted: 1,
      failing: ['menu: the message'],
    });
  });
});

describe('findException', () => {
  const [narrow, wide] = readAxeExceptions(
    [
      { reason: 'x', rule: 'color-contrast', section: 'menu', target: '.hint', themes: ['dark'] },
      { reason: 'x', rule: 'region', section: '(page)' },
    ],
    'file.json'
  );
  const violation = { rule: 'color-contrast', section: 'menu', target: 'p.hint', theme: 'dark' };

  it('needs the rule, the section, a listed theme and a part of the target', () => {
    expect(findException([narrow, wide], violation)).toBe(narrow);
    for (const change of [
      { rule: 'region' },
      { section: '(page)' },
      { target: 'p' },
      { theme: 'light' },
    ]) {
      expect(
        findException([narrow, wide], { ...violation, ...change }),
        JSON.stringify(change)
      ).toBeUndefined();
    }
  });

  it('covers every theme and target when the entry names none', () => {
    const anywhere = { rule: 'region', section: '(page)', target: 'div', theme: 'latte' };
    expect(findException([narrow, wide], anywhere)).toBe(wide);
  });
});

describe('the lists', () => {
  it.each([
    ['no reason', { reason: '' }],
    ['a check nobody runs', { check: 'nothing' }],
    ['neither an issue nor an SC exception', { issue: undefined }],
    ['an SC exception for another check', { issue: undefined, wcag: 'spacing' }],
    ['both an issue and an SC exception', { check: 'target-size', wcag: 'inline' }],
    ['an issue for the own rule of the library', { check: 'touch-target' }],
    ['an unknown condition', { when: 'on a Tuesday' }],
  ])('refuse a check exception with %s', (_, change) => {
    expect(() => apply(change)).toThrow('file.json entry 0');
  });

  it('refuse an axe exception for an unknown theme', () => {
    const entry = { reason: 'x', rule: 'region', section: 'menu', themes: ['sepia'] };
    expect(() => readAxeExceptions([entry], 'file.json')).toThrow('file.json entry 0');
  });
});
