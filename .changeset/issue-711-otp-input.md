---
'@statebloom/ui': minor
---

**Breaking:** the one-time-code element is renamed, so that the head noun comes last as in every other
name (#711). `sb-input-otp` is now `sb-otp-input`, `inputOtp()` is `otpInput()`, `defineInputOtp()` is
`defineOtpInput()`, `InputOtpElement` is `OtpInputElement`, `inputOtpDeclaration` is
`otpInputDeclaration`, `INPUT_OTP_DEFAULT_TAG` is `OTP_INPUT_DEFAULT_TAG` and the module
`@statebloom/ui/input-otp` is `@statebloom/ui/otp-input`. Migration: rename each at the call site, and
in stylesheets that select the tag.
