// What a host has to do to run a component case (`component-spec.ts`): render one custom element from
// plain data, with the properties, attributes, listeners and children an adopter would write in that
// host's own syntax. The cases say what each component needs; nothing in a host knows a component.

/**
 * A child the host renders inside the element. `{item}` in an attribute or in the text stands for the
 * item of the enclosing {@link RepeatedNode}.
 */
export interface ElementNode {
  readonly attributes?: Readonly<Record<string, string | true>>;
  readonly children?: readonly HostNode[];
  readonly tag: string;
  readonly text?: string;
}

/** One `each` per host-owned item, keyed by the item: `map` in JSX, `v-for`, `{#each}`, `@for`. */
export interface RepeatedNode {
  readonly each: ElementNode;
}

export type HostNode = ElementNode | RepeatedNode;

/** The state a host component keeps and writes into the element. */
export interface ComponentInputs {
  /** Set on the element as the host sets an attribute. The names stay the same across updates. */
  readonly attributes: Readonly<Record<string, string | true>>;
  readonly items: readonly string[];
  /** Set on the element through the host's property channel. The names stay the same too. */
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface ComponentMountOptions {
  readonly children: readonly HostNode[];
  /** The events the host subscribes to in its declarative syntax. */
  readonly events: readonly string[];
  readonly initial: ComponentInputs;
  readonly onEvent: (event: Event) => void;
  readonly tag: string;
}

export interface ComponentHandle {
  /** The element, from the host's own reference. */
  element(): HTMLElement | null;
  /** Run an interaction inside the host's update boundary, then let the host settle. */
  interact(action: () => Promise<void> | void): Promise<void>;
  unmount(): Promise<void>;
  /** Replace the host's state and let it render. */
  update(inputs: ComponentInputs): Promise<void>;
}

export type MountComponent = (
  container: HTMLElement,
  options: ComponentMountOptions
) => Promise<ComponentHandle>;

/** `text` with the enclosing item filled in. */
export function fill(text: string, item: string): string {
  return text.replaceAll('{item}', item);
}

/** A node's attributes with the enclosing item filled in. */
export function attributesOf(node: ElementNode, item: string): Record<string, string | true> {
  return Object.fromEntries(
    Object.entries(node.attributes ?? {}).map(([name, value]) => [
      name,
      value === true ? value : fill(value, item),
    ])
  );
}
