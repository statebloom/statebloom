// The message catalog: every built-in text of the elements, typed, in one place, and how an
// application replaces it (ADR-0041 §2). Entry point `@statebloom/view/messages`.
//
//   - `MessageCatalog` lists the text by element. `@statebloom/ui` adds its groups to the same
//     interface (`packages/ui/src/messages.ts`), so a translation is one object and `tsc` names what it
//     lacks.
//   - The English is not here. Each element holds its own in a `messageSource()` call, so a page loads
//     the text of the elements it uses. `pnpm check:built-in-text` fails on text anywhere else.
//   - An application gives the catalog a language with `provideMessages()` and `messageLocale`. Both are
//     signals underneath: mounted elements follow a change.
//   - Text for one element: its `messages` property.
//
// Which text wins, per message: `messages` of the element, the translation, English.
//
// Reasoning: packages/view/DESIGN.md, `messages.ts`.
import {
  computed,
  effect,
  signal,
  unowned,
  untrack,
  type Dispose,
  type Signal,
} from './signals.js';
import { checkTranslated } from './untranslated-text-check.js';

/** One validation failure, in the shape `FormAssociatedElement.parseDraft` returns issues in (a Zod
 * issue's `message`/`path` fields; this file depends only on that shape, never on Zod itself).
 * The person filling in the form reads `message` (by default, see {@link FormMessages.invalid}), so
 * write it for them: what is wrong and how to fix it. An empty `message` gets the generic text. */
export interface FormSchemaIssue {
  readonly message: string;
  readonly path: readonly PropertyKey[];
}

/** Validation text of the form controls and of `FormAssociatedElement`. */
export interface FormMessages {
  /**
   * The text for an issue of the field labelled `field`. English shows `issue.message`, or
   * "{field} is not valid." when that is empty. For a form-level issue (empty `path`) `field` is
   * `''`, and returning `''` shows `validationSummary`. A commit failure without a `message`, and a
   * `required` control without a value, arrive with an empty `message`.
   */
  readonly invalid: (field: string, issue: FormSchemaIssue) => string;
  /** Shown when saving failed. */
  readonly saveFailed: string;
  /** Shown when several fields are invalid, or a form-level issue has no text. */
  readonly validationSummary: string;
}

/** The part of {@link FormMessages} a single control uses. */
export type ControlMessages = Pick<FormMessages, 'invalid' | 'validationSummary'>;

/** Text of `fieldArray()`. */
export interface FieldArrayMessages {
  /** The Add button. */
  readonly add: string;
  /** The Remove button of a row. */
  readonly remove: string;
  /** Accessible name of the Remove button of row `position`, from 1. Contains `remove`. */
  readonly removeItem: (position: number) => string;
}

/** Text of `formErrorSummary()`. */
export interface FormErrorSummaryMessages {
  /** The heading above the list. */
  readonly title: string;
}

/** Text of `<sb-dialog>`, and of `openDialog()` and `openDrawer()`. */
export interface DialogMessages {
  /** Accessible name of the close button. */
  readonly close: string;
}

/** Text of `<sb-toaster>`. */
export interface ToasterMessages {
  /** Accessible name of the button that dismisses a toast. */
  readonly dismiss: string;
  /** Accessible name of the region that holds the toasts. */
  readonly region: string;
}

/** Text of `<sb-combobox>`. */
export interface ComboboxMessages {
  /** Shown and spoken when nothing matches. */
  readonly empty: string;
  /** The row after a capped list: `count` matches are not shown. */
  readonly more: (count: number) => string;
  /** Spoken after a pause in typing: `count` options match, at least 1. */
  readonly results: (count: number) => string;
}

/** Text of `<sb-command>`. */
export interface CommandMessages {
  /** Shown when nothing matches. */
  readonly empty: string;
  /** The line after a capped list: `count` matches are not shown. */
  readonly more: (count: number) => string;
  /** Spoken after a pause in typing: `count` commands match, or none. */
  readonly results: (count: number) => string;
}

/** Text of `<sb-virtual-list>` and `<sb-table>`. */
export interface GridMessages {
  /** Spoken when the cursor moves to row `position`, from 1, of `count`. */
  readonly row: (position: number, count: number) => string;
  /** Accessible name of the checkbox in the header of the selection column. */
  readonly selectAll: string;
  /** Accessible name of the checkbox of a row. `name` is what `rowLabel` returns for the row, or its
   * number when that is missing. */
  readonly selectRow: (name: string) => string;
}

/** Text of `shortcutText()` of `@statebloom/view/shortcuts`. */
export interface ShortcutMessages {
  /**
   * What the key `name` is called on a keyboard of this language, for example `Strg` for `Control`. `name` is
   * `Control`, `Alt`, `Shift` or the key as the shortcut has it (`Escape`, `Space`, `F2`). Return `name` for
   * a key whose name stays. A Mac shows symbols for the modifiers.
   */
  readonly keyName: (name: string) => string;
}

/** Text of `<sb-table>`, beside {@link GridMessages}. */
export interface TableMessages {
  /** Accessible description of a sortable header: that it can be activated. */
  readonly sort: string;
}

/** Text of `<sb-reorder-list>`, and of the handles in `<sb-table>` and `<sb-virtual-list>`. An `item` is what `itemLabel` returns for it, its text, or its position when it
 * has neither. Positions count from 1. */
export interface ReorderListMessages {
  /** Accessible name of the button that opens the menu of `item`. */
  readonly handle: (item: string) => string;
  /** Spoken after a move. */
  readonly moved: (item: string, position: number, count: number) => string;
  /** A choice of the menu, like the next three. */
  readonly moveDown: string;
  readonly moveToBottom: string;
  readonly moveToTop: string;
  readonly moveUp: string;
  /** Spoken when the application refused a move. */
  readonly notMoved: (item: string, position: number, count: number) => string;
  /** Spoken when a key asks for a move past the first or the last place. */
  readonly position: (item: string, position: number, count: number) => string;
  /** Shown on a handle of a table that is sorted by a column, and spoken when it is used: no row can be moved. */
  readonly sorted: string;
}

/** Text of `<sb-resizable>`. */
export interface ResizableMessages {
  /** Accessible name of the generated button that makes the first pane smaller. */
  readonly decrease: string;
  /** Accessible name of the generated button that makes the first pane larger. */
  readonly increase: string;
}

/**
 * Every built-in text, by element. Type a translation with it, and `tsc` reports a missing message.
 * It has the groups of `@statebloom/ui` as well in a program that imports that package.
 */
export interface MessageCatalog {
  readonly combobox: ComboboxMessages;
  readonly command: CommandMessages;
  readonly dialog: DialogMessages;
  readonly fieldArray: FieldArrayMessages;
  readonly form: FormMessages;
  readonly formErrorSummary: FormErrorSummaryMessages;
  readonly grid: GridMessages;
  readonly reorderList: ReorderListMessages;
  readonly resizable: ResizableMessages;
  readonly shortcut: ShortcutMessages;
  readonly table: TableMessages;
  readonly toaster: ToasterMessages;
}

/**
 * Returns the translation for `locale`, or `undefined` for English. A group that is left out stays
 * English. `locale` is {@link messageLocale}, or the page's `<html lang>` while that is not set.
 */
export type MessageProvider = (locale: string) => Partial<MessageCatalog> | undefined;

/** Built-in text an element shows or announces, and how to hear that it changed (a new locale). */
export interface MessageSource<M extends object> {
  /** The text now, with `override` over it. Tracked, like a signal. */
  read(override?: Partial<M>): M;
  /** Call `listener` after a change, until the returned function is called. */
  subscribe(listener: () => void): Dispose;
}

/** A {@link MessageSource} whose text is in the catalog. */
export interface CatalogSource<M extends object> extends MessageSource<M> {
  /** The English text, by group. */
  readonly english: Partial<MessageCatalog>;
}

/** What makes the text follow a change. */
interface Translator {
  /** The translation now. Tracked. */
  readonly current: () => Partial<MessageCatalog> | undefined;
  readonly subscribe: (listener: () => void) => Dispose;
}

// Set by `followed()`, so by the module's own load wherever the text can change. A production bundle that
// uses neither `messageLocale` nor `provideMessages` drops both signals, and with them this translator and
// the reactive graph: English is then all the text there is.
let translator: Translator | undefined;

/** `source`, a signal that decides the text, with the translator in place to follow it. */
function followed<T>(source: Signal<T>): Signal<T> {
  translator = { current: translation, subscribe };
  return source;
}

// Before the two signals: making one reads it.
const translation = /* @__PURE__ */ computed(() =>
  provider()?.(messageLocale() ?? globalThis.document?.documentElement.lang ?? '')
);

/**
 * The language of the built-in text, as a BCP 47 tag (`'de'`, `'pt-BR'`). The date picker also formats
 * dates in it. Set it when the user changes the language; `undefined` follows the page's
 * `<html lang>` as it was when the text was first read.
 */
export const messageLocale: Signal<string | undefined> = /* @__PURE__ */ followed(
  /* @__PURE__ */ signal<string | undefined>(undefined)
);

const provider = /* @__PURE__ */ followed(
  /* @__PURE__ */ signal<MessageProvider | undefined>(undefined)
);

// A bare `process.env.NODE_ENV` read in a `try`, for the reasons at `signals.ts`'s NODE_ENV gate: a
// production bundle folds the branch and drops the check. A page with no `process` gets it.
let check: typeof checkTranslated | undefined;
try {
  if (process.env.NODE_ENV !== 'production') check = checkTranslated;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  check = checkTranslated;
}

/**
 * Translate the built-in text. `next` runs again when {@link messageLocale} or a signal it reads
 * changes, and mounted elements show the result. `undefined` goes back to English.
 *
 * ```ts
 * provideMessages((locale) => (locale.startsWith('de') ? de : undefined));
 * ```
 */
export function provideMessages(next: MessageProvider | undefined): void {
  provider.set(next);
}

const listeners = /* @__PURE__ */ new Set<() => void>();
let stopListening: Dispose | undefined;

/** One effect for all elements, for as long as there is one. */
function subscribe(listener: () => void): Dispose {
  // A closure of its own, so that two elements sharing a listener both stay subscribed.
  const entry = (): void => listener();
  listeners.add(entry);
  stopListening ??= unowned(() => {
    let first = true;
    return effect(() => {
      messageLocale();
      translation();
      if (!first) {
        untrack(() => {
          // One listener may add an element, which has the new text, or remove the element of another.
          const current = [...listeners];
          for (const notify of current) if (listeners.has(notify)) notify();
        });
      }
      first = false;
    });
  });
  return () => {
    listeners.delete(entry);
    if (listeners.size > 0) return;
    stopListening?.();
    stopListening = undefined;
  };
}

/** The text of the groups `K`, as one object. */
type TextOf<K extends keyof MessageCatalog> = (
  K extends unknown ? (text: MessageCatalog[K]) => void : never
) extends (text: infer M extends object) => void
  ? M
  : never;

/**
 * The text of an element: its English, by group of the catalog, and `include` for text it shares with
 * others. Call it once, at the top level of the element's module.
 *
 * ```ts
 * const meterText: MessageSource<MeterMessages> = messageSource({
 *   meter: { low: 'Low', reading: (value) => `${value} percent` },
 * });
 * ```
 */
export function messageSource<K extends keyof MessageCatalog, M extends object = object>(
  english: Pick<MessageCatalog, K>,
  include?: CatalogSource<M>
): CatalogSource<M & TextOf<K>> {
  type Text = M & TextOf<K>;
  const groups = { ...include?.english, ...english } as Partial<MessageCatalog>;
  const merge = (from: Partial<MessageCatalog>): Partial<Text> =>
    Object.assign({}, ...Object.keys(groups).map((group) => from[group as K])) as Partial<Text>;
  // What the last read found, since a render reads the text several times.
  let current: Partial<MessageCatalog> | undefined;
  let translated: Partial<Text> | undefined;
  let text: Text | undefined;
  return {
    english: groups,
    read(override) {
      const next = translator?.current();
      if (text === undefined || next !== current) {
        current = next;
        translated = next && merge(next);
        text = { ...merge(groups), ...translated } as Text;
      }
      const result = override === undefined ? text : { ...text, ...override };
      return check === undefined ? result : check(result, { ...translated, ...override }, groups);
    },
    subscribe: (listener) => translator?.subscribe(listener) ?? (() => {}),
  };
}

/**
 * The text of one element that is not made with `declareElement()`: the source, the `messages` its
 * host set, and the subscription while it is connected. `changed` renders the element.
 */
export class InstanceMessages<M extends object> {
  readonly #source: MessageSource<M>;
  readonly #changed: () => void;
  #override: Partial<M> | undefined;
  #unsubscribe: (() => void) | undefined;

  public constructor(source: MessageSource<M>, changed: () => void) {
    this.#source = source;
    this.#changed = changed;
  }

  /** What the element's `messages` property holds. */
  public get override(): Partial<M> | undefined {
    return this.#override;
  }

  public set override(messages: Partial<M> | undefined) {
    if (this.#override === messages) return;
    this.#override = messages;
    this.#changed();
  }

  /** The text now. Not tracked: the element renders from its subscription. */
  public get text(): M {
    return untrack(() => this.#source.read(this.#override));
  }

  /** Call from `connectedCallback`. */
  public connect(): void {
    this.#unsubscribe ??= this.#source.subscribe(this.#changed);
  }

  /** Call from `disconnectedCallback`. */
  public disconnect(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }
}
