import { button } from '@statebloom/ui/button';
import { defineInputOtp, type InputOtpConfiguration } from '@statebloom/ui/input-otp';
import { html, signal } from '@statebloom/view/view';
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
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Default length (6) with a hint</h3>
        <sb-input-otp
          .configuration=${
            {
              hint: 'Enter the six digits from your authenticator app.',
              label: 'Verification code',
              name: 'otp',
            } satisfies InputOtpConfiguration
          }
        ></sb-input-otp>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Custom length (4)</h3>
        ${live(
          () =>
            html`<sb-input-otp
              .configuration=${
                {
                  label: 'PIN',
                  length: 4,
                  onInput: (value: string) => short.set(value),
                } satisfies InputOtpConfiguration
              }
            ></sb-input-otp>`
        )}
        ${readout('Value', () => short() || '(empty)')}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Controlled: verify, then clear from code (the code is 123456)</h3>
        ${live(
          () =>
            html`<sb-input-otp
              .configuration=${
                {
                  controlled: true,
                  errorMessage: 'That code is not right. Check it and try again.',
                  invalid: failed(),
                  label: 'Sign-in code',
                  onInput: (value: string) => {
                    code.set(value);
                    failed.set(false);
                    verified.set(false);
                  },
                  value: code(),
                } satisfies InputOtpConfiguration
              }
            ></sb-input-otp>`
        )}
        <div class="gallery-row">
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
      <div class="gallery-stack">
        <h3 class="gallery-label">Disabled</h3>
        <sb-input-otp
          .configuration=${
            {
              disabled: true,
              label: 'Backup code',
              value: '4821',
            } satisfies InputOtpConfiguration
          }
        ></sb-input-otp>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Required</h3>
        <sb-input-otp
          .configuration=${
            {
              label: 'Invitation code',
              length: 5,
              required: true,
            } satisfies InputOtpConfiguration
          }
        ></sb-input-otp>
      </div>
    </div>`;
  },
};
