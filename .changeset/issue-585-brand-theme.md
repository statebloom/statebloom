---
'@statebloom/ui': minor
---

**New:** `statebloom-theme`, a command that writes your brand's theme from a file of design tokens (#585).

```bash
npx --no statebloom-theme brand.json --accent color.brand.primary --out src/theme.css
```

- It writes light, dark and both high-contrast modes. Load the file after `styles.css`, or after
  `tokens.css` in a Tailwind build.
- Your color is used as it is where its contrast passes. Elsewhere its lightness changes, and the report
  says from what to what and for which pair.
- In the high-contrast modes the derived colors aim for 7:1 for text and 4.5:1 for the rest, and not only for
  the 4.5:1 and 3:1 that every mode has to keep.
- `--neutral`, `--font`, `--heading-font` and `--radius` are optional.
- It reads DTCG 2025.10 with nested groups and aliases, sRGB, OKLCH and Display P3 colors, and hex strings,
  from one file or one per mode. Figma's export is supported from its documentation and is not tested with a
  real file.
- A color the file sets for a StateBloom token wins. When it misses its contrast the command exits with 1 and
  names the nearest color that passes.
