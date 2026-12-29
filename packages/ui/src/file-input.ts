// File input primitive: a field for files, `<sb-file-input>`. It styles an `<input type="file">` the author
// wrote, or renders one from its attributes and submits through `ElementInternals` (ADR-0041 §4). Under it
// is the list of the chosen files, each with a button that removes it. Design reasoning:
// packages/ui/DESIGN.md, "file-input.ts".
//
// Rules:
//   - The native input always holds exactly the files in the list. Every change goes through `files`,
//     which writes the input, and every change of the input is read back into `files`: a choice, a reset,
//     what the browser puts back after Back (`pageShown()`), and what a script did before the next click.
//   - With `multiple`, a choice and a drop add to the list. Without it they replace the file.
//   - A file that breaks a limit stays in the list with its message, and the field is invalid until it is
//     removed. A folder is refused, since there is nothing in it to submit.
//   - The whole tag takes a drop. That is an addition: the input does everything without it (SC 2.5.7).
//   - A file name is shown through `visibleName()` in a `<bdi>`, and submitted as it is. The input's own
//     text would show it raw, so the input is drawn as its button alone (`text-[0px]`).
//   - The element reads no file and requests nothing. The application sends the files, or its form does,
//     and reports back through `fileStates`.
//   - Announced: the message of a file that was just chosen, and the start, the end and the failure of
//     a file. Never a step of its progress.
import {
  type ControlAdditions,
  declaredElement,
  declareElement,
  elementFactory,
} from '@statebloom/view/element';
import { formControl, type FormSubmission, reportChoice } from '@statebloom/view/forms';
import { messageLocale, messageSource, type MessageSource } from '@statebloom/view/messages';
import {
  defineElement,
  html,
  ifDefined,
  keyedRepeat,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { announce } from '@statebloom/view/announcer';
import { composeDescribedBy } from './aria.js';
import { button } from './button.js';
import { cn } from './cn.js';
import { fieldErrorMessage, fieldNotes, ownFieldLabel } from './field-label.js';
import {
  acceptedTypes,
  brokenLimit,
  formatSize,
  joinFiles,
  nameInText,
  sameFiles,
  visibleName,
} from './file-rules.js';
import type { FileInputMessages } from './messages.js';
import { progress } from './progress.js';

/** What the application says about one file it is sending. */
export type FileState =
  | {
      /** Percent, from 0 to 100. Without it the bar only shows that the file is on its way. */
      readonly progress?: number | undefined;
      readonly status: 'uploading';
    }
  | {
      /** The server has it. */
      readonly status: 'done';
    }
  | {
      /** What went wrong, in the user's language. Shown with the file and announced. */
      readonly message: string;
      readonly status: 'error';
    };

const NO_FILES: readonly File[] = [];

const fileInputText: MessageSource<FileInputMessages> = /* @__PURE__ */ messageSource({
  fileInput: {
    failed: (name, message) => `“${name}” was not uploaded. ${message}`,
    folder: (name) => `“${name}” is a folder. Choose the files in it instead.`,
    remove: 'Remove',
    removeFile: (name) => `Remove ${name}`,
    tooLarge: (name, limit) => `“${name}” is too large. A file can have up to ${limit}.`,
    tooMany: (name, limit) =>
      limit === 1
        ? `“${name}” is one file too many. Choose only 1 file.`
        : `“${name}” is over the limit of ${limit} files.`,
    uploaded: (name) => `Uploaded ${name}`,
    uploading: (name) => `Uploading ${name}`,
    wrongType: (name, types) =>
      `“${name}” is not of an accepted type. Accepted: ${types.join(', ')}.`,
  },
});

const isPositive = (value: number): boolean => value > 0;

/** What `<sb-file-input>` and `fileInput()` take. */
export const fileInputDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:block',
  props: {
    /** The visible `<label>` of the field, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name. */
    hideLabel: false,
    /** Ids of the elements that name the field, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the field. */
    describedby: { type: 'string' },
    /** Help that is always there, under the field and in its description. State the limits here. */
    hint: { type: 'string' },
    /** Shown under the field while `invalid` is set, and announced when it appears. */
    errorMessage: { type: 'string' },
    /** Marks the field as invalid. A file that breaks a limit does so by itself. */
    invalid: false,
    /** The name the form submits each file under. */
    name: { default: '', reflect: true },
    /** The form needs a file here. Shows a ` *` after the label. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** The types to choose from, as on `<input type="file">`: `.pdf,image/*`. The browser only filters
     * its dialog by them; the element also gives a file of another type a message. */
    accept: { type: 'string' },
    /** Takes several files. A choice then adds to the files that are there. */
    multiple: false,
    /** The largest size of one file, in bytes. */
    maxSize: { type: 'number', validate: isPositive },
    /** How many files `multiple` takes. */
    maxFiles: { type: 'number', validate: isPositive },
  },
  properties: {
    /** The chosen files, in order: what the form submits. */
    files: [] as readonly File[],
    /** How far the application is with sending each file. A file without an entry shows no state. Write
     * a new `Map` for each change. */
    fileStates: undefined as ReadonlyMap<File, FileState> | undefined,
  },
  events: { input: 'native', change: 'native' },
  current: ['files'],
  formValue: 'files',
  messages: fileInputText,
  rootClass: true,
  control: {
    authored: 'input[type="file"]',
    markup: '<label for="file">…</label> <input type="file" id="file">',
    native: ['name', 'required', 'disabled', 'accept', 'multiple'],
    rendered: 'input[id^="sb-file-input-"]',
  },
});

// Only the button of the native input is drawn: its text has no size, and `w-fit` keeps the empty place
// beside it from opening the dialog. The button looks like `button({ variant: 'outline' })`, whose
// classes cannot reach a pseudo-element.
const inputClass =
  'sb:mt-1 sb:block sb:w-fit sb:max-w-full sb:cursor-pointer sb:rounded-control sb:font-[family-name:inherit] sb:text-[0px] sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:disabled:cursor-not-allowed sb:disabled:opacity-50 sb:file:m-0 sb:file:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:file:cursor-[inherit] sb:file:rounded-control sb:file:border sb:file:border-solid sb:file:border-border-control sb:file:bg-surface sb:file:px-4 sb:file:py-1.5 sb:file:font-[family-name:inherit] sb:file:text-sm sb:file:font-medium sb:file:text-app-fg sb:hover:enabled:file:bg-surface-muted';

// For an input that refers to the label around it (`#labelAround()`). WebKit makes the text beside the button
// the title of the input, and VoiceOver then leaves out a name from `aria-labelledby`. A button as wide as the
// input leaves no room for that text, so there is none.
const labelledClass = 'sb:file:w-full';

// As in `input.ts`: a dashed border is what forced colors leave of the red one.
const invalidClass =
  'sb:file:border-2 sb:file:border-destructive sb:forced-colors:file:border-dashed sb:forced-colors:file:border-[ButtonBorder]';

// An outline takes no space, so nothing moves while files are held over the field.
const dropClass =
  'sb:data-[dragging]:rounded-control sb:data-[dragging]:outline-2 sb:data-[dragging]:outline-offset-4 sb:data-[dragging]:outline-dashed sb:data-[dragging]:outline-focus-ring sb:forced-colors:data-[dragging]:[outline-color:Highlight]';

// The author's `<label for>` beside their input. A wrapping one gets `labelClass`; this one is styled from
// the tag, at no specificity, so that a class of the author's wins.
const separateLabelClass =
  'sb:[:where(&>label)]:text-sm sb:[:where(&>label)]:font-semibold sb:[:where(&>label)]:text-app-fg';

const rowErrorClass =
  'sb:mt-1 sb:mb-0 sb:text-xs sb:font-medium sb:text-destructive-soft-text sb:wrap-anywhere';

let fileInputSeq = 0;

/**
 * `<sb-file-input>`: a field for files, in one of two forms.
 *
 * ```html
 * <sb-file-input max-size="5000000">
 *   <label for="docs">Attachments</label>
 *   <input type="file" id="docs" name="docs" multiple>
 * </sb-file-input>
 * <sb-file-input label="Attachments" name="docs" multiple max-size="5000000"></sb-file-input>
 * ```
 *
 * In the first the author writes the `<input>`, which owns its files, its events and what the form gets;
 * the element styles it and adds the list, the hint and the messages. In the second the element renders
 * the field, submits each file under `name`, and fires `input` and `change` when the files change.
 * `files` reads and writes them in both.
 *
 * The `<input>` can also stand inside its `<label>`. The element then adds `aria-labelledby` to it, so that
 * VoiceOver with Safari says its name.
 *
 * The limits help the user. They protect nothing: the server has to check every file again.
 */
export class FileInputElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(fileInputDeclaration))
{
  readonly #inputId = `sb-file-input-${(fileInputSeq += 1)}`;
  /** The native input that was last written. */
  #input: HTMLInputElement | null = null;
  /** The files it was given or read from, by which a write of `files` is told from a render. */
  #synced: readonly File[] = NO_FILES;
  /** The author's input among {@link #input}s, to tell one that replaces another. */
  #adopted: HTMLInputElement | null = null;
  /** The names of the folders in the last drop. */
  #folders: readonly string[] = [];
  /** What the host set with `setCustomValidity()`. */
  #customError = '';
  /** The message of the first file that breaks a limit. */
  #limitError = '';
  /** What {@link #problems} said at the last render. */
  #shownProblems: ReadonlyArray<string | undefined> = [];
  /** The last status of each file, once there was a render to compare with. */
  #statuses: WeakMap<File, FileState['status']> | undefined;
  /** What the drag entered last. It leaves the field when it leaves that. */
  #dragTarget: EventTarget | null = null;

  public constructor() {
    super();
    this.addEventListener('click', this.#onClick, true);
    this.addEventListener('input', this.#onAuthored, true);
    this.addEventListener('change', this.#onAuthored, true);
    this.addEventListener('dragenter', this.#onDrag);
    this.addEventListener('dragover', this.#onDrag);
    this.addEventListener('dragleave', this.#onDragLeave);
    this.addEventListener('drop', this.#onDrop);
  }

  /** `'file'`, as on the native control. */
  public get type(): 'file' {
    return 'file';
  }

  /** The `<input>` an author wrote owns its validity and submission. */
  protected override get authoredControl(): HTMLInputElement | null {
    return this.control as HTMLInputElement | null;
  }

  /** The browser validates the `<input>` inside, whoever wrote it. */
  protected override get validatedControl(): HTMLInputElement | null {
    return this.focusTarget as HTMLInputElement | null;
  }

  /** Make the field invalid with `message`, or lift that with `''`. A file that breaks a limit keeps it
   * invalid. Set an error here and not on an `<input>` of your own, which the element writes itself. */
  public override setCustomValidity(message: string): void {
    this.#customError = String(message);
    super.setCustomValidity(this.#customError || this.#limitError);
  }

  protected override formDisabledChanged(): void {
    if (this.isActive) this.#syncInput();
    this.requestUpdate();
  }

  protected override resetFormValue(): void {
    this.#folders = [];
    this.files = NO_FILES;
    this.requestUpdate();
  }

  /** The browser can choose the files again after Back, without an event: in every engine for an input
   * the author wrote, in Chromium also for the rendered one. */
  protected override pageShown(): void {
    this.#readInput();
  }

  /** The files cannot be stored as a state. Without any there is no entry, where a native input
   * submits an empty file. */
  protected override formSubmission(): FormSubmission {
    const { files, name } = this;
    if (this.control !== null || files.length === 0 || name === '') {
      return { state: null, value: null };
    }
    const value = new FormData();
    for (const file of files) value.append(name, file);
    return { state: null, value };
  }

  protected override optionChanged(name: string): void {
    // Out of the document too, once there is an input: the next render reads the files from it.
    if ((this.isActive || this.#input !== null) && name !== 'fileStates') this.#syncInput();
  }

  /** Bring the native input up to date with the options, and tell the form. */
  #syncInput(): void {
    const input = this.validatedControl;
    const { files } = this;
    if (input !== null) {
      if (this.control === null) {
        const { accept = '', multiple, required } = this;
        const disabled = this.isDisabled();
        if (input.accept !== accept) input.accept = accept;
        if (input.multiple !== multiple) input.multiple = multiple;
        if (input.required !== required) input.required = required;
        if (input.disabled !== disabled) input.disabled = disabled;
      }
      // Only for a write of `files`: a render can come after the browser put files back and before
      // `pageShown()`, and must not take them out.
      if (input !== this.#input) {
        this.#input = input;
        super.setCustomValidity(this.#customError || this.#limitError);
        if (files.length === 0) this.#readInput();
        else this.#writeInput(input, files);
      } else if (files !== this.#synced) {
        this.#writeInput(input, files);
      }
    }
    this.#syncLimits();
    this.syncForm();
  }

  #writeInput(input: HTMLInputElement, files: readonly File[]): void {
    this.#synced = files;
    if (sameFiles(input.files!, files)) return;
    if (files.length === 0) {
      input.value = '';
      return;
    }
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
  }

  /** Take over what the native input holds, for a change that came without an event. */
  #readInput(): void {
    const input = this.validatedControl;
    if (input === null || sameFiles(input.files!, this.files)) return;
    this.files = [...input.files!];
  }

  /** Take over what the user chose in the native input. Returns whether the files changed. */
  #takeChoice(input: HTMLInputElement): boolean {
    const chosen = [...input.files!];
    // Our own write, or the second event of one choice.
    if (sameFiles(chosen, this.files)) return false;
    return this.#choose(chosen, []);
  }

  /** The user chose or dropped `chosen`. Returns whether the files changed. */
  #choose(chosen: readonly File[], folders: readonly string[]): boolean {
    const held = this.files;
    const next = this.multiple && chosen.length > 0 ? joinFiles(held, chosen) : chosen;
    this.#folders = folders;
    this.requestUpdate();
    const changed = !sameFiles(next, held);
    // The same files again still have to go back into an input that holds the last choice alone.
    this.files = next;
    if (!changed) return false;
    const problems = this.#problems();
    const messages = next.flatMap((file, index) => {
      const problem = problems[index];
      return problem === undefined || held.includes(file) ? [] : [problem];
    });
    if (messages.length > 0) announce(messages.join(' '));
    return true;
  }

  /** Report a change the browser fires no event for. */
  #report(): void {
    const { authoredControl } = this;
    if (authoredControl !== null) {
      reportChoice(authoredControl);
      return;
    }
    this.emit('input');
    this.emit('change');
  }

  /** The message of each file that breaks a limit, by position. */
  #problems(): ReadonlyArray<string | undefined> {
    const { maxFiles = Infinity, maxSize = Infinity, multiple, text } = this;
    const types = acceptedTypes(this.accept);
    const maxCount = multiple ? maxFiles : 1;
    return this.files.map((file, index) => {
      const name = nameInText(file.name);
      switch (brokenLimit(file, index, { maxCount, maxSize, types })) {
        case 'type':
          return text.wrongType(name, types);
        case 'size':
          return text.tooLarge(name, formatSize(maxSize, messageLocale.peek()));
        case 'count':
          return text.tooMany(name, maxCount);
        case undefined:
          return undefined;
      }
    });
  }

  #syncLimits(problems = this.#problems()): void {
    const message = problems.find((problem) => problem !== undefined) ?? '';
    if (message === this.#limitError) return;
    this.#limitError = message;
    if (this.#customError === '') super.setCustomValidity(message);
  }

  protected override updated(): void {
    if (this.validatedControl === this.#input) {
      this.#syncLimits(this.#shownProblems); // the language can have changed
    } else {
      this.#syncInput();
    }
    this.toggleAttribute(
      'data-invalid',
      this.control === null
        ? this.invalid || this.#limitError !== ''
        : this.control.hasAttribute('data-invalid')
    );
    this.#announceStates();
  }

  /** Say which files have started, are done or have failed since the last render. */
  #announceStates(): void {
    const first = this.#statuses === undefined;
    const statuses = (this.#statuses ??= new WeakMap());
    for (const file of this.files) {
      const state = this.fileStates?.get(file);
      if (state?.status === statuses.get(file)) continue;
      if (state === undefined) {
        statuses.delete(file);
        continue;
      }
      statuses.set(file, state.status);
      if (first) continue;
      const name = nameInText(file.name);
      const { text } = this;
      if (state.status === 'uploading') announce(text.uploading(name));
      else if (state.status === 'done') announce(text.uploaded(name));
      else announce(text.failed(name, state.message));
    }
  }

  protected override decorateTag(): { readonly class: string } {
    return { class: `${dropClass} ${separateLabelClass}` };
  }

  protected override decorate(control: HTMLElement): ControlAdditions {
    const input = control as HTMLInputElement;
    // An input can come with files: chosen before the script ran, or put back by the browser. Only files
    // the host wrote before there was an input go into it.
    if (this.#adopted !== null || this.files.length === 0) this.#readInput();
    this.#adopted = input;
    const { content, describedBy, invalid } = this.#surroundings();
    const labelledBy = this.#labelAround(input);
    return {
      attributes: {
        'aria-invalid': invalid ? 'true' : undefined,
        // Never written. Listed, so that one the author adds later causes a render.
        'aria-label': undefined,
        'aria-labelledby': labelledBy,
      },
      class: cn(inputClass, labelledBy && labelledClass, invalid && invalidClass, this.rootClass),
      content,
      describedBy: [this.describedby, ...describedBy],
      labelClass: 'sb:block sb:text-sm sb:font-semibold sb:text-app-fg',
    };
  }

  /** The id of the `<label>` around the author's `input`, where that label alone names it: VoiceOver does
   * not say the name such a label gives a file field, only one from `aria-labelledby` (#1034). */
  #labelAround(input: HTMLInputElement): string | undefined {
    const [label, another] = input.labels ?? [];
    if (label === undefined || another !== undefined || input.hasAttribute('aria-label')) {
      return undefined;
    }
    // One around the tag would read the hint and the list too, and one beside the input is heard.
    if (!this.contains(label) || !label.contains(input)) return undefined;
    if (label.id === '') label.id = `${this.#inputId}-label`;
    return label.id;
  }

  protected override template(): TemplateResult {
    const { labelledby } = this;
    const id = this.#inputId;
    const { ariaLabel, ariaLabelledby, label } = ownFieldLabel(
      id,
      this,
      labelledby === undefined && this.label === undefined ? this.outsideLabel() : undefined
    );
    const { content, describedBy, invalid } = this.#surroundings();
    return html`
      ${label}
      <input
        accept=${ifDefined(this.accept)}
        aria-describedby=${composeDescribedBy(this.describedby, ...describedBy) ?? nothing}
        aria-invalid=${invalid ? 'true' : 'false'}
        aria-label=${ariaLabel ?? nothing}
        aria-labelledby=${ariaLabelledby ?? nothing}
        class=${cn(inputClass, invalid && invalidClass, this.rootClass)}
        data-testid=${this.testId ?? nothing}
        ?autofocus=${this.autofocus}
        ?disabled=${this.isDisabled()}
        id=${id}
        ?multiple=${this.multiple}
        ?required=${this.required}
        type="file"
        @change=${this.#onChange}
        @input=${this.#onInput}
      />
      ${content}
    `;
  }

  /** What stands under the input in both forms, and what the input says of it. */
  #surroundings(): {
    readonly content: TemplateResult;
    readonly describedBy: ReadonlyArray<string | undefined>;
    readonly invalid: boolean;
  } {
    const { files, text } = this;
    const id = this.#inputId;
    const { content: notes, errorId, hintId } = fieldNotes(id, this);
    const problems = this.#problems();
    this.#shownProblems = problems;
    const first = problems.findIndex((problem) => problem !== undefined);
    const folders = this.#folders.map((name) => text.folder(nameInText(name))).join(' ');
    const foldersId = `${id}-folders`;
    return {
      content: html`${notes}${folders === '' ? nothing : fieldErrorMessage(foldersId, folders)}${
        files.length === 0
          ? nothing
          : html`<ul
              class="sb:mx-0 sb:mt-2 sb:mb-0 sb:flex sb:list-none sb:flex-col sb:gap-2 sb:p-0"
              role="list"
            >
              ${keyedRepeat(
                files,
                (file) => file,
                (file, index) => this.#row(file, problems[index], `${id}-file-${index}`)
              )}
            </ul>`
      }`,
      describedBy: [
        hintId,
        errorId,
        folders === '' ? undefined : foldersId,
        first === -1 ? undefined : `${id}-file-${first}`,
      ],
      invalid: this.invalid || first !== -1,
    };
  }

  #row(
    file: File,
    problem: string | undefined,
    problemId: string // parse-once-exempt: the id of a DOM element
  ): TemplateResult {
    const { text } = this;
    const state = this.fileStates?.get(file);
    const name = nameInText(file.name);
    const uploading = state?.status === 'uploading';
    return html`<li
      class="sb:flex sb:flex-wrap sb:items-center sb:gap-x-3 sb:gap-y-2 sb:rounded-control sb:border sb:border-solid sb:border-border sb:bg-surface sb:p-2 sb:text-sm sb:text-app-fg"
      data-state=${state?.status ?? nothing}
    >
      <div class="sb:min-w-0 sb:grow sb:basis-40">
        <div class="sb:font-medium sb:wrap-anywhere"><bdi>${visibleName(file.name)}</bdi></div>
        <div class="sb:text-xs sb:text-text-muted">
          <span dir="auto">${formatSize(file.size, messageLocale.peek())}</span>
        </div>
        ${
          uploading
            ? progress({
                class: 'sb:mt-2',
                indeterminate: state.progress === undefined,
                label: text.uploading(name),
                size: 'sm',
                value: state.progress,
              })
            : nothing
        }
        ${
          state?.status === 'done'
            ? html`<p
                class="sb:mt-1 sb:mb-0 sb:text-xs sb:font-medium sb:text-success-soft-text sb:wrap-anywhere"
              >
                ${text.uploaded(name)}
              </p>`
            : nothing
        }
        ${
          state?.status === 'error'
            ? html`<p class=${rowErrorClass}>${text.failed(name, state.message)}</p>`
            : nothing
        }
        ${problem === undefined ? nothing : html`<p class=${rowErrorClass} id=${problemId}>${problem}</p>`}
      </div>
      ${button(
        {
          attrs: { 'data-file-remove': '' },
          disabled: this.isDisabled(),
          label: text.removeFile(name),
          onClick: () => this.#remove(file),
          size: 'sm',
          variant: 'outline',
        },
        text.remove
      )}
    </li>`;
  }

  #remove(file: File): void {
    const { files } = this;
    const index = files.indexOf(file);
    this.#folders = [];
    this.files = files.filter((other) => other !== file);
    this.#report();
    this.flushUpdate();
    const buttons = this.querySelectorAll<HTMLElement>('[data-file-remove]');
    (buttons[index] ?? buttons[index - 1] ?? this.focusTarget)?.focus();
  }

  readonly #onInput = (event: Event): void => {
    event.stopPropagation(); // `change` follows, and reports both
  };

  readonly #onChange = (event: Event): void => {
    event.stopPropagation();
    if (this.#takeChoice(event.currentTarget as HTMLInputElement)) this.#report();
  };

  /** An event of the author's input, before the author's listeners: they then read the whole list. */
  readonly #onAuthored = (event: Event): void => {
    const { authoredControl } = this;
    if (authoredControl !== null && event.target === authoredControl) {
      this.#takeChoice(authoredControl);
    }
  };

  /** A script can have emptied the input since the last render, and the next choice adds to the list. */
  readonly #onClick = (event: Event): void => {
    if (event.target === this.authoredControl) this.#readInput();
  };

  /** The files of a drag, or `null` for text, a link or anything else the field has no use for. */
  #draggedFiles({ dataTransfer }: DragEvent): DataTransfer | null {
    const files = 'Files'; // not-ui-text: the platform's name for a drag of files
    return this.isActive && dataTransfer?.types.includes(files) === true ? dataTransfer : null;
  }

  readonly #onDrag = (event: DragEvent): void => {
    const transfer = this.#draggedFiles(event);
    if (transfer === null) return;
    // Also over a disabled field: the browser would leave the page and open the file.
    event.preventDefault();
    const disabled = this.isDisabled();
    transfer.dropEffect = disabled ? 'none' : 'copy';
    if (event.type === 'dragenter') this.#dragTarget = event.target;
    this.toggleAttribute('data-dragging', !disabled);
  };

  readonly #onDragLeave = (event: DragEvent): void => {
    // The next element is entered before this one is left.
    if (event.target === this.#dragTarget) this.removeAttribute('data-dragging');
  };

  readonly #onDrop = (event: DragEvent): void => {
    const transfer = this.#draggedFiles(event);
    if (transfer === null) return;
    event.preventDefault();
    this.removeAttribute('data-dragging');
    if (this.isDisabled()) return;
    this.#readInput();
    const files: File[] = [];
    const folders: string[] = [];
    for (const item of transfer.items) {
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry();
      const file = entry?.isDirectory === true ? null : item.getAsFile();
      if (file !== null) files.push(file);
      else if (entry !== null) folders.push(entry.name);
    }
    // A folder alone leaves the files as they are.
    if (this.#choose(files.length === 0 ? this.files : files, folders)) this.#report();
  };
}

/**
 * `<sb-file-input>` for a lit template. `onInput` and `onChange` receive the files:
 *
 * ```ts
 * fileInput({ label: 'Attachments', multiple: true, onChange: (files) => attachments.set(files) });
 * ```
 */
export const fileInput = /* @__PURE__ */ elementFactory(FileInputElement, 'file-input');

/** StateBloom's default tag for the file input (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineFileInput} to register under another. */
export const FILE_INPUT_DEFAULT_TAG = 'sb-file-input';

/**
 * Register {@link FileInputElement} under `tag` (default {@link FILE_INPUT_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineFileInput(tag: `${string}-${string}` = resolveTag('file-input')): void {
  defineElement(tag, FileInputElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-file-input': FileInputElement;
  }
}
