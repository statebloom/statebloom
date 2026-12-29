import { appendFileSync } from 'node:fs';

/** Appends a line to the file `SPIKE_REPORT` names. The test runner hides what a passing test prints. */
export function report(line: string): void {
  const file = process.env['SPIKE_REPORT'];
  if (file !== undefined) appendFileSync(file, `${line}\n`);
}
