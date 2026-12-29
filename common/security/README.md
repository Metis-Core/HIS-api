## Password rules

Passwords for new accounts, admin resets and `POST /auth/change-password` must satisfy `common/security/password-policy.ts` (`PASSWORD_RULES` covers rules 1–7 and is mirrored by the web app):

1. At least `PASSWORD_MIN_LENGTH` characters (12–32, default 12) and at most 128.
2. An upper-case letter.
3. A lower-case letter.
4. A number.
5. A symbol: any character that is not a letter or digit, spaces included.
6. No run of 3 or more identical characters.
7. No ascending or descending run of 4 or more letters or digits (`abcd`, `4321`), and no keyboard run of 4 or more (`qwertyuiop`, `asdfghjkl`, `zxcvbnm`, `1234567890`), forwards or backwards.
8. Not containing the username, the email name before the `@`, or the first or last name (parts of 3+ characters, any case).
9. Not in `common-passwords.ts` (the SecLists 10k most common passwords, MIT licence), checked as typed, with symbols removed, and with symbols and trailing digits removed.
10. Not in a known breach: `PasswordPolicyService` asks the Have I Been Pwned range API with k-anonymity (only the first 5 hex characters of the SHA-1 leave the server, 3 second timeout). If the service is unreachable the check is skipped with a warning.
11. When changing a password, different from the current (or temporary) one.

Rules 1–7 and 9 run in the `@IsPassword()` DTO decorator; rules 8, 10 and 11 (and 1–9 again for direct service calls) run in `PasswordPolicyService.assertAcceptable`. Seed and provisioning scripts use `ProvisionUserDto` and `{ trustedProvisioning: true }` to skip rules 9 and 10 for temporary passwords that must be changed at first sign-in. Login only requires 8 characters so accounts created under older rules can still sign in.
