// scripts/lib/cli-args.mjs
//
// Strict argv parsing for scripts/**, defined in one place.
//
// A lax `indexOf`-on-argv lookup silently ignores an unknown or mistyped flag, takes the next flag
// as a value, and treats `--scan-dir ""` as absent. A negative-control harness with a mistyped
// flag, or an empty `$scan_dir`, then scans the real tree and reports green for the wrong tree.
// Every script parses through this module so that cannot happen and every failure looks the same.
//
// This is a thin wrapper over `node:util`'s `parseArgs({ strict: true })`. It adds two things Node
// does not do: every failure becomes one error class a `main()` can turn into "exit 2 + usage",
// and an empty string value is a usage error (an empty path option is never a request for the
// default; it is a broken `"$scan_dir"` expansion).
//
// Read argv inside `main()` (the `argv` default is evaluated per call), never at module top level:
// a module that reads `process.argv` at import evaluates the importing test runner's argv.

import { parseArgs } from 'node:util';

/** A malformed command line. `main()` turns it into exit 2 plus the usage text. */
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

/**
 * Parse `argv` strictly.
 *
 * Throws `errorClass` (default {@link UsageError}) for: an unknown flag, a flag missing its value, a
 * string value that looks like another flag (`--dir --json`; write `--dir=--json` to mean it), an
 * empty string value, or an unexpected positional.
 *
 * @param {Record<string, { type: 'string' | 'boolean', short?: string, multiple?: boolean, default?: unknown }>} options
 *   `node:util` `parseArgs` option definitions.
 * @param {{
 *   argv?: readonly string[],
 *   allowPositionals?: boolean,
 *   maxPositionals?: number,
 *   errorClass?: new (message: string) => Error,
 * }} [config] `argv` defaults to `process.argv.slice(2)`, read at call time. `maxPositionals`
 *   (default: unbounded) caps how many positionals `allowPositionals` accepts.
 * @returns {{ values: Readonly<Record<string, any>>, positionals: readonly string[] }}
 */
export function parseCliArgs(options, config = {}) {
  const {
    argv = process.argv.slice(2),
    allowPositionals = false,
    maxPositionals = Number.POSITIVE_INFINITY,
    errorClass = UsageError,
  } = config;
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      options: /** @type {import('node:util').ParseArgsOptionsConfig} */ (options),
      strict: true,
      allowPositionals,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      String(error.code).startsWith('ERR_PARSE_ARGS_')
    ) {
      throw new errorClass(error.message.split('\n')[0] ?? error.message);
    }
    throw error;
  }
  for (const [name, value] of Object.entries(parsed.values)) {
    const given = Array.isArray(value) ? value : [value];
    if (options[name]?.type === 'string' && given.some((v) => v === '')) {
      throw new errorClass(`Option '--${name}' requires a non-empty value`);
    }
  }
  if (parsed.positionals.length > maxPositionals) {
    throw new errorClass(
      `Unexpected argument '${parsed.positionals[maxPositionals]}'. At most ${maxPositionals} positional argument(s) are accepted`
    );
  }
  return {
    values: Object.freeze({ ...parsed.values }),
    positionals: Object.freeze([...parsed.positionals]),
  };
}

/**
 * {@link parseCliArgs} for a `main()` that owns the process: on a usage error it prints the message
 * and `usage` to stderr and exits 2. Returns only for a well-formed command line.
 *
 * @param {Parameters<typeof parseCliArgs>[0]} options
 * @param {{ argv?: readonly string[], allowPositionals?: boolean, maxPositionals?: number, usage: string }} config
 * @returns {ReturnType<typeof parseCliArgs>}
 */
export function parseCliArgsOrExit(options, config) {
  try {
    return parseCliArgs(options, config);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${config.usage}`);
      process.exit(2);
    }
    throw error;
  }
}
