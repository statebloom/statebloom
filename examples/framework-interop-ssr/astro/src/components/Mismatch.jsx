// Seeded: the server and the browser render different text, so hydration has to report it.
export function Mismatch() {
  return <p>{typeof window === 'undefined' ? 'server' : 'browser'}</p>;
}
