/**
 * One problem, as `statebloom-verify --json` and `statebloom-template-check --json` print it. The optional fields
 * are there when the step that found it knows them; nothing is read back out of `message`.
 */
export interface Finding {
  /** The code of a StateBloom diagnostic (`SB201`) or of a TypeScript error (`TS2322`). */
  readonly code?: string;
  /** From 1, like `line`. */
  readonly column?: number;
  /** Relative to the directory the command checks. */
  readonly file?: string;
  /** The change that removes the problem. */
  readonly fix: string;
  readonly line?: number;
  readonly message: string;
  /** The rule of the template check, of oxlint, of ast-grep or of axe that reported it. */
  readonly rule?: string;
  /** What it is about in the page, as a CSS selector. */
  readonly selector?: string;
  /** The tool did not give a result: it crashed, ran out of time or could not start. The problem may lie in the
   * tool or its setup and not in the app. */
  readonly toolFailed?: true;
}
