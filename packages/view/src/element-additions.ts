// What an element adds to a node it did not create: an authored control, the `<label>` around it, or
// the element's own tag (ADR-0041 §4). Every addition is recorded, so only additions are ever changed
// or taken away.
//
// Rules:
//   - `class` and `aria-describedby` are lists. The element's names go beside the author's.
//   - For any other attribute the author's value wins, also when it is written later.
//   - `data-invalid` follows the `aria-invalid` that results from that.

/** The attributes and classes to add. */
export interface Additions {
  /**
   * Attributes to set, `undefined` for one that does not apply now. List every attribute the element
   * ever writes on each call: the list also decides which attributes are watched.
   */
  readonly attributes?: Readonly<Record<string, string | undefined>>;
  readonly class?: string | undefined;
  /** Ids for `aria-describedby`; absent ones are skipped. */
  readonly describedBy?: ReadonlyArray<string | undefined>;
}

/** The element's names in one space-separated attribute that the host writes too. */
class AddedTokens {
  readonly #added = new Set<string>();
  readonly #attribute: string;
  /** The names of the last sync and the attribute value it left, to skip a sync with nothing to do. */
  #names: string | undefined;
  #left: string | null = null;

  constructor(attribute: string) {
    this.#attribute = attribute;
  }

  sync(element: Element, names: string): void {
    const current = element.getAttribute(this.#attribute);
    if (names === this.#names && current === this.#left) return;
    this.#names = names;
    const wanted = new Set(names.split(/\s+/).filter(Boolean));
    const present = new Set((current ?? '').split(/\s+/).filter(Boolean));
    // The host rewrote the attribute when one of our names is gone. What is there is then its own,
    // also a name it happens to share with us.
    if ([...this.#added].some((name) => !present.has(name))) this.#added.clear();
    let changed = false;
    for (const name of this.#added) {
      if (wanted.has(name)) continue;
      this.#added.delete(name);
      present.delete(name);
      changed = true;
    }
    for (const name of wanted) {
      if (present.has(name)) continue;
      this.#added.add(name);
      present.add(name);
      changed = true;
    }
    if (changed) {
      if (present.size === 0) element.removeAttribute(this.#attribute);
      else element.setAttribute(this.#attribute, [...present].join(' '));
    }
    this.#left = changed ? element.getAttribute(this.#attribute) : current;
  }
}

/** The additions on one node. */
export class AddedAttributes {
  readonly element: Element;
  readonly #classes = new AddedTokens('class');
  #descriptions: AddedTokens | undefined;
  #invalid = false;
  /** The value the element wrote, by attribute name. */
  readonly #written = new Map<string, string>();

  constructor(element: Element) {
    this.element = element;
  }

  apply({ attributes, class: classes = '', describedBy }: Additions): void {
    const { element } = this;
    this.#classes.sync(element, classes);
    if (describedBy !== undefined) {
      this.#descriptions ??= new AddedTokens('aria-describedby');
      this.#descriptions.sync(element, describedBy.filter(Boolean).join(' '));
    }
    if (attributes === undefined) return;
    for (const [name, value] of Object.entries(attributes)) {
      const current = element.getAttribute(name);
      if (current !== null && current !== this.#written.get(name)) {
        this.#written.delete(name); // the author's
      } else if (value === undefined) {
        if (this.#written.delete(name)) element.removeAttribute(name);
      } else {
        this.#written.set(name, value);
        if (current !== value) element.setAttribute(name, value);
      }
    }
    if ('aria-invalid' in attributes) {
      const result = element.getAttribute('aria-invalid');
      this.#setInvalid(result !== null && result !== 'false');
    }
  }

  /** The author wrote `name`. A value equal to ours is the author's from here on. */
  authorWrote(name: string): void {
    if (this.#written.get(name) === this.element.getAttribute(name)) this.#written.delete(name);
  }

  /** Take every addition away again. */
  release(): void {
    this.#classes.sync(this.element, '');
    this.#descriptions?.sync(this.element, '');
    for (const [name, value] of this.#written) {
      if (this.element.getAttribute(name) === value) this.element.removeAttribute(name);
    }
    this.#written.clear();
    this.#setInvalid(false);
  }

  #setInvalid(invalid: boolean): void {
    if (!invalid && !this.#invalid) return;
    this.#invalid = invalid;
    this.element.toggleAttribute('data-invalid', invalid);
  }
}
