// Coverage for the protocol-compatibility check between this plugin's injected code and the
// consumer's installed @statebloom/view. The range comes from this package's own
// `peerDependencies["@statebloom/view"]`: `readCompatibleRuntimeRange` is tested against fixture
// manifests, `checkRuntimeCompatibility` is pure and takes the range explicitly here so no test
// depends on the real manifest's current value, and `assertRuntimeCompatibility` does real
// filesystem resolution (a hand-rolled `node_modules` ancestor walk — see its own doc comment for why
// not `require.resolve`) against fixture directories built with `node:fs/promises` under a temp dir,
// so it exercises the actual resolution path rather than a mocked stand-in.
import { describe, expect, it, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertRuntimeCompatibility,
  checkRuntimeCompatibility,
  COMPATIBLE_RUNTIME_RANGE,
  readCompatibleRuntimeRange,
} from './runtime-compatibility.js';

const here = dirname(fileURLToPath(import.meta.url));
const viewManifest: unknown = JSON.parse(
  readFileSync(resolve(here, '../../view/package.json'), 'utf8')
);
if (
  typeof viewManifest !== 'object' ||
  viewManifest === null ||
  !('version' in viewManifest) ||
  typeof viewManifest.version !== 'string'
) {
  throw new Error('packages/view/package.json has no string "version"');
}
const viewVersion: string = viewManifest.version;

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A fixture `package.json` whose `peerDependencies["@statebloom/view"]` is `peerRange`. */
async function makeManifest(peerRange: string | null): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'statebloom-vite-hmr-manifest-'));
  tempDirs.push(dir);
  const manifestPath = join(dir, 'package.json');
  await writeFile(
    manifestPath,
    JSON.stringify({
      name: '@statebloom/vite-plugin',
      peerDependencies: peerRange === null ? { vite: '^8.3.7' } : { '@statebloom/view': peerRange },
    }),
    'utf8'
  );
  return manifestPath;
}

describe('readCompatibleRuntimeRange', () => {
  it('returns the manifest range, so a changed manifest changes the check without a source edit', async () => {
    const range = readCompatibleRuntimeRange(await makeManifest('^0.3.2'));
    expect(range).toBe('^0.3.2');
    expect(checkRuntimeCompatibility('0.3.5', range)).toEqual({ compatible: true });
    expect(checkRuntimeCompatibility('0.2.9', range).compatible).toBe(false);
    expect(checkRuntimeCompatibility('0.4.0', range).compatible).toBe(false);
  });

  it('strips the `workspace:` protocol pnpm rewrites when it packs', async () => {
    expect(readCompatibleRuntimeRange(await makeManifest('workspace:^0.3.2'))).toBe('^0.3.2');
    expect(readCompatibleRuntimeRange(await makeManifest('workspace:~0.3.2'))).toBe('~0.3.2');
    expect(readCompatibleRuntimeRange(await makeManifest('workspace:0.3.2'))).toBe('0.3.2');
  });

  it.each(['workspace:^', 'workspace:~', 'workspace:*', '*', '>=0.1.0', '^0.1.0 || ^0.2.0', ''])(
    'refuses the range %j, which this package cannot evaluate from the manifest alone',
    async (specifier) => {
      const manifestPath = await makeManifest(specifier);
      expect(() => readCompatibleRuntimeRange(manifestPath)).toThrowError(
        /unsupported @statebloom\/view range/
      );
    }
  );

  it('names the manifest when it declares no @statebloom/view peer range', async () => {
    const manifestPath = await makeManifest(null);
    expect(() => readCompatibleRuntimeRange(manifestPath)).toThrowError(
      `${manifestPath} declares no peerDependencies["@statebloom/view"]`
    );
  });

  it('reads this package real manifest: the range parses and the in-repo view satisfies it', () => {
    expect(COMPATIBLE_RUNTIME_RANGE).not.toContain('workspace:');
    expect(checkRuntimeCompatibility(viewVersion)).toEqual({ compatible: true });
  });
});

describe('checkRuntimeCompatibility', () => {
  it('accepts a version within a 0.x caret range', () => {
    expect(checkRuntimeCompatibility('0.1.0', '^0.1.0')).toEqual({ compatible: true });
    expect(checkRuntimeCompatibility('0.1.7', '^0.1.0')).toEqual({ compatible: true });
  });

  it('refuses a version outside the range with a message naming both versions', () => {
    const result = checkRuntimeCompatibility('0.2.0', '^0.1.0');
    expect(result.compatible).toBe(false);
    expect(result.message).toContain('@statebloom/view@0.2.0');
    expect(result.message).toContain('^0.1.0');
  });

  it('refuses an unparseable version string with an actionable message', () => {
    const result = checkRuntimeCompatibility('not-a-version', '^0.1.0');
    expect(result.compatible).toBe(false);
    expect(result.message).toContain('could not parse');
  });

  it('refuses a major-version mismatch', () => {
    expect(checkRuntimeCompatibility('1.0.0', '^0.1.0').compatible).toBe(false);
  });

  it('honours the lower patch bound the peer range declares', () => {
    expect(checkRuntimeCompatibility('0.1.2', '^0.1.3').compatible).toBe(false);
    expect(checkRuntimeCompatibility('0.1.3', '^0.1.3').compatible).toBe(true);
  });

  it('follows semver caret, tilde and exact rules for the major, minor and patch bounds', () => {
    expect(checkRuntimeCompatibility('1.9.0', '^1.2.0').compatible).toBe(true);
    expect(checkRuntimeCompatibility('1.1.9', '^1.2.0').compatible).toBe(false);
    expect(checkRuntimeCompatibility('2.0.0', '^1.2.0').compatible).toBe(false);
    expect(checkRuntimeCompatibility('0.0.3', '^0.0.3').compatible).toBe(true);
    expect(checkRuntimeCompatibility('0.0.4', '^0.0.3').compatible).toBe(false);
    expect(checkRuntimeCompatibility('0.1.9', '~0.1.2').compatible).toBe(true);
    expect(checkRuntimeCompatibility('0.2.0', '~0.1.2').compatible).toBe(false);
    expect(checkRuntimeCompatibility('0.1.1', '~0.1.2').compatible).toBe(false);
    expect(checkRuntimeCompatibility('0.1.2', '0.1.2').compatible).toBe(true);
    expect(checkRuntimeCompatibility('0.1.3', '0.1.2').compatible).toBe(false);
  });

  it('ignores build metadata on the installed version', () => {
    expect(checkRuntimeCompatibility('0.1.4+build.7', '^0.1.0')).toEqual({ compatible: true });
  });

  describe('prerelease runtime versions', () => {
    it('refuses a prerelease of a version the range excludes', () => {
      expect(checkRuntimeCompatibility('0.2.0-next.1', '^0.1.0').compatible).toBe(false);
    });

    it('refuses a prerelease when the range names a release, because it sorts below that release', () => {
      const result = checkRuntimeCompatibility('0.2.0-next.1', '^0.2.0');
      expect(result.compatible).toBe(false);
      expect(result.message).toContain('@statebloom/view@0.2.0-next.1');
      expect(result.message).toContain('prerelease');
    });

    it('accepts a prerelease at or above a prerelease lower bound on the same release line', () => {
      expect(checkRuntimeCompatibility('0.2.0-next.1', '^0.2.0-next.1').compatible).toBe(true);
      expect(checkRuntimeCompatibility('0.2.0-next.2', '^0.2.0-next.1').compatible).toBe(true);
      expect(checkRuntimeCompatibility('0.2.0-next.10', '^0.2.0-next.9').compatible).toBe(true);
      expect(checkRuntimeCompatibility('0.2.0', '^0.2.0-next.1').compatible).toBe(true);
    });

    it('refuses a prerelease below the lower bound or on another release line', () => {
      expect(checkRuntimeCompatibility('0.2.0-next.0', '^0.2.0-next.1').compatible).toBe(false);
      expect(checkRuntimeCompatibility('0.2.0-alpha.9', '^0.2.0-beta.1').compatible).toBe(false);
      expect(checkRuntimeCompatibility('0.2.1-next.1', '^0.2.0-next.1').compatible).toBe(false);
    });
  });

  it('throws, as a package bug, when the range is not one this package can evaluate', () => {
    expect(() => checkRuntimeCompatibility('0.1.0', '>=0.1.0')).toThrowError(
      /unsupported @statebloom\/view range/
    );
  });
});

describe('assertRuntimeCompatibility', () => {
  async function makeConsumerProject(runtimeVersion: string | null): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), 'statebloom-vite-hmr-test-'));
    tempDirs.push(root);
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'fixture-consumer', version: '0.0.0' }),
      'utf8'
    );
    if (runtimeVersion !== null) {
      const runtimeDir = join(root, 'node_modules', '@statebloom', 'view');
      await mkdir(runtimeDir, { recursive: true });
      // Mirrors the real @statebloom/view package.json shape (an `exports` map with no
      // `./package.json` subpath) so the fixture exercises the same resolution path a real
      // install would hit — `assertRuntimeCompatibility` must not go through the exports map.
      await writeFile(
        join(runtimeDir, 'package.json'),
        JSON.stringify({
          name: '@statebloom/view',
          version: runtimeVersion,
          exports: { '.': { default: './dist/index.js' } },
        }),
        'utf8'
      );
    }
    return root;
  }

  it('does not throw when a compatible @statebloom/view is installed', async () => {
    const root = await makeConsumerProject('0.1.0');
    expect(() => assertRuntimeCompatibility(root, '^0.1.0')).not.toThrow();
  });

  it('defaults to this package real manifest range', async () => {
    const root = await makeConsumerProject(viewVersion);
    expect(() => assertRuntimeCompatibility(root)).not.toThrow();
  });

  it('follows a changed manifest range end to end', async () => {
    const range = readCompatibleRuntimeRange(await makeManifest('workspace:^0.3.2'));
    const root = await makeConsumerProject('0.3.5');
    expect(() => assertRuntimeCompatibility(root, range)).not.toThrow();
    const stale = await makeConsumerProject('0.2.9');
    expect(() => assertRuntimeCompatibility(stale, range)).toThrowError(
      /@statebloom\/view@0\.2\.9 does not satisfy .* \^0\.3\.2/
    );
  });

  it('throws an actionable diagnostic when @statebloom/view is not installed at all', async () => {
    const root = await makeConsumerProject(null);
    expect(() => assertRuntimeCompatibility(root, '^0.1.0')).toThrowError(
      /could not resolve "@statebloom\/view"/
    );
  });

  it('throws an actionable diagnostic when the installed @statebloom/view is version-incompatible', async () => {
    const root = await makeConsumerProject('0.9.0');
    expect(() => assertRuntimeCompatibility(root, '^0.1.0')).toThrowError(
      /@statebloom\/view@0\.9\.0 does not satisfy the defineView HMR protocol range \^0\.1\.0/
    );
  });

  it('walks up past a nested consumer directory to find an ancestor node_modules install', async () => {
    const root = await makeConsumerProject('0.1.3');
    const nestedDir = join(root, 'src', 'components');
    await mkdir(nestedDir, { recursive: true });
    expect(() => assertRuntimeCompatibility(nestedDir, '^0.1.0')).not.toThrow();
  });
});
