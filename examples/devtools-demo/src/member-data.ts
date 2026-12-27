// Shared data for the "one spectrum" tutorial: a single filterable member picker component walks
// through all three authoring stages (`defineView`, `defineView` + a controller, and the ejected
// element + `mount*` + options split), and every stage reads from this same `Member[]` +
// `filterMembers` pair. That is what makes "the same component" a literal claim rather than three
// components that look alike: the data and the filter logic never change, only the authoring shape
// around them.
export interface Member {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

/** Five members — enough to prove filtering narrows a real list without padding the tutorial. */
export const MEMBERS: readonly Member[] = [
  { id: 'member-ada', name: 'Ada Lovelace', role: 'Engineering' },
  { id: 'member-grace', name: 'Grace Hopper', role: 'Engineering' },
  { id: 'member-katherine', name: 'Katherine Johnson', role: 'Design' },
  { id: 'member-margaret', name: 'Margaret Hamilton', role: 'Engineering' },
  { id: 'member-radia', name: 'Radia Perlman', role: 'Product' },
];

/**
 * Pure, case-insensitive substring filter over a member list by name. An empty (or whitespace-only)
 * query returns every member unfiltered. Independent of any UI framework: every stage's
 * `template()` calls this the same way, so the filtering behaviour is never re-derived per stage,
 * only re-rendered.
 */
export function filterMembers(members: readonly Member[], query: string): readonly Member[] {
  const normalized = query.trim().toLowerCase();
  if (normalized === '') {
    return members;
  }
  return members.filter((member) => member.name.toLowerCase().includes(normalized));
}
