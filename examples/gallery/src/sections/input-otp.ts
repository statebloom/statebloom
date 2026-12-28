import { button } from '@statebloom/ui/button';
import { defineInputOtp, inputOtp } from '@statebloom/ui/input-otp';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

const CORRECT_CODE = '123456';

export const section: GallerySection = {
  id: 'input-otp',
  title: 'Input OTP',
  group: 'Forms',
  module: '@statebloom/ui/input-otp',
  summary:
    'A one-time code field: one real input shown as a row of digit boxes, with paste support.',
  keys: [
    { keys: 'Type a digit', action: 'Fill the next box; focus stays in the one field.' },
    { keys: 'Backspace', action: 'Delete the last digit.' },
    {
      keys: 'Ctrl/Cmd+V',
      action: 'Paste a whole code; spaces and dashes are dropped and extra digits are cut.',
    },
    { keys: 'Tab / Shift+Tab', action: 'Move in and out of the field, which is one tab stop.' },
  ],
  render: () => {
    defineInputOtp(); // registers <sb-input-otp>
    const code = signal('');
    const failed = signal(false);
    const verified = signal(false);
    const short = signal('');
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Default length (6) with a hint</h3>
        <sb-input-otp
          label="Verification code"
          name="otp"
          hint="Enter the six digits from your authenticator app."
        ></sb-input-otp>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Custom length (4)</h3>
        ${inputOtp({ label: 'PIN', length: 4, onInput: (value) => short.set(value) })}
        ${readout('Value', () => short() || '(empty)')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">
          Driven from code: verify, then clear (the code is 123456)
        </h3>
        ${live(() =>
          inputOtp({
            errorMessage: 'That code is not right. Check it and try again.',
            invalid: failed(),
            label: 'Sign-in code',
            onInput: (value) => {
              code.set(value);
              failed.set(false);
              verified.set(false);
            },
            value: code(),
          })
        )}
        <div class="sb-cluster">
          ${button(
            {
              onClick: () => {
                verified.set(code() === CORRECT_CODE);
                failed.set(code() !== CORRECT_CODE);
              },
            },
            'Verify'
          )}
          ${button(
            {
              onClick: () => {
                code.set('');
                failed.set(false);
                verified.set(false);
              },
              variant: 'outline',
            },
            'Clear'
          )}
        </div>
        ${readout('Value', () => code() || '(empty)')}
        ${readout('Verified', () => String(verified()))}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Disabled</h3>
        <sb-input-otp label="Backup code" value="4821" disabled></sb-input-otp>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Required</h3>
        <sb-input-otp label="Invitation code" length="5" required></sb-input-otp>
      </div>
    </div>`;
  },
};
