import { playwright } from '@vitest/browser-playwright';
import { browserModeConfig } from '../../vitest.browser-mode.ts';

// Vitest 5 does not find the root config in an ancestor directory, so the package's bare
// `vitest run` imports the shared one explicitly.
export default browserModeConfig(import.meta.url, playwright);
