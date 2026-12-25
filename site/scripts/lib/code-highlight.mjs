// code-highlight.mjs: how the docs site highlights code, stated once.
//
// Two places highlight at build time, with Shiki, and both read this module so a block looks the
// same wherever it comes from:
//   - hand-written pages render `src/components/CodeBlock.astro`, which wraps Astro's `<Code>`;
//   - generated Markdown pages (tutorial, tokens, API reference) go through the Markdown pipeline,
//     which astro.config.mjs configures with `shikiConfig`.
//
// Colour. The two themes are Primer's `github-light-default` and `github-dark-default`, chosen
// because every text colour they use has at least 4.5:1 contrast (WCAG 1.4.3, AA) on their own
// background, which is also the docs site's page background in each colour scheme (#ffffff and
// #0d1117). `defaultColor: false` makes Shiki write both colours as custom properties
// (`--shiki-light`, `--shiki-dark`) instead of a `color`, so the page's CSS (DocsLayout.astro)
// picks one with `prefers-color-scheme` and the output holds no colour of its own. The ratios of
// the colours a built page uses are checked by scripts/statebloom-guards/docs-site-build-output.mjs.
//
// `data-code` marks a block as one that went through this pipeline. The copy button's script
// (DocsLayout.astro) adds a button to every `pre[data-code]`, and the build-output guard fails a
// hand-written page whose built HTML has a `<pre>` without it, so a page that prints code another
// way cannot ship.

export const CODE_THEMES = /** @type {const} */ ({
  light: 'github-light-default',
  dark: 'github-dark-default',
});

/** Shiki option: write both themes as custom properties, with no default colour. */
export const CODE_DEFAULT_COLOR = false;

/** Shiki transformer: mark the `<pre>` as a highlighted code block. */
export const dataCodeTransformer = {
  name: 'statebloom-data-code',
  pre(node) {
    node.properties['data-code'] = '';
  },
};

/** The `markdown.shikiConfig` of astro.config.mjs. */
export const MARKDOWN_SHIKI_CONFIG = {
  themes: CODE_THEMES,
  defaultColor: CODE_DEFAULT_COLOR,
  transformers: [dataCodeTransformer],
};
