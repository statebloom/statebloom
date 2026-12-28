// Browser session/history restore and autofill reach a form-associated custom element only through
// `formStateRestoreCallback`. A real-browser history-back check is recorded as PR evidence
// ``; this file is the jsdom half.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { html, type TemplateResult } from 'lit-html';
import { defineElement } from '../define-element.js';
import { FormAssociatedElement, type FormSchemaResult } from './form-associated-element.js';
import { defineRadioGroup, type RadioGroupElement } from '../radio-group.js';

interface NoteDraft {
  note: string;
  tags: Set<string>;
}

class NoteForm extends FormAssociatedElement<{ id: string }, NoteDraft, NoteDraft> {
  public override configure(configuration: { id: string }): void {
    super.configure(configuration);
  }
  protected commitValue(): void {}
  protected createDraft(): NoteDraft {
    return { note: '', tags: new Set(['a']) };
  }
  protected fieldLabel(field: string): string {
    return field;
  }
  protected parseDraft(draft: NoteDraft): FormSchemaResult<NoteDraft> {
    return { data: draft, success: true };
  }
  protected template(): TemplateResult {
    return html`<input name="note" .value=${this.draft.note} />`;
  }
  public get draftNote(): string {
    return this.draft.note;
  }
  public get draftTags(): Set<string> {
    return this.draft.tags;
  }
}
defineElement('zz-restore-note-form', NoteForm);

/** A {@link NoteForm} that submits through its own `<form>` and offers no restorable state, the way a
 * password control does. */
class SecretNoteForm extends NoteForm {
  protected override restorableState(): string | null {
    return null;
  }
  protected override template(): TemplateResult {
    return html`<form novalidate @submit=${this.handleSubmit}>
      <input name="note" .value=${this.draft.note} />
    </form>`;
  }
  public edit(note: string): void {
    this.updateDraft({ note });
  }
}
defineElement('zz-restore-secret-note-form', SecretNoteForm);

/** A form over the same draft whose commit value is the note text alone, a string, and one whose
 * commit value is a bigint, so the submit path is exercised with primitive commit values. */
class NoteTextForm extends FormAssociatedElement<{ id: string }, NoteDraft, string> {
  public override configure(configuration: { id: string }): void {
    super.configure(configuration);
  }
  protected commitValue(): Promise<void> | void {}
  protected createDraft(): NoteDraft {
    return { note: '', tags: new Set(['a']) };
  }
  protected fieldLabel(field: string): string {
    return field;
  }
  protected parseDraft(draft: NoteDraft): FormSchemaResult<string> {
    return { data: draft.note, success: true };
  }
  protected template(): TemplateResult {
    return html`<form novalidate @submit=${this.handleSubmit}>
      <input .value=${this.draft.note} />
    </form>`;
  }
  public get draftNote(): string {
    return this.draft.note;
  }
  public edit(note: string): void {
    this.updateDraft({ note });
  }
}
defineElement('zz-restore-note-text-form', NoteTextForm);

/** A {@link NoteTextForm} whose server refuses every commit. */
class RefusedNoteTextForm extends NoteTextForm {
  protected override commitValue(): Promise<void> {
    return Promise.reject(new Error('refused'));
  }
}
defineElement('zz-restore-refused-note-text-form', RefusedNoteTextForm);

class NoteCountForm extends FormAssociatedElement<{ id: string }, NoteDraft, bigint> {
  public override configure(configuration: { id: string }): void {
    super.configure(configuration);
  }
  protected commitValue(): void {}
  protected createDraft(): NoteDraft {
    return { note: '', tags: new Set(['a']) };
  }
  protected fieldLabel(field: string): string {
    return field;
  }
  protected parseDraft(draft: NoteDraft): FormSchemaResult<bigint> {
    return { data: BigInt(draft.note.length), success: true };
  }
  protected template(): TemplateResult {
    return html`<form novalidate @submit=${this.handleSubmit}></form>`;
  }
  public edit(note: string): void {
    this.updateDraft({ note });
  }
}
defineElement('zz-restore-note-count-form', NoteCountForm);

/** A {@link NoteForm} that counts its `serializeFormValue` calls. */
class CountingNoteForm extends NoteForm {
  public serializations = 0;
  protected override serializeFormValue(draft: NoteDraft): string | null {
    this.serializations += 1;
    return super.serializeFormValue(draft);
  }
  public edit(note: string): void {
    this.updateDraft({ note });
  }
}
defineElement('zz-restore-counting-note-form', CountingNoteForm);

/** A {@link CountingNoteForm} that opts out of restorable state and counts `restorableState` calls. */
class UnrestoredNoteForm extends CountingNoteForm {
  public restorableStateCalls = 0;
  protected override restoresFormState(): boolean {
    return false;
  }
  protected override restorableState(draft: NoteDraft, formValue: string | null): string | null {
    this.restorableStateCalls += 1;
    return super.restorableState(draft, formValue);
  }
}
defineElement('zz-restore-unrestored-note-form', UnrestoredNoteForm);

/** Submit `el`'s own `<form>`. `handleSubmit` stores the form value before its first `await`. */
function submitOwnForm(el: HTMLElement): void {
  el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

type FormValue = File | FormData | string | null;

/** Record every `setFormValue(value, state)` call of the next element that attaches internals
 * (jsdom's `attachInternals()` has no `setFormValue`, so the base would otherwise use its fallback). */
function recordFormValues(): (readonly [FormValue, FormValue | undefined])[] {
  const calls: (readonly [FormValue, FormValue | undefined])[] = [];
  vi.spyOn(HTMLElement.prototype, 'attachInternals').mockImplementation(function (
    this: HTMLElement
  ) {
    return {
      ariaInvalid: null,
      form: this.closest('form'),
      reportValidity: (): boolean => true,
      setFormValue: (value: FormValue, state?: FormValue): void => {
        // Without the mark that says whose state it is.
        calls.push([value, typeof state === 'string' ? state.split('\u001f').at(-1) : state]);
      },
      setValidity: (): void => {},
    } as unknown as ElementInternals;
  });
  return calls;
}
defineRadioGroup('zrs');

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('formStateRestoreCallback', () => {
  it('FormAssociatedElement applies a restored draft and isDirty follows', () => {
    const el = document.createElement('zz-restore-note-form') as NoteForm;
    document.body.append(el);
    el.configure({ id: '1' });
    expect(el.isDirty).toBe(false);
    const saved = JSON.stringify({ note: 'typed', tags: ['x'] });
    el.formStateRestoreCallback(saved, 'restore');
    expect(el.draftNote).toBe('typed');
    expect(el.draftTags).toEqual(new Set(['a'])); // a Set does not survive JSON: kept as is
    expect(el.isDirty).toBe(true);
    expect(el.querySelector('input')?.value).toBe('typed');
  });

  it('FormAssociatedElement applies a state restored before configuration is set', () => {
    const el = document.createElement('zz-restore-note-form') as NoteForm;
    document.body.append(el);
    el.formStateRestoreCallback(JSON.stringify({ note: 'early' }), 'restore');
    el.configure({ id: '1' });
    expect(el.draftNote).toBe('early');
    expect(el.isDirty).toBe(true);
  });

  it('FormAssociatedElement ignores state that is not a serialised draft', () => {
    const el = document.createElement('zz-restore-note-form') as NoteForm;
    document.body.append(el);
    el.configure({ id: '1' });
    el.formStateRestoreCallback('not json', 'restore');
    el.formStateRestoreCallback(null, 'restore');
    el.formStateRestoreCallback(new FormData(), 'restore');
    expect(el.draftNote).toBe('');
    expect(el.isDirty).toBe(false);
  });

  it('RadioGroupElement restores the selection', () => {
    const el = document.createElement('zrs-radio-group') as RadioGroupElement;
    el.innerHTML = '<zrs-radio value="a">A</zrs-radio><zrs-radio value="b">B</zrs-radio>';
    document.body.append(el);
    expect(el.value).toBe('');
    el.formStateRestoreCallback('b', 'restore');
    expect(el.value).toBe('b');
    el.formStateRestoreCallback(null, 'restore');
    expect(el.value).toBe('');
  });
});

interface TaskDraft {
  assignee: { id: string } | null;
  attachments?: unknown;
  done: boolean;
  due: string | null;
  labels: string[];
  name: string;
  nickname?: string | undefined;
  score: number;
  size: bigint;
}

/** A draft with one member of each kind `restoresMember` decides on, using the default hook. */
class TaskForm extends FormAssociatedElement<Partial<TaskDraft>, TaskDraft, TaskDraft> {
  public override configure(configuration: Partial<TaskDraft>): void {
    super.configure(configuration);
  }
  protected commitValue(): void {}
  protected createDraft(configuration: Partial<TaskDraft>): TaskDraft {
    return {
      assignee: null,
      done: false,
      due: null,
      labels: [],
      name: 'a',
      score: 1,
      size: 1n,
      ...configuration,
    };
  }
  protected fieldLabel(field: string): string {
    return field;
  }
  protected parseDraft(draft: TaskDraft): FormSchemaResult<TaskDraft> {
    return { data: draft, success: true };
  }
  protected template(): TemplateResult {
    return html``;
  }
  public edit(changes: Partial<TaskDraft>): void {
    this.updateDraft(changes);
  }
  public get currentDraft(): TaskDraft {
    return this.draft;
  }
}
defineElement('zz-restore-task-form', TaskForm);

/** A {@link TaskForm} that declares an optional member and validates a nullable one. */
class DeclaredTaskForm extends TaskForm {
  public readonly asked: string[] = [];
  protected override restoresMember(name: string, value: unknown, draft: TaskDraft): boolean {
    this.asked.push(name);
    if (name === 'nickname') return typeof value === 'string';
    if (name === 'due') return value === null || /^\d{4}-\d\d-\d\d$/u.test(String(value));
    return super.restoresMember(name, value, draft);
  }
}
defineElement('zz-restore-declared-task-form', DeclaredTaskForm);

function mountTask<Form extends TaskForm = TaskForm>(
  configuration: Partial<TaskDraft> = {},
  tag = 'zz-restore-task-form'
): Form {
  const el = document.createElement(tag) as Form;
  document.body.append(el);
  el.configure(configuration);
  return el;
}

describe('which members of a restored state reach the draft', () => {
  it('ignores a key the draft does not have', () => {
    const el = mountTask();
    el.formStateRestoreCallback('{"name":"b","extra":1,"toString":"x"}', 'restore');
    expect(el.currentDraft.name).toBe('b');
    expect(Object.hasOwn(el.currentDraft, 'extra')).toBe(false);
    expect(Object.hasOwn(el.currentDraft, 'toString')).toBe(false);
  });

  it('ignores __proto__, even when the hook accepts every member', () => {
    class AcceptAllForm extends TaskForm {
      protected override restoresMember(): boolean {
        return true;
      }
    }
    defineElement('zz-restore-accept-all-form', AcceptAllForm);
    for (const tag of ['zz-restore-task-form', 'zz-restore-accept-all-form']) {
      const el = mountTask({}, tag);
      el.formStateRestoreCallback('{"name":"b","__proto__":{"polluted":1}}', 'restore');
      expect(el.currentDraft.name).toBe('b');
      expect(Object.getPrototypeOf(el.currentDraft)).toBe(Object.prototype);
      expect((el.currentDraft as unknown as Record<string, unknown>).polluted).toBeUndefined();
    }
  });

  it.each([
    ['a number over a string', { name: 5 }],
    ['a string over a number', { score: '2' }],
    ['a string over a boolean', { done: 'true' }],
    ['an object over an array', { labels: { 0: 'x' } }],
    ['an array over an object', { assignee: ['x'] }],
    ['null over a string', { name: null }],
    ['null over an array', { labels: null }],
  ])('ignores a member of another JSON type: %s', (_case, saved) => {
    const el = mountTask({ assignee: { id: '1' } });
    const before = structuredClone(el.currentDraft);
    el.formStateRestoreCallback(JSON.stringify(saved), 'restore');
    expect(el.currentDraft).toEqual(before);
    expect(el.isDirty).toBe(false);
  });

  it('restores members of the same JSON type', () => {
    const el = mountTask({ assignee: { id: '1' } });
    const saved = { assignee: { id: '2' }, done: true, labels: ['x'], name: 'b', score: 2 };
    el.formStateRestoreCallback(JSON.stringify(saved), 'restore');
    expect(el.currentDraft).toEqual({ ...saved, due: null, size: 1n });
  });

  it('restores any value into a member that is null or undefined in the draft', () => {
    const el = mountTask({ nickname: undefined });
    el.formStateRestoreCallback('{"due":"2026-01-02","nickname":"Al"}', 'restore');
    expect(el.currentDraft.due).toBe('2026-01-02');
    expect(el.currentDraft.nickname).toBe('Al');
  });

  it('applies the same rules to a state restored before the first configuration', () => {
    const el = document.createElement('zz-restore-task-form') as TaskForm;
    el.formStateRestoreCallback('{"name":5,"extra":1,"due":"2026-01-02"}', 'restore');
    document.body.append(el);
    el.configure({});
    expect(el.currentDraft.name).toBe('a');
    expect(Object.hasOwn(el.currentDraft, 'extra')).toBe(false);
    expect(el.currentDraft.due).toBe('2026-01-02');
  });

  it('restoresMember() declares an absent member and validates a value', () => {
    const tag = 'zz-restore-declared-task-form';
    const el = mountTask<DeclaredTaskForm>({ due: '2026-01-01' }, tag);
    el.formStateRestoreCallback('{"nickname":"Al","due":null,"extra":1,"name":5}', 'restore');
    expect(el.currentDraft.nickname).toBe('Al');
    expect(el.currentDraft.due).toBeNull(); // the default would keep the date over a null
    expect(el.currentDraft.name).toBe('a');
    expect(Object.hasOwn(el.currentDraft, 'extra')).toBe(false);

    el.formStateRestoreCallback('{"nickname":7,"due":"soon"}', 'restore');
    expect(el.currentDraft.nickname).toBe('Al');
    expect(el.currentDraft.due).toBeNull();
  });

  it('never asks restoresMember() about a member JSON cannot round-trip', () => {
    const el = mountTask<DeclaredTaskForm>({}, 'zz-restore-declared-task-form');
    el.formStateRestoreCallback('{"name":"b","size":"9"}', 'restore');
    expect(el.asked).toEqual(['name']);
    expect(el.currentDraft.size).toBe(1n);
  });
});

describe('a draft that holds a file, a blob or a buffer, which JSON writes as {}', () => {
  const file = new File(['x'], 'plan.txt');
  const contents: ReadonlyArray<[string, unknown]> = [
    ['a file', file],
    ['a blob', new Blob(['x'])],
    ['a buffer', new ArrayBuffer(2)],
    ['bytes', new Uint8Array(2)],
    ['a list of files', [file, file]],
    ['a set of files', new Set([file])],
    ['a file in an object', { kind: 'plan', source: file }],
  ];

  it.each(contents)('a fresh form keeps its own value for %s', (_name, attachments) => {
    const calls = recordFormValues();
    mountTask().edit({ attachments, name: 'typed' });
    const [value, state] = calls.at(-1)!;
    expect(value).toContain('"attachments"');

    for (const own of [null, [], attachments]) {
      const el = mountTask({ attachments: own });
      el.formStateRestoreCallback(state as string, 'restore');
      expect(el.currentDraft.attachments).toBe(own);
      expect(el.currentDraft.name).toBe('typed');
    }
  });

  it('keeps the file of the form when an older version stored {} for it', () => {
    const el = mountTask({ attachments: file });
    el.formStateRestoreCallback('{"attachments":{},"name":"b"}', 'restore');
    expect(el.currentDraft.attachments).toBe(file);
    expect(el.currentDraft.name).toBe('b');
  });
});

describe('setFormValue restorable state', () => {
  it('FormAssociatedElement stores the serialised draft as restorable state by default', () => {
    const calls = recordFormValues();
    const el = document.createElement('zz-restore-note-form') as NoteForm;
    document.body.append(el);
    el.configure({ id: '1' });
    const saved = JSON.stringify({ note: '', tags: ['a'] });
    expect(calls.at(-1)).toEqual([saved, saved]);
  });

  it('FormAssociatedElement serialises the draft once per edit for both value and state', () => {
    const calls = recordFormValues();
    const el = document.createElement('zz-restore-counting-note-form') as CountingNoteForm;
    document.body.append(el);
    el.configure({ id: '1' });
    el.serializations = 0;

    el.edit('typed');

    expect(el.serializations).toBe(1);
    const saved = JSON.stringify({ note: 'typed', tags: ['a'] });
    expect(calls.at(-1)).toEqual([saved, saved]);
  });

  it('a form whose restoresFormState() is false stores no state and ignores one handed back', () => {
    const calls = recordFormValues();
    const el = document.createElement('zz-restore-unrestored-note-form') as UnrestoredNoteForm;
    document.body.append(el);
    el.configure({ id: '1' });
    el.edit('typed');

    expect(calls.at(-1)).toEqual([JSON.stringify({ note: 'typed', tags: ['a'] }), null]);
    expect(el.restorableStateCalls).toBe(0);

    el.formStateRestoreCallback(JSON.stringify({ note: 'restored' }), 'restore');
    expect(el.draftNote).toBe('typed');

    const early = document.createElement('zz-restore-unrestored-note-form') as UnrestoredNoteForm;
    early.formStateRestoreCallback(JSON.stringify({ note: 'restored' }), 'restore');
    early.configure({ id: '1' });
    expect(early.draftNote).toBe('');
  });

  it('FormAssociatedElement passes restorableState as state while the submission value is kept', async () => {
    const calls = recordFormValues();
    const el = document.createElement('zz-restore-secret-note-form') as SecretNoteForm;
    document.body.append(el);
    el.configure({ id: '1' });
    el.edit('hunter2');
    expect(calls.at(-1)).toEqual([JSON.stringify({ note: 'hunter2', tags: ['a'] }), null]);

    el.querySelector('form')!.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.at(-1)).toEqual([JSON.stringify({ note: 'hunter2', tags: ['a'] }), null]);
    expect(calls.every(([, state]) => state === null)).toBe(true);
  });
});

describe('handleSubmit with a primitive commit value', () => {
  it('submits a string commit value as the raw string, never JSON-quoted', () => {
    const calls = recordFormValues();
    const el = document.createElement('zz-restore-note-text-form') as NoteTextForm;
    document.body.append(el);
    el.configure({ id: '1' });
    el.edit('say "hi"');

    submitOwnForm(el);

    expect(el.value).toBe('say "hi"');
    expect(calls.at(-1)?.[0]).toBe('say "hi"');
  });

  it('submits a bigint commit value as its decimal string', () => {
    const calls = recordFormValues();
    const el = document.createElement('zz-restore-note-count-form') as NoteCountForm;
    document.body.append(el);
    el.configure({ id: '1' });
    el.edit('four');

    submitOwnForm(el);

    expect(calls.at(-1)?.[0]).toBe('4');
  });

  it('keeps the serialised draft as the restorable state, which a fresh element restores', () => {
    const calls = recordFormValues();
    const el = document.createElement('zz-restore-note-text-form') as NoteTextForm;
    document.body.append(el);
    el.configure({ id: '1' });
    el.edit('typed');

    submitOwnForm(el);

    const state = calls.at(-1)?.[1];
    // The same shape the previous version stored, so a state saved before the upgrade restores too.
    expect(state).toBe(JSON.stringify({ note: 'typed', tags: ['a'] }));
    const restored = document.createElement('zz-restore-note-text-form') as NoteTextForm;
    document.body.append(restored);
    restored.configure({ id: '2' });
    restored.formStateRestoreCallback(state as string, 'restore');
    expect(restored.draftNote).toBe('typed');
  });

  it('goes back to the draft when the commit is refused, for the value and the outer form', async () => {
    const el = document.createElement('zz-restore-refused-note-text-form') as RefusedNoteTextForm;
    el.name = 'note';
    const outer = document.createElement('form');
    outer.append(el);
    document.body.append(outer);
    el.configure({ id: '1' });
    el.edit('typed');
    const draft = JSON.stringify({ note: 'typed', tags: ['a'] });
    expect(el.value).toBe(draft);

    submitOwnForm(el);
    expect(el.value).toBe('typed');
    await vi.waitFor(() => expect(el.matches(':state(loading)')).toBe(false));

    expect(el.value).toBe(draft);
    expect(new FormData(outer).get('note')).toBe(draft);
  });
});
