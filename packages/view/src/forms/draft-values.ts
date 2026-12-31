// The draft of a form element as data: whether two drafts are equal, and the JSON a draft is written to and
// restored from. Pure: no DOM.

/**
 * Equality over the values `structuredClone` preserves (the pristine baseline is one), so `isDirty`
 * sees edits inside `Map`/`Set`/`Date` fields and never throws on a bigint. JSON's leniencies apply,
 * so a plain JSON draft compares as it would under `JSON.stringify`: object members that are
 * `undefined` or functions are ignored. Key order is not significant. `Set` members and `Map` keys
 * match by identity first and by content second (the clone holds copies of object members), so the
 * common primitive case stays linear. Two blobs or files are equal when their metadata is: their
 * content cannot be read at once.
 */
const tagOf = (value: object): string => Object.prototype.toString.call(value);
const isDate = (value: object): value is Date => tagOf(value) === '[object Date]';
const isSet = (value: object): value is Set<unknown> => tagOf(value) === '[object Set]';
const isMap = (value: object): value is Map<unknown, unknown> => tagOf(value) === '[object Map]';

/** What tells an object from another of its kind, for the kinds without members of their own. The clone
 * of an error can lose its name. */
const FACTS: Readonly<Record<string, readonly string[]>> = {
  Blob: ['size', 'type'],
  Error: ['message'],
  File: ['size', 'type', 'name', 'lastModified'],
  RegExp: ['source', 'flags'],
};

/** The bytes or the {@link FACTS} of `value`, or `undefined` for a kind that has members. */
function platformContent(value: object): Uint8Array | readonly unknown[] | undefined {
  const view = ArrayBuffer.isView(value);
  if (view || tagOf(value) === '[object ArrayBuffer]') {
    const buffer = view ? value.buffer : (value as ArrayBuffer);
    // One that was transferred is empty, and a view of it throws.
    if (buffer.byteLength === 0) return [];
    return view
      ? new Uint8Array(buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(buffer);
  }
  const kind = tagOf(value).slice('[object '.length, -1);
  // An application names its own kinds, `constructor` included.
  if (!Object.hasOwn(FACTS, kind)) return undefined;
  return FACTS[kind]!.map((name) => (value as Record<string, unknown>)[name]);
}

export function draftValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b || Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (isDate(a) || isDate(b)) {
    return isDate(a) && isDate(b) && Object.is(a.getTime(), b.getTime());
  }
  if (isSet(a) || isSet(b)) {
    return (
      isSet(a) &&
      isSet(b) &&
      a.size === b.size &&
      unorderedEqual(
        [...a].filter((member) => !b.has(member)),
        [...b].filter((member) => !a.has(member)),
        draftValuesEqual
      )
    );
  }
  if (isMap(a) || isMap(b)) {
    return (
      isMap(a) &&
      isMap(b) &&
      a.size === b.size &&
      [...a].every(([key, value]) => !b.has(key) || draftValuesEqual(value, b.get(key))) &&
      unorderedEqual(
        [...a].filter(([key]) => !b.has(key)),
        [...b].filter(([key]) => !a.has(key)),
        ([keyA, valueA], [keyB, valueB]) =>
          draftValuesEqual(keyA, keyB) && draftValuesEqual(valueA, valueB)
      )
    );
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => draftValuesEqual(item, b[index]))
    );
  }
  const contentA = platformContent(a);
  const contentB = platformContent(b);
  if (contentA !== undefined || contentB !== undefined) {
    return (
      tagOf(a) === tagOf(b) &&
      contentA!.length === contentB!.length &&
      contentA!.every((item, index) => item === contentB![index])
    );
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keysA = Object.keys(left).filter((key) => isSerialisedMember(left[key]));
  const keysB = Object.keys(right).filter((key) => isSerialisedMember(right[key]));
  return (
    keysA.length === keysB.length &&
    keysA.every((key) => Object.hasOwn(right, key) && draftValuesEqual(left[key], right[key]))
  );
}

/** The JSON type of `value`, told apart as far as a restored member needs it. */
export function jsonTypeOf(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

/** The members of the JSON object `state`, or `null` when it is not one. */
function parseMembers(state: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(state);
  } catch {
    return null;
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

/** Whether `value` is or holds a file or another object of the platform that JSON writes as `{}`. */
const holdsPlatformContent = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (platformContent(value) !== undefined ||
    Object.values(listed(value) as object).some(holdsPlatformContent));

/** `state` without the members of `draft` that {@link holdsPlatformContent}, where they stand in it as
 * {@link serializeJson} writes them. A serialisation of its own, which may keep a file, stays. */
export function withoutPlatformContent(draft: object, state: string): string {
  const lost = Object.entries(draft).filter(([, value]) => holdsPlatformContent(value));
  const members = lost.length === 0 ? null : parseMembers(state);
  if (members === null) return state;
  for (const [name, value] of lost) {
    if (JSON.stringify(members[name]) === serializeJson(value)) delete members[name];
  }
  return JSON.stringify(members);
}

/**
 * `current` with the members of a serialised draft (`state`, as `serializeFormValue`'s default wrote
 * it) that `accepts` laid over it, or `null` when `state` is not a JSON object. A member whose current
 * value is one of the structured-clone values JSON cannot round-trip (`Set`, `Map`, `Date`, bigint, a file)
 * keeps its current value: the serialised form is lossy for them. `__proto__` is never copied:
 * assigning it would replace the draft's prototype.
 */
export function mergeSerialisedDraft<Draft extends object>(
  current: Draft,
  state: string,
  accepts: (name: string, value: unknown) => boolean
): Draft | null {
  const parsed = parseMembers(state);
  if (parsed === null) return null;
  const merged = { ...current } as Record<string, unknown>;
  for (const [key, member] of Object.entries(parsed)) {
    if (key === '__proto__') {
      continue;
    }
    const existing = merged[key];
    const lossy =
      typeof existing === 'bigint' ||
      holdsPlatformContent(existing) ||
      (typeof existing === 'object' &&
        existing !== null &&
        (listed(existing) !== existing || isDate(existing)));
    if (!lossy && accepts(key, member)) {
      merged[key] = member;
    }
  }
  return merged as Draft;
}

/** Whether `JSON.stringify` keeps an object member with this value (it drops these). */
function isSerialisedMember(value: unknown): boolean {
  return value !== undefined && typeof value !== 'function' && typeof value !== 'symbol';
}

/** Whether every item of `left` pairs with a distinct item of `right` under `equal`. */
function unorderedEqual<T>(
  left: readonly T[],
  right: readonly T[],
  equal: (a: T, b: T) => boolean
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const unmatched = [...right];
  return left.every((item) => {
    const index = unmatched.findIndex((candidate) => equal(item, candidate));
    if (index === -1) {
      return false;
    }
    unmatched.splice(index, 1);
    return true;
  });
}

/** `value`, with a `Set` or a `Map` as an array of its members or `[key, value]` entries. */
const listed = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && (isSet(value) || isMap(value))
    ? [...value]
    : value;

/** The default form/commit value serialisation: JSON, with the structured-clone values JSON cannot
 * represent written out instead of throwing (a bigint, as its decimal string) or collapsing to `{}`
 * (a `Set` or a `Map`, see {@link listed}). */
export function serializeJson(value: unknown): string {
  return JSON.stringify(value, (_key, member: unknown) =>
    typeof member === 'bigint' ? member.toString() : listed(member)
  );
}
