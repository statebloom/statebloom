// Dev-only diagnostic: an `sb-menu` inside the popup of another menu (`sb-menu`, `sb-context-menu`,
// `sb-menubar`, at any depth), which is unsupported. Its trigger is either left out of the outer
// menu's arrow-key order or, marked as an item, has its popup claimed by both menus, since an item
// owns its next sibling popup. A submenu covers the use.
//
// Dev-only and absent from production: `menu.ts` reaches this module only inside a bare
// `process.env.NODE_ENV !== 'production'` branch, so a production bundle folds it away
// (`nested-menu-check.prod-bundle.node.test.ts`). Nothing here is exported from any package entry
// point: no public surface.
import { NESTED_MENU } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

// A reconnect (a keyed reorder) is the same mistake, not a new one.
const reported = new WeakSet<Element>();

/** Warns once per element when `menu` sits in a menu popup. */
export function checkNestedMenu(menu: Element): void {
  if (
    reported.has(menu) ||
    !menu.parentElement?.closest('[data-menu-content], [data-context-menu-content]')
  ) {
    return;
  }
  reported.add(menu);
  emitDiagnostic({
    code: NESTED_MENU.code,
    message:
      `<${menu.localName}> inside a menu popup is not supported. Make it a submenu: follow an item ` +
      'of the outer menu with its popup ([data-menu-content], or [data-context-menu-content] in ' +
      `sb-context-menu) as the next sibling. See: ${NESTED_MENU.url}.`,
    nodeName: menu.localName,
    severity: 'warn',
  });
}
