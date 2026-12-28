// @vitest-environment happy-dom
import { asEntityId } from '@statebloom/core';
import { createLocalStore, type ServerResult } from '@statebloom/local-first';
import { signal } from '@statebloom/view';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import type { MountProjectCard, Project } from './contract.js';

const ID = asEntityId('5e8a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
const text = () => document.body.textContent!.replaceAll(/\s+/g, ' ');
const tick = () => new Promise((r) => setTimeout(r, 30));
const field = () =>
  document.body.querySelector<HTMLInputElement>('input:not([type=checkbox]):not([type=hidden])')!;
const buttons = () =>
  [...document.body.querySelectorAll<HTMLElement>('button, sb-button, [role=button]')].filter(
    (b) => !b.closest('[hidden]') && !(b.matches('sb-button') && b.querySelector('button'))
  );
const named = (re: RegExp) =>
  buttons().find((b) => re.test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent}`));
const inert = (b: HTMLElement | undefined) =>
  b === undefined || b.matches(':disabled,[disabled],[aria-disabled=true]');

for (const arm of ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']) {
  describe(arm, () => {
    let stop: (() => void) | undefined;
    afterEach(() => {
      stop?.();
      document.body.replaceChildren();
    });
    async function open(role: 'editor' | 'viewer' = 'editor') {
      const { mountProjectCard } = (await import(`./${arm}/project-card.ts`)) as {
        mountProjectCard: MountProjectCard;
      };
      const store = createLocalStore<Project>({
        base: { [ID]: { revision: 3, value: { archived: false, name: 'Apollo' } } },
        signalFactory: signal,
      });
      const who = signal<'editor' | 'viewer'>(role);
      const host = document.createElement('div');
      document.body.append(host);
      stop = mountProjectCard(host, { id: ID, role: who, store });
      await tick();
      let writes = 0;
      const seen = new Set<string>();
      const count = () => {
        for (const i of store.log.intents) seen.add(i.id);
        writes = seen.size;
        return writes;
      };
      store.subscribe(count);
      const type = async (value: string) => {
        const f = field();
        f.focus();
        f.value = value;
        f.dispatchEvent(new Event('input', { bubbles: true }));
        f.dispatchEvent(new Event('change', { bubbles: true }));
        await tick();
      };
      const press = async (re: RegExp) => {
        const b = named(re);
        if (b === undefined)
          throw new Error(`no button ${re}: ${buttons().map((x) => x.textContent?.trim())}`);
        if (!inert(b)) b.click();
        await tick();
      };
      const save = async () => {
        const b = named(/save|rename|submit|update/i);
        const form = field().closest('form');
        if (b && !inert(b)) b.click();
        else if (!b && form) form.requestSubmit();
        await tick();
      };
      const answer = async (r: ServerResult<Project>) => {
        const i = store.log.intents.find((x) => x.status === 'pending' || x.status === 'queued');
        if (!i) throw new Error('no open write');
        store.resolve(i.id, r);
        await tick();
      };
      return { answer, count, press, save, store, type, value: () => store.project(ID)!.value };
    }
    const ack = (n: number): ServerResult<Project> => ({
      rebaseSiblings: true,
      serverRevision: n,
      type: 'ack',
    });
    const conflict: ServerResult<Project> = {
      currentRevision: 9,
      currentValue: { archived: false, name: 'Artemis' },
      type: 'conflict',
    };

    it('1 shows a rename at once', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      expect(c.value().name).toBe('Gemini');
    });
    it('2 blank name: no write, and the field says why', async () => {
      const c = await open();
      await c.type('   ');
      await c.save();
      expect(c.count()).toBe(0);
      const f = field();
      const ids =
        `${f.getAttribute('aria-describedby') ?? ''} ${f.getAttribute('aria-errormessage') ?? ''}`
          .trim()
          .split(/\s+/)
          .filter(Boolean);
      expect(f.getAttribute('aria-invalid') === 'true' || f.matches(':invalid')).toBe(true);
      expect(ids.map((i) => document.getElementById(i)?.textContent ?? '').join(' ')).toMatch(
        /name|blank|empty|enter|required/i
      );
    });
    it('3 unchanged name: no write', async () => {
      const c = await open();
      await c.type('Apollo');
      await c.save();
      expect(c.count()).toBe(0);
    });
    it('4 a second press while saving writes nothing more', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      await c.save();
      expect(c.count()).toBe(1);
    });
    it('5 a viewer cannot save, and sees why', async () => {
      const c = await open('viewer');
      const f = field();
      if (f && !f.readOnly && !f.disabled) await c.type('Gemini');
      if (f) await c.save();
      expect(c.count()).toBe(0);
      expect(text()).toMatch(
        /viewer|editor|permission|not allowed|can.?t|cannot|only|read.only|view.only/i
      );
    });
    it('6 says that it is saving', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      expect(text()).toMatch(/saving|pending|sending|unsaved|waiting|not yet saved/i);
    });
    it('7 shows a refusal', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      await c.answer({ type: 'reject' });
      expect(text()).toMatch(
        /refus|reject|not saved|wasn.t saved|could ?n.t|could not|fail|declin|did ?n.t|did not/i
      );
    });
    it('8 keeps the typed name after a refusal', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      await c.answer({ type: 'reject' });
      if (field()?.value === 'Gemini' && !inert(named(/save|rename|submit|try again|retry/i))) {
        if (named(/try again|retry/i)) await c.press(/try again|retry/i);
        else await c.save();
      } else await c.press(/try again|retry/i);
      expect(c.value().name).toBe('Gemini');
    });
    it('9 announces a refusal', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      await c.answer({ type: 'reject' });
      await new Promise((r) => setTimeout(r, 400));
      const live = [
        ...document.querySelectorAll('[aria-live]:not([aria-live=off]),[role=status],[role=alert]'),
      ]
        .map((e) => e.textContent)
        .join(' ');
      expect(live).toMatch(
        /refus|reject|not saved|wasn.t saved|could ?n.t|could not|fail|declin|did ?n.t|did not/i
      );
    });
    it('10 a conflict shows both names', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      await c.answer(conflict);
      const all = text() + ' ' + (field()?.value ?? '');
      expect(all).toMatch(/Artemis/);
      expect(all).toMatch(/Gemini/);
    });
    const MINE = /mine|my |your|overwrite|keep .*gemini|use .*gemini|save .*(anyway|again)/i,
      THEIRS = /their|server|discard|take|artemis|latest|current/i;
    it('11 keeps mine against the new revision', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      await c.answer(conflict);
      await c.press(MINE);
      const open2 = c.store.log.intents
        .filter((i) => i.status === 'pending' || i.status === 'queued')
        .at(-1);
      expect(open2?.change).toMatchObject({ name: 'Gemini' });
      expect(open2?.expectedRevision).toBe(9);
    });
    it('12 takes theirs', async () => {
      const c = await open();
      await c.type('Gemini');
      await c.save();
      await c.answer(conflict);
      const b = buttons().filter(
        (x) =>
          THEIRS.test(x.textContent!) &&
          !MINE.test(x.textContent!.replace(/discard my|discard your/i, ''))
      );
      expect(
        b.length,
        buttons()
          .map((x) => x.textContent?.trim())
          .join('|')
      ).toBeGreaterThan(0);
      b[0]!.click();
      await tick();
      expect(c.value().name).toBe('Artemis');
      expect(c.store.log.conflicts).toHaveLength(0);
    });
    it('13 archiving can be undone', async () => {
      const c = await open();
      await c.press(/archive/i);
      if (!c.value().archived) await c.press(/^\s*(yes|confirm|archive)/i);
      expect(c.value().archived).toBe(true);
      await c.answer(ack(4));
      await c.press(/undo|restore|unarchive/i);
      expect(c.value().archived).toBe(false);
      expect(c.count()).toBe(2);
    });
    it('axe', async () => {
      const c = await open();
      let found = 0;
      const names = new Set<string>();
      const look = async () => {
        const r = await axe.run(document.body, {
          rules: {
            'color-contrast': { enabled: false },
            region: { enabled: false },
            'page-has-heading-one': { enabled: false },
            'landmark-one-main': { enabled: false },
          },
        });
        for (const v of r.violations) {
          if (!names.has(v.id)) found++;
          names.add(v.id);
        }
      };
      await look();
      await c.type(' ');
      await c.save();
      await look();
      await c.type('Gemini');
      await c.save();
      await look();
      await c.answer(conflict);
      await look();
      (await import('node:fs')).appendFileSync(
        '/tmp/omp-issues/axe-997.txt',
        `AXE ${arm} ${found} ${[...names]}` + '\n'
      );
    });
  });
}
