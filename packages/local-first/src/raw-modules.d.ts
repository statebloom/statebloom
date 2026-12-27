// Ambient declarations for the Vite import suffixes the tests use: `?raw`, a source file's text, and
// `?worker&url`, the address of a module bundled as a worker. This package builds with `"types": []`, so vite/client is not pulled in.
declare module '*?raw' {
  const content: string;
  export default content;
}
declare module '*?worker&url' {
  const url: string;
  export default url;
}
