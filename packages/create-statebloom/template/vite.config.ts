// A plain index.html + TS entry app needs nothing beyond Vite's own zero-config defaults for building.
// `@statebloom/*` resolve normally via `node_modules` after `npm install` — no aliasing needed.
//
// `statebloomDefineViewHmr()` (from the versioned `@statebloom/vite-hmr` package) enables
// state-preserving, custom-element-aware HMR for `defineView` components in the dev server by
// default — edit a component's template/handlers/state and it updates in place, preserving
// component-local state, instead of a full page reload. The plugin is `apply: 'serve'` only, so a
// production `vite build` includes none of it. See `@statebloom/vite-hmr`'s README and the project
// README for the exact state-preservation contract. The docs site's Tools page prints the code
// between the docgen-example markers.
//
// `contentSecurityPolicy()` (./content-security-policy.ts) sends the app's Content-Security-Policy.
// docgen-example:start vite-config
import { defineConfig } from 'vite';
import { statebloomDefineViewHmr } from '@statebloom/vite-hmr';
import { contentSecurityPolicy } from './content-security-policy.ts';

export default defineConfig({
  plugins: [statebloomDefineViewHmr(), contentSecurityPolicy()],
});
// docgen-example:end vite-config
