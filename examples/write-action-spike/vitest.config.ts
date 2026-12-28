import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig from '../../vitest.config.ts';

// Inherits the root config's `src/**/*.{test,spec}` include (resolved relative to this package) and
// resolve/extensionAlias settings, same shape as examples/framework-interop-conformance. DOM tests opt in
// per-file via `// @vitest-environment happy-dom`.
export default mergeConfig(rootConfig, defineConfig({ test: {} }));
