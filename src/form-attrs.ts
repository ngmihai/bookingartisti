/**
 * Opts non-credential form controls out of password-manager icon injection
 * (LastPass, 1Password, Bitwarden, Dashlane) while keeping browser autofill intact.
 */
export const noPasswordManager = {
  "data-lpignore": "true",
  "data-1p-ignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;
