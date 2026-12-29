// Reading a workflow file as text, for the tests that hold one to its rules. No YAML parser is a
// dependency of the workspace root, so these are anchored, indentation-aware patterns. The workflows keep
// the block style they read: two-space indentation, one key per line.

export const indentOf = (line: string) => line.length - line.trimStart().length;

/** The index of the first content line `pattern` matches at `indent`, after `from`; -1 if none. */
export function lineAt(lines: string[], pattern: RegExp, indent: number, from = -1): number {
  return lines.findIndex(
    (line, index) => index > from && indentOf(line) === indent && pattern.test(line.trim())
  );
}

/** The content lines nested under `lines[at]`, up to the next line at its indentation or less. */
export function body(lines: string[], at: number): string[] {
  const nested: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (indentOf(line) <= indentOf(lines[at])) break;
    nested.push(line);
  }
  return nested;
}

/** The entries one level under `lines[at]`, trimmed (`contents: read`). */
export function entries(lines: string[], at: number): string[] {
  const nested = body(lines, at);
  const level = nested.length > 0 ? indentOf(nested[0]) : 0;
  return nested.filter((line) => indentOf(line) === level).map((line) => line.trim());
}
