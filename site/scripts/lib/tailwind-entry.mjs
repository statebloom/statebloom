// tailwind-entry.mjs: the Tailwind CSS entry of an application that uses the components, stated
// once, in the "Quick start" section of packages/ui/README.md. The Components page prints it from
// there, so the site build fails when the block is missing or has lost a line the components need.

const REQUIRED_LINES = [
  "@import '@statebloom/ui/variants.css';",
  "@source '../node_modules/@statebloom/ui/dist';",
  "@source '../node_modules/@statebloom/view/dist';",
];

/** The first `css` block under "## Quick start", given the text of packages/ui/README.md. */
export function tailwindEntry(readmeText) {
  const section = readmeText.split(/^## /m).find((part) => part.startsWith('Quick start\n'));
  const entry = section?.match(/^```css\n([\s\S]*?)\n```$/m)?.[1];
  if (entry === undefined) {
    throw new Error('packages/ui/README.md: no ```css block under "## Quick start".');
  }
  for (const line of REQUIRED_LINES) {
    if (!entry.includes(line)) {
      throw new Error(`packages/ui/README.md: the Quick start CSS block lacks \`${line}\`.`);
    }
  }
  return entry;
}
