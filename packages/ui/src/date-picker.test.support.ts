// Shared by the tests of `<sb-date-picker>`.
import type { FactoryOptions } from '@statebloom/view/element';
import type { DatePickerElement, datePickerDeclaration, DatePickerValue } from './date-picker.js';

/** The options of `datePicker()`, with an `onChange` that receives the value alone. */
export interface PickerOptions extends Omit<
  FactoryOptions<typeof datePickerDeclaration>,
  'onChange'
> {
  readonly onChange?: (value: DatePickerValue) => void;
}

/** A picker in `parent` with `options`, rendered. */
export function mountPicker(
  { class: rootClass, onChange, ...options }: PickerOptions,
  parent: Element = document.body
): DatePickerElement {
  const el = Object.assign(document.createElement('sb-date-picker'), { rootClass }, options);
  if (onChange !== undefined) el.addEventListener('change', () => onChange(el.value));
  parent.append(el);
  return el;
}
