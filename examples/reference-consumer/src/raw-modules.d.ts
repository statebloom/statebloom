// Vite `?raw` imports return a module's source text as a string. The public-API boundary guard
// (public-api-boundary.test.ts) reads bookmark-app.ts's own source this way to assert what it
// imports, as @statebloom/store's index.guard.test.ts does. Ambient because tsconfig sets
// `types: []`.
declare module '*?raw' {
  const content: string;
  export default content;
}
