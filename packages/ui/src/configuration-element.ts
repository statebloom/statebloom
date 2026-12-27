// Base classes of the elements that wrap this package's template functions (`<sb-card>`,
// `<sb-spinner>`, …) and are not yet declared with `declareElement()` (`@statebloom/view/element`),
// which replaces them (ADR-0041 §6). Each element has one `configuration` property holding the
// options of its template function, so a page that has no lit-html, or that renders through another
// framework, gets the same markup and behavior. Design reasoning: packages/ui/DESIGN.md,
// "configuration-element.ts".
//
// Two shapes, by who owns the children (ADR-0017, one writer per DOM region):
//   - `TemplateElement` renders its template function into itself. Everything inside the tag is the
//     element's; the host supplies content through `configuration`. The tag itself is
//     `display: contents`, so the template's own root is laid out as if the tag were not there.
//   - `ConfigurationElement` alone (`<sb-card>`, `<sb-badge>`) styles its own tag and renders
//     nothing. The children are the host's, which can change them on every render.
//
// Rules:
//   - The tag's `class` attribute is shared. The element adds its own names beside the host's, removes
//     only names it added, and adds them again when the host rewrites the attribute.
//   - Any other attribute (`role`, `aria-label`, `data-testid`) is written only when `configuration`
//     asks for it, and removed only if the element wrote it.
//   - `hidden` hides the tag. The element's display class would override the browser's
//     `[hidden]` rule, so that class is left out while the attribute is there.
//   - A configuration assigned before the tag is defined is applied when the element upgrades. One
//     assigned while the element is out of the document is applied when it connects.
import {
  html,
  nothing,
  render,
  type TemplateResult,
  upgradeProperties,
} from '@statebloom/view/view';
import type { ElementContent } from '@statebloom/view/element';
import { InstanceMessages, type MessageSource } from '@statebloom/view/messages';
import { HTMLElementBase } from './html-element-base.js';

export type { ElementContent } from '@statebloom/view/element';

/** `content` as an option of a template function that treats a string specially. */
export const contentOption = (content: ElementContent): TemplateResult | string =>
  typeof content === 'string' ? content : contentTemplate(content);

/** `content` as a template, for an option that takes only templates. */
export const contentTemplate = (content: ElementContent): TemplateResult => html`${content}`;

/**
 * An element driven by one `configuration` property that manages its own tag and leaves the children
 * to the host. See the file header.
 */
export abstract class ConfigurationElement<Configuration extends object> extends HTMLElementBase {
  public static get observedAttributes(): readonly string[] {
    return ['class', 'hidden'];
  }

  #configuration: Configuration | null = null;
  #tagClasses: readonly string[] = [];
  readonly #addedClasses = new Set<string>();
  readonly #writtenAttributes = new Set<string>();
  #writingClasses = false;

  /** The class that gives the tag its `display`; left out while the tag is `hidden`. */
  protected abstract readonly displayClass: 'block' | 'contents' | 'inline-flex';

  /** Bring the element in line with `configuration`. Runs only while connected. */
  protected abstract update(): void;

  public set configuration(configuration: Configuration | null | undefined) {
    this.#configuration = configuration ?? null;
    if (this.isConnected) this.update();
  }

  public get configuration(): Configuration | null {
    return this.#configuration;
  }

  public connectedCallback(): void {
    upgradeProperties(this, ['configuration']);
    this.update();
  }

  public attributeChangedCallback(): void {
    if (!this.#writingClasses) this.#syncTagClasses();
  }

  /** Set the classes the element puts on its own tag, replacing the ones it set before. */
  protected writeTagClasses(classes: string): void {
    this.#tagClasses = classes.split(/\s+/).filter((name) => name !== '');
    this.#syncTagClasses();
  }

  /** Set an attribute on the tag, or with `undefined` remove it if the element had set it. */
  protected writeTagAttribute(name: string, value: string | undefined): void {
    if (value !== undefined) {
      this.setAttribute(name, value);
      this.#writtenAttributes.add(name);
    } else if (this.#writtenAttributes.delete(name)) {
      this.removeAttribute(name);
    }
  }

  #syncTagClasses(): void {
    const wanted = new Set(this.#tagClasses);
    if ((this.hidden as unknown) === true) wanted.delete(this.displayClass);
    const stale = [...this.#addedClasses].filter((name) => !wanted.has(name));
    const missing = [...wanted].filter((name) => !this.classList.contains(name));
    // The writes below run `attributeChangedCallback` before they return.
    this.#writingClasses = true;
    if (stale.length > 0) this.classList.remove(...stale);
    if (missing.length > 0) this.classList.add(...missing);
    this.#writingClasses = false;
    for (const name of stale) this.#addedClasses.delete(name);
    for (const name of missing) this.#addedClasses.add(name);
  }
}

/** An element that renders a template function of its `configuration` into itself. */
export abstract class TemplateElement<
  Configuration extends object,
> extends ConfigurationElement<Configuration> {
  protected readonly displayClass = 'contents';
  /** What to render before a configuration is set; `null` renders nothing. */
  protected readonly defaultConfiguration: Configuration | null = null;
  #part: ReturnType<typeof render> | undefined;

  protected abstract template(configuration: Configuration): TemplateResult;

  // The part is told about disconnection because a template's `ref` callbacks act on it: a removed
  // `rejectNotice()` moves focus on.
  public override connectedCallback(): void {
    this.#part?.setConnected(true);
    super.connectedCallback();
  }

  public disconnectedCallback(): void {
    this.#part?.setConnected(false);
  }

  protected update(): void {
    this.writeTagClasses(this.displayClass);
    const configuration = this.configuration ?? this.defaultConfiguration;
    this.#part = render(configuration === null ? nothing : this.template(configuration), this);
  }
}

/**
 * A {@link TemplateElement} whose template function has built-in text. The `messages` property overrides
 * it, also over the `messages` of the configuration.
 */
export abstract class MessageTemplateElement<
  Configuration extends { readonly messages?: Partial<Messages> },
  Messages extends object,
> extends TemplateElement<Configuration> {
  readonly #messages: InstanceMessages<Messages>;

  /** `source` is what the template function reads its text from. */
  public constructor(source: MessageSource<Messages>) {
    super();
    this.#messages = new InstanceMessages(source, () => {
      if (this.isConnected) this.update();
    });
  }

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<Messages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<Messages> | undefined) {
    this.#messages.override = messages;
  }

  public override connectedCallback(): void {
    this.#messages.connect();
    upgradeProperties(this, ['messages']);
    super.connectedCallback();
  }

  public override disconnectedCallback(): void {
    this.#messages.disconnect();
    super.disconnectedCallback();
  }

  /** `configuration` with {@link messages} over its own. */
  protected withMessages(configuration: Configuration): Configuration {
    return this.messages === undefined
      ? configuration
      : { ...configuration, messages: { ...configuration.messages, ...this.messages } };
  }
}
