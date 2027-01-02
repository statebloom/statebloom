// A plain index.html + TS entry app needs nothing beyond Vite's own zero-config defaults for building.
// `@statebloom/*` resolve normally via `node_modules` after `npm install` — no aliasing needed.
//
// `statebloom()` (from the versioned `@statebloom/vite-plugin` package) enables
// state-preserving, custom-element-aware HMR for `defineView` components in the dev server by
// default — edit a component's template/handlers/state and it updates in place, preserving
// component-local state, instead of a full page reload. Hot reload is `apply: 'serve'` only, so a
// production `vite build` includes none of it. See `@statebloom/vite-plugin`'s README and the project
// README for the exact state-preservation contract. The docs site's Tools page prints the code
// between the docgen-example markers.
//
// `stripTableWhitespace` removes the whitespace between the rows and cells of a `<table>` from the templates, where it
// never shows. Take it out if your CSS gives a row or a cell another `display`.
//
// `contentSecurityPolicy()` (./content-security-policy.ts) sends the app's Content-Security-Policy.
// docgen-example:start vite-config
import { defineConfig } from 'vite';
import { statebloom } from '@statebloom/vite-plugin';
import { contentSecurityPolicy } from './content-security-policy.ts';

export default defineConfig({
  plugins: [statebloom({ stripTableWhitespace: true }), contentSecurityPolicy()],
});
// docgen-example:end vite-config
