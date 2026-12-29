// What an engine that compares ids and instants as text can check of a value a query is given.
const UUID = /^[{]?[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}[}]?$/i;
const CANONICAL_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const INSTANT = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/;
const CANONICAL_INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** Throws for a UUID or an instant that is not spelled as the store spells it: it would equal no row. */
export function checkSpelling(value: unknown): void {
  if (typeof value !== 'string') return;
  if (UUID.test(value) && !CANONICAL_UUID.test(value)) {
    throw new Error('a query is given a UUID that is not in lower case with hyphens');
  }
  if (INSTANT.test(value) && !CANONICAL_INSTANT.test(value)) {
    throw new Error('a query is given an instant that is not in the form of toISOString()');
  }
}
