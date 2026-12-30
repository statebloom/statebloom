// Generic Field primitive. A stateless lit-html template function (D2, §3) that owns the
// label↔control association, `aria-describedby` chaining (help + error), and `aria-invalid` wiring
// that form elements would otherwise hand-roll once per field. Unlike the other §1 primitives, its
// "content" is a render callback rather than an inert `TemplateResult`: the wrapped control needs the
// same `id`/aria values field() computes for the label/help/error markup, and a render callback is the
// only shape where both come from one call site, so the two cannot be handed different ids and drift
// apart. `fieldA11y()` is exported separately (like the `badgeClass`/`badge` pairing) for callers that
// only need the computed ids.
//
import { html, nothing, type TemplateResult } from 'lit-html';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { cx } from '../cx.js';

const helpClass = 'sb:text-xs sb:text-text-muted sb:last:my-0';

export interface FieldOptions {
  /** Escape-hatch extra classes on the wrapper, appended after the primitive's own (§9). */
  readonly class?: string | undefined;
  /** Present (and announced via `role="alert"`) when set; also drives `aria-invalid` on the control. */
  readonly error?: string | undefined;
  /** Non-error guidance, chained into `aria-describedby` alongside the error. Persists when `error` is also set. */
  readonly help?: string | undefined;
  /** The control's `id` — also the root for the generated help/error ids (`${id}-help` / `${id}-error`). */
  readonly id: string;
  readonly label: string;
  /** Appends a visible ` *` to the label and sets the binding's `ariaRequired`. It states the rule
   * and does not enforce it. */
  readonly required?: boolean | undefined;
}

/** The ids/aria values a wrapped control must apply to stay in sync with the field() markup around it. */
export interface FieldControlBinding {
  readonly ariaInvalid: 'true' | 'false';
  /** Apply as `aria-required`: the label's ` *` is hidden from assistive tech. */
  readonly ariaRequired: 'true' | 'false';
  readonly describedBy: string | undefined;
  readonly id: string;
}

/** Compute the control-side aria wiring for a field (exported for tests and for the rare control that
 * can't take the render-callback shape below). */
export function fieldA11y(
  options: Pick<FieldOptions, 'error' | 'help' | 'id' | 'required'>
): FieldControlBinding {
  const { error, help, id, required } = options;
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedByIds: string[] = []; // parse-once-exempt: DOM ids for aria-describedby
  if (helpId) {
    describedByIds.push(helpId);
  }
  if (errorId) {
    describedByIds.push(errorId);
  }
  return {
    ariaInvalid: error ? 'true' : 'false',
    ariaRequired: required ? 'true' : 'false',
    describedBy: describedByIds.length > 0 ? describedByIds.join(' ') : undefined,
    id,
  };
}

/**
 * The generic Field primitive: label + control + help/error, options-first, content-last (§3) — the
 * "content" is a render callback receiving the computed {@link FieldControlBinding} so the control it
 * returns can wire `id`/`aria-describedby`/`aria-invalid`/`aria-required` and never drift from the
 * label/help/error markup field() renders around it.
 *
 * ```ts
 * field(
 *   { id: 'task-form-title', label: 'Title', required: true, error: titleError },
 *   ({ id, describedBy, ariaInvalid, ariaRequired }) => html`<input
 *     id=${id}
 *     aria-describedby=${describedBy ?? nothing}
 *     aria-invalid=${ariaInvalid}
 *     aria-required=${ariaRequired}
 *   />`
 * );
 * ```
 */
export function field(
  options: FieldOptions,
  renderControl: (binding: FieldControlBinding) => TemplateResult
): TemplateResult {
  const { class: extra, error, help, id, label, required } = options;
  const binding = fieldA11y({ error, help, id, required });
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;

  return html`
    <div class=${cx('sb:space-y-2', extra)}>
      <label class="sb:text-sm sb:font-semibold sb:text-app-fg" for=${id}>
        ${label}${required ? html`<span aria-hidden="true"> *</span>` : nothing}
      </label>
      ${renderControl(binding)}
      ${help ? html`<p class=${helpClass} id=${ifDefined(helpId)}>${help}</p>` : nothing}
      ${
        error
          ? // The description is a hidden copy: VoiceOver leaves out one that is an alert (#454). It
            // comes first, so the visible message stays the last child.
            html`<span hidden id=${ifDefined(errorId)}>${error}</span>
              <p
                class="sb:text-xs sb:font-medium sb:text-destructive-soft-text sb:last:my-0"
                role="alert"
              >
                ${error}
              </p>`
          : nothing
      }
    </div>
  `;
}
