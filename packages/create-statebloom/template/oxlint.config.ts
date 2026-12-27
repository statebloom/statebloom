import { defineConfig } from 'oxlint';
import statebloom from 'statebloom-lint-preset/oxlint/preset.js';

export default defineConfig({
  extends: [statebloom],
  // `oxlint .` has no built-in node_modules exclusion, so without these it lints installed
  // dependencies, the production build and the bundle no-build.html loads. The preset's ast-grep rules run in the `lint` script's
  // last step (`ast-grep scan src`, configured by sgconfig.yml), not through oxlint.
  ignorePatterns: ['node_modules/**', 'dist/**', 'vendor/**'],
});
