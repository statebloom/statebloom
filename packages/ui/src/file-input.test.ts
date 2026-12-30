// `<sb-file-input>` in each engine: choosing, dropping and removing in both forms, the limits and their
// messages, what is shown of a name, and what is announced about a file. Its form members are in
// `form-control.conformance.test.ts`; a real server, Back and the page policy are in
// `file-input.browser.test.ts`.
import './test-setup.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { signal } from '@statebloom/view';
import { taskEnd, renderInto } from './declared.test.support.js';
import { defineFileInput, fileInput, type FileInputElement, type FileState } from './file-input.js';

const spoken = vi.hoisted(() => [] as string[]);
vi.mock('@statebloom/view/announcer', async (original) => ({
  ...(await original<typeof import('@statebloom/view/announcer')>()),
  announce: (message: string) => void spoken.push(message),
}));

beforeAll(() => defineFileInput());
beforeEach(() => void spoken.splice(0));
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const file = (name: string, size = 1, type = ''): File =>
  new File(['x'.repeat(size)], name, { type });
const names = (files: Iterable<File>): string[] => Array.from(files, ({ name }) => name);

type Options = Partial<Omit<FileInputElement, keyof HTMLElement>>;

/** The element in one of its two forms, in a form. `options` that belong to a native input go on it. */
function mount(form: 'attributes' | 'authored', options: Options = {}) {
  const owner = document.createElement('form');
  const el = document.createElement('sb-file-input');
  const { accept, multiple, required, ...own } = options;
  const native = { ...(accept !== undefined && { accept }), multiple: multiple ?? false };
  if (form === 'authored') {
    const label = document.createElement('label');
    const input = document.createElement('input');
    Object.assign(input, { ...native, name: 'docs', required: required ?? false, type: 'file' });
    label.append('Files ', input);
    el.append(label);
  } else {
    Object.assign(el, { ...native, label: 'Files', name: 'docs', required: required ?? false });
  }
  Object.assign(el, own);
  owner.append(el);
  document.body.append(owner);
  const heard: string[] = [];
  for (const type of ['input', 'change']) {
    owner.addEventListener(type, ({ target }) =>
      heard.push(`${type} ${(target as Element).localName} ${names(el.files).join()}`)
    );
  }
  return { el, heard, input: el.querySelector('input')!, owner };
}

const rows = (el: Element): string[] =>
  Array.from(el.querySelectorAll('li bdi'), ({ textContent }) => textContent);
const removeButtons = (el: Element): HTMLElement[] => [
  ...el.querySelectorAll<HTMLElement>('[data-file-remove]'),
];

function drag(type: string, target: Element, ...files: File[]): DragEvent {
  const dataTransfer = new DataTransfer();
  for (const dropped of files) dataTransfer.items.add(dropped);
  const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
  target.dispatchEvent(event);
  return event;
}

/** Make the dropped item `name` a folder: a script cannot put one into a `DataTransfer`. */
function folderNamed(name: string): void {
  vi.spyOn(DataTransferItem.prototype, 'webkitGetAsEntry').mockImplementation(function (
    this: DataTransferItem
  ) {
    const isDirectory = this.getAsFile()?.name === name;
    return { isDirectory, isFile: !isDirectory, name } as FileSystemEntry;
  });
}

describe('the name of an input the author wrote', () => {
  // A locator finds the input by its name, so each expectation makes its own.
  const expectName = async (name: string): Promise<void> => {
    await taskEnd();
    const input = page.elementLocator(document.querySelector('input')!);
    await expect.element(input).toHaveAccessibleName(name);
  };

  it.each([
    ['its label', '<label>Logo <input type="file"></label>', 'Logo'],
    [
      'its aria-label',
      '<label>Logo <input type="file" aria-label="Company logo"></label>',
      'Company logo',
    ],
    [
      'its aria-labelledby',
      '<b id="other">Emblem</b><label>Logo <input type="file" aria-labelledby="other"></label>',
      'Emblem',
    ],
    [
      'each of its labels',
      '<label>Logo <input type="file" id="logo"></label><label for="logo">of the company</label>',
      'Logo of the company',
    ],
  ])('is %s', async (_case, children, name) => {
    document.body.innerHTML = `<sb-file-input hint="A PNG.">${children}</sb-file-input>`;
    await expectName(name);
  });

  // The full-width button takes away the file status that VoiceOver says, so only the wrapped input has it.
  it('takes the status text away only from an input inside its label', async () => {
    document.body.innerHTML = `
      <sb-file-input><label>Logo <input type="file"></label></sb-file-input>
      <sb-file-input><label for="apart">Logo</label><input type="file" id="apart"></sb-file-input>`;
    await taskEnd();
    const [around, apart] = document.querySelectorAll('input');
    expect(around!.classList).toContain('sb:file:w-full');
    expect(apart!.classList).not.toContain('sb:file:w-full');
    expect(apart!.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('follows its label, keeps an id of the author, and gives way to a later aria-label', async () => {
    document.body.innerHTML =
      '<sb-file-input><label id="mine">Logo <input type="file"></label></sb-file-input>';
    await expectName('Logo');
    const label = document.querySelector('label')!;
    expect(label.id).toBe('mine');
    label.firstChild!.nodeValue = 'Emblem ';
    await expectName('Emblem');
    document.querySelector('input')!.setAttribute('aria-label', 'Company logo');
    await expectName('Company logo');
  });
});

describe.each(['attributes', 'authored'] as const)('the %s form', (form) => {
  const source = form === 'authored' ? 'input' : 'sb-file-input';

  it('lists the chosen files, and the native input holds the same ones', async () => {
    const { el, heard, input, owner } = mount(form, { multiple: true });
    await userEvent.upload(input, [file('a.txt', 1500), file('b.txt')]);
    await taskEnd();
    expect(rows(el)).toEqual(['a.txt', 'b.txt']);
    expect(el.querySelector('li')!.textContent).toContain('1.5 kB');
    expect(names(input.files!)).toEqual(['a.txt', 'b.txt']);
    expect(names(new FormData(owner).getAll('docs') as File[])).toEqual(['a.txt', 'b.txt']);
    expect(heard).toEqual([`input ${source} a.txt,b.txt`, `change ${source} a.txt,b.txt`]);
  });

  it('adds a second choice with `multiple`, once per file, and replaces without it', async () => {
    const several = mount(form, { multiple: true });
    const [a, b] = [file('a.txt'), file('b.txt')];
    several.el.files = [a];
    await userEvent.upload(several.input, [b]);
    expect(several.el.files[0]).toBe(a);
    expect(names(several.el.files)).toEqual(['a.txt', 'b.txt']);
    drag('drop', several.el, a);
    expect(names(several.el.files)).toEqual(['a.txt', 'b.txt']);

    const single = mount(form);
    single.el.files = [a];
    await userEvent.upload(single.input, b);
    expect(names(single.el.files)).toEqual(['b.txt']);
    expect(names(single.input.files!)).toEqual(['b.txt']);
  });

  it('removes from the keyboard and moves focus to the next, the previous, then the field', async () => {
    const { el, heard, input } = mount(form, { multiple: true });
    el.files = ['a.txt', 'b.txt', 'c.txt'].map((name) => file(name));
    await taskEnd();
    await expect
      .element(page.elementLocator(removeButtons(el)[1]!))
      .toHaveAccessibleName('Remove b.txt');

    removeButtons(el)[1]!.focus();
    await userEvent.keyboard('{Enter}');
    expect(names(input.files!)).toEqual(['a.txt', 'c.txt']);
    expect(document.activeElement).toBe(removeButtons(el)[1]);
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Remove c.txt');
    expect(heard).toEqual([`input ${source} a.txt,c.txt`, `change ${source} a.txt,c.txt`]);

    await userEvent.keyboard(' ');
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Remove a.txt');
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(input);
    expect(input.files!.length).toBe(0);
    expect(el.querySelector('ul')).toBeNull();
  });

  it('takes a drop anywhere on the tag, shows that it will, and reports it', async () => {
    const { el, heard, input } = mount(form, { multiple: true });
    const [label] = el.querySelectorAll('label');
    expect(drag('dragenter', el, file('a.txt')).defaultPrevented).toBe(true);
    // The next element is entered before the last one is left.
    drag('dragenter', label!, file('a.txt'));
    drag('dragleave', el, file('a.txt'));
    expect(el.hasAttribute('data-dragging')).toBe(true);
    drag('dragleave', label!, file('a.txt'));
    expect(el.hasAttribute('data-dragging')).toBe(false);

    expect(drag('dragover', label!, file('a.txt')).defaultPrevented).toBe(true);
    expect(drag('drop', label!, file('a.txt'), file('b.txt')).defaultPrevented).toBe(true);
    expect(el.hasAttribute('data-dragging')).toBe(false);
    expect(names(input.files!)).toEqual(['a.txt', 'b.txt']);
    expect(heard).toEqual([`input ${source} a.txt,b.txt`, `change ${source} a.txt,b.txt`]);
  });

  it('refuses a drop while disabled, and the browser does not open the file', async () => {
    const { el, heard, input } = mount(form);
    el.disabled = true;
    expect(drag('dragover', el, file('a.txt')).defaultPrevented).toBe(true);
    expect(el.hasAttribute('data-dragging')).toBe(false);
    expect(drag('drop', el, file('a.txt')).defaultPrevented).toBe(true);
    expect(input.files!.length).toBe(0);
    expect(heard).toEqual([]);
  });

  it('leaves a drag of text alone', () => {
    const { el } = mount(form);
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', 'words');
    const event = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer });
    el.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it.each(['*/*', '*'])('takes a file of any type with accept=%j', async (accept) => {
    const { el, input, owner } = mount(form, { accept });
    await userEvent.upload(input, file('photo.png', 1, 'image/png'));
    await taskEnd();
    expect(rows(el)).toEqual(['photo.png']);
    expect(el.querySelector('ul')!.textContent).not.toContain('accepted type');
    expect(owner.checkValidity()).toBe(true);
    expect(input.getAttribute('aria-invalid')).not.toBe('true');
    expect(spoken).toEqual([]);
  });

  const limits: ReadonlyArray<[string, Options, File[], string]> = [
    [
      'too large',
      { maxSize: 5 },
      [file('big.txt', 6)],
      '“big.txt” is too large. A file can have up to 5 bytes.',
    ],
    [
      'too many',
      { maxFiles: 1, multiple: true },
      [file('a.txt'), file('b.txt')],
      '“b.txt” is one file too many. Choose only 1 file.',
    ],
    [
      'a wrong type',
      { accept: '.pdf,image/*' },
      [file('a.txt', 1, 'text/plain')],
      '“a.txt” is not of an accepted type. Accepted: .pdf, image/*.',
    ],
  ];
  describe.each(limits)('a file that is %s', (_what, options, files, message) => {
    const ways: ReadonlyArray<[string, (mounted: ReturnType<typeof mount>) => unknown]> = [
      ['chosen', ({ input }) => userEvent.upload(input, files)],
      ['dropped', ({ el }) => drag('drop', el, ...files)],
      ['written by a script', ({ el }) => (el.files = files)],
    ];
    it.each(ways)(
      '%s, gets a message that blocks the form until it is removed',
      async (way, act) => {
        const { el, input, owner } = mount(form, options);
        await act({ el, input } as ReturnType<typeof mount>);
        // In the same call for the two that are synchronous.
        expect(el.validity.customError).toBe(true);
        expect(el.validationMessage).toBe(message);
        expect(owner.checkValidity()).toBe(false);
        await taskEnd();
        expect(el.querySelector('ul')!.textContent).toContain(message);
        await expect.element(page.elementLocator(input)).toHaveAccessibleDescription(message);
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(el.hasAttribute('data-invalid')).toBe(true);
        expect(spoken).toEqual(way === 'written by a script' ? [] : [message]);

        await userEvent.click(removeButtons(el).at(-1)!);
        expect(owner.checkValidity()).toBe(true);
        expect(input.getAttribute('aria-invalid')).not.toBe('true');
        expect(el.hasAttribute('data-invalid')).toBe(false);
      }
    );
  });

  it('without `multiple` lists every dropped file and asks for one', async () => {
    const { el, input } = mount(form);
    drag('drop', el, file('a.txt'), file('b.txt'));
    await taskEnd();
    expect(rows(el)).toEqual(['a.txt', 'b.txt']);
    expect(names(input.files!)).toEqual(['a.txt', 'b.txt']);
    expect(el.validationMessage).toBe('“b.txt” is one file too many. Choose only 1 file.');
  });

  it('refuses a folder by name, reads nothing of it, and takes the files beside it', async () => {
    folderNamed('Photos');
    const { el, heard, input, owner } = mount(form, { multiple: true });
    drag('drop', el, file('Photos'));
    await taskEnd();
    const message = '“Photos” is a folder. Choose the files in it instead.';
    expect(el.querySelector('[role="alert"]')!.textContent!.trim()).toBe(message);
    await expect.element(page.elementLocator(input)).toHaveAccessibleDescription(message);
    expect(heard).toEqual([]);
    expect(owner.checkValidity()).toBe(true);

    drag('drop', el, file('Photos'), file('a.txt'));
    await taskEnd();
    expect(rows(el)).toEqual(['a.txt']);
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    await userEvent.click(removeButtons(el)[0]!);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('says that a required file is missing, in the words of the browser', async () => {
    const { el, owner } = mount(form, { required: true });
    expect(el.validity.valueMissing).toBe(true);
    expect(el.validationMessage).not.toBe('');
    el.files = [file('a.txt')];
    expect(owner.checkValidity()).toBe(true);
    owner.reset();
    expect(el.files).toEqual([]);
    expect(el.validity.valueMissing).toBe(true);
    await taskEnd();
    expect(el.querySelector('ul')).toBeNull();
  });

  it('keeps an error of the host beside its own', () => {
    const { el } = mount(form, { maxSize: 1 });
    el.setCustomValidity('Taken.');
    el.files = [file('big.txt', 2)];
    expect(el.validationMessage).toBe('Taken.');
    el.setCustomValidity('');
    expect(el.validationMessage).toContain('big.txt');
    el.files = [];
    expect(el.validity.valid).toBe(true);
  });

  it('shows a name as text with signs for what has no shape, and submits it unchanged', async () => {
    const { el, input, owner } = mount(form, { maxSize: 1, multiple: true });
    const markup = '<img src=x onerror=alert(1)>.png';
    const turned = 'exe\u202Egnp.txt';
    el.files = [file(markup), file(turned, 2)];
    await taskEnd();
    expect(rows(el)).toEqual([markup, 'exe[U+202E]gnp.txt']);
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).not.toContain('\u202E');
    expect(el.validationMessage).toContain('“exe[U+202E]gnp.txt” is too large');
    expect(removeButtons(el)[1]!.getAttribute('aria-label')).toBe('Remove exe[U+202E]gnp.txt');
    expect(names(input.files!)).toEqual([markup, turned]);
    expect(names(new FormData(owner).getAll('docs') as File[])).toEqual([markup, turned]);
  });

  it('shows progress under the name of the file and announces its start, end and failure once', async () => {
    const { el } = mount(form, { multiple: true });
    const [a, b] = [file('a.txt'), file('b.txt')];
    el.files = [a, b];
    await taskEnd();
    const report = async (...states: Array<[File, FileState]>): Promise<string[]> => {
      el.fileStates = new Map(states);
      await taskEnd();
      return spoken.splice(0);
    };
    expect(await report([a, { status: 'uploading' }])).toEqual(['Uploading a.txt']);
    const bar = el.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Uploading a.txt');
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    for (const progress of [10, 60, 100]) {
      expect(await report([a, { progress, status: 'uploading' }])).toEqual([]);
      expect(el.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe(
        String(progress)
      );
    }
    const failed = { message: 'The connection was lost.', status: 'error' } as const;
    expect(await report([a, { status: 'done' }], [b, failed])).toEqual([
      'Uploaded a.txt',
      '“b.txt” was not uploaded. The connection was lost.',
    ]);
    expect(el.querySelector('[role="progressbar"]')).toBeNull();
    expect(el.querySelectorAll('li')[1]!.textContent).toContain('The connection was lost.');
    expect(await report([a, { status: 'done' }], [b, { ...failed }])).toEqual([]);
    // Tried again.
    expect(await report([b, { status: 'uploading' }])).toEqual(['Uploading b.txt']);
  });

  it('formats no size anew for a step of an upload, and looks at the limits once', async () => {
    const wrongType = vi.fn(() => 'Not a PDF.');
    const { el } = mount(form, { accept: '.pdf', maxSize: 5, multiple: true });
    el.messages = { wrongType };
    const [large, text] = [file('a.pdf', 1500), file('b.txt', 1, 'text/plain')];
    el.files = [large, text];
    el.fileStates = new Map([[large, { progress: 1, status: 'uploading' }]]);
    await taskEnd();
    const formatter = vi.spyOn(Intl, 'NumberFormat');
    wrongType.mockClear();

    el.fileStates = new Map([[large, { progress: 2, status: 'uploading' }]]);
    await taskEnd();

    expect(el.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('2');
    expect(formatter).not.toHaveBeenCalled();
    expect(wrongType).toHaveBeenCalledTimes(1);
  });

  it('comes back with its files after it was taken out of the page', async () => {
    const { el, input, owner } = mount(form);
    el.remove();
    el.files = [file('a.txt')];
    owner.append(el);
    await taskEnd();
    expect(rows(el)).toEqual(['a.txt']);
    expect(names(input.files!)).toEqual(['a.txt']);
  });
});

describe('an authored input', () => {
  it('may hold files before the element is defined', async () => {
    const { el, input } = mount('authored', { multiple: true });
    // What the browser puts back, or the user chose before the script ran.
    const early = document.createElement('div');
    early.innerHTML =
      '<sb-file-input defer-hydration><label>Files <input type="file"></label></sb-file-input>';
    document.body.append(early);
    const waiting = early.querySelector('sb-file-input')!;
    await userEvent.upload(early.querySelector('input')!, file('early.txt'));
    waiting.removeAttribute('defer-hydration');
    expect(rows(waiting)).toEqual(['early.txt']);
    expect(names(waiting.files)).toEqual(['early.txt']);
    expect(el.files).toEqual([]);
    expect(input.files!.length).toBe(0);
  });

  it('gives its listeners the whole list', async () => {
    const { el, input } = mount('authored', { multiple: true });
    el.files = [file('a.txt')];
    const seen: string[][] = [];
    input.addEventListener('input', () => seen.push(names(input.files!)));
    await userEvent.upload(input, file('b.txt'));
    expect(seen).toEqual([['a.txt', 'b.txt']]);
  });

  it('does not bring back files that a script took out', async () => {
    const { el, input } = mount('authored', { multiple: true });
    el.files = [file('a.txt')];
    input.value = '';
    drag('drop', el, file('b.txt'));
    expect(names(el.files)).toEqual(['b.txt']);
  });

  it('replaced by another one shows the files of that one', async () => {
    const { el, input } = mount('authored', { maxSize: 1 });
    el.files = [file('big.txt', 2)];
    const next = document.createElement('input');
    next.type = 'file';
    input.replaceWith(next);
    await taskEnd();
    expect(el.files).toEqual([]);
    expect(rows(el)).toEqual([]);
    expect(el.validity.valid).toBe(true);
  });
});

describe('the label of an authored input', () => {
  const sheet = document.createElement('link');
  beforeAll(async () => {
    sheet.rel = 'stylesheet';
    sheet.href = new URL('../styles.css', import.meta.url).href;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    sheet.addEventListener('load', () => resolve());
    sheet.addEventListener('error', reject);
    document.head.append(sheet);
    await promise;
  });
  afterAll(() => sheet.remove());

  it('looks the same beside the input as around it, and yields to a class of the author', () => {
    const host = document.createElement('div');
    host.innerHTML = `
      <style>.author { font-weight: 400 }</style>
      <sb-file-input><label>Around <input type="file"></label></sb-file-input>
      <sb-file-input><label for="beside">Beside</label><input type="file" id="beside"></sb-file-input>
      <sb-file-input><label class="author" for="own">Own</label><input type="file" id="own"></sb-file-input>`;
    document.body.append(host);
    const [around, beside, own] = [...host.querySelectorAll('label')].map((label) => {
      const { color, fontSize, fontWeight } = getComputedStyle(label);
      return { color, fontSize, fontWeight };
    });
    expect(beside).toEqual(around);
    expect(beside!.fontWeight).toBe('600');
    expect(own!.fontWeight).toBe('400');
  });
});

describe('fileInput()', () => {
  it('puts back the files of the host when it does not accept a change', async () => {
    const held = file('a.txt');
    const files = signal<readonly File[]>([held]);
    const onChange = vi.fn();
    const template = () => fileInput({ files: files(), label: 'Files', multiple: true, onChange });
    const host = renderInto(template());
    const el = host.querySelector('sb-file-input')!;
    await userEvent.upload(el.querySelector('input')!, file('b.txt'));
    expect(names(onChange.mock.calls[0]![0] as File[])).toEqual(['a.txt', 'b.txt']);
    const { render } = await import('@statebloom/view');
    render(template(), host);
    await taskEnd();
    expect(rows(el)).toEqual(['a.txt']);
    expect(names(el.querySelector('input')!.files!)).toEqual(['a.txt']);
  });
});
