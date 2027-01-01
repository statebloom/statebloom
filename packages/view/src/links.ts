// The links between the nodes of the signal graph (`signals.ts`): the observers of a signal and the sources
// of an effect or computed. Most nodes have one link, which is kept as the node itself. A `Set`, which takes
// 76 bytes, holds them from the second on, in the order they were added.

/** The nodes at the other end of a node's links. */
export type Links<T extends object> = Set<T> | T | undefined;

const isSet = <T extends object>(links: Links<T>): links is Set<T> =>
  // oxlint-disable-next-line @nkzw/no-instanceof -- every set here was made by `addLink`
  links instanceof Set;

/** `links` with `node`, which has to replace them. */
export function addLink<T extends object>(links: Links<T>, node: T): Links<T> {
  if (links === undefined || links === node) return node;
  return isSet(links) ? links.add(node) : new Set([links, node]);
}

/** `links` without `node`, which has to replace them: `undefined` when none is left. */
export function removeLink<T extends object>(links: Links<T>, node: T): Links<T> {
  if (links === node) return undefined;
  return isSet(links) && links.delete(node) && links.size === 0 ? undefined : links;
}

export const hasLink = <T extends object>(links: Links<T>, node: T): boolean =>
  links === node || (isSet(links) && links.has(node));

/** The nodes of `links`. */
export function linked<T extends object>(links: Links<T>): Iterable<T> {
  if (links === undefined) return [];
  return isSet(links) ? links : [links];
}
