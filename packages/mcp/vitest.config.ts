import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig from '../../vitest.config.ts';

// Vitest 5 does not search ancestor directories for a config, so the package's bare `vitest run`
// imports the root config explicitly. It supplies the include/exclude, `globals`, setup file,
// timeouts and `provide`d timeout scale.
export default mergeConfig(rootConfig, defineConfig({ test: {} }));
