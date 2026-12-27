// Registers the icons and every element both packages publish, then sets the properties HTML cannot.
/* oxlint-disable no-undef -- runs in the browser */
import { registerIcons, svg } from '@statebloom/view';
import * as primitives from '@statebloom/view/primitives';
import * as table from '@statebloom/view/table';
import * as virtualList from '@statebloom/view/virtual-list';
import * as overlays from '@statebloom/view/overlays';
import * as ui from '@statebloom/ui';
import * as forms from '@statebloom/ui/forms';
import { PROPERTIES } from './properties.mjs';

// The icons the date picker draws (SB402 reports one that is missing).
const glyph = svg`<path d="M5 12h14" />`;
registerIcons({ ArrowLeft: glyph, ArrowRight: glyph, Calendar: glyph });

for (const [name, register] of [primitives, table, virtualList, overlays, ui, forms].flatMap(
  Object.entries
)) {
  // A function that registers an element has a default for every argument.
  if (/^define[A-Z]/.test(name) && typeof register === 'function' && register.length === 0) {
    register();
  }
}

for (const [id, values] of Object.entries(PROPERTIES)) {
  const tag = id.slice(0, id.indexOf(':'));
  Object.assign(document.getElementById(id).querySelector(tag), values);
}

window.__ready = true;
