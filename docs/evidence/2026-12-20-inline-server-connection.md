# Connect with an authenticator code on the weather page

The online-server form previously paired successfully, then navigated to a
separate sync configuration page. Connection now submits automatically on the
sixth digit, closes the dialog as soon as pairing succeeds, and transfers the
archive through the same shared sync functions while the weather page stays open.
Failures remain in the dialog, and a failed transfer is distinguished from failed
authentication. Connection methods other than the code are collapsed by default.

CLI/hub/admin invitation generators now target the main site. In the static build,
old browser-weather-sync URLs serve the home shell, preserve the invitation, and
normalize the path before the weather application starts. Scoped private links
retain their profile, archive kind and transfer direction. Tokens are neither
persisted nor included in the connected notification or weather-update event.
Downloaded weather becomes available to the open runtime through a local event,
without a reload or periodic requests.

Validation:

- Eight focused Vitest cases pass, including immediate connection before transfer,
  authentication failure, shared sync-port use, profile scope checks and no token
  persistence. The new connection tests were added and run before implementation.
- Four CLI connection-link tests pass via node --test.
- Production TypeScript build and Cloudflare browser build pass.
- Focused ESLint, formatting check and git diff --check pass.
- In the local browser, used fixture pairing/sync responses, typed six digits,
  and observed the dialog close, unchanged URL and Connected status while the sync
  promise was still pending. Resolving it updated the status on the same page.
- The existing static asset audit still fails for four unrelated missing imports:
  webcam-frame.js (two callers) and visual-export-controls.js (two callers).
- Preview: https://272ff573.regardless.pages.dev
- Published the final build to production: https://8026ecc3.regardless.pages.dev.
  The custom domain serves the new connection module and local-action header.
- A second browser check exercised the actual local runtime and IndexedDB with
  only remote pairing/archive responses mocked: one OTP exchange, one remote
  receipt request, same URL, closed dialog and Saved weather is up to date status.
  The local-action header regression was reproduced, repaired and its focused
  test rerun successfully.
- Real authenticator pairing and a real authenticated transfer were not tested;
  the user must enter their own code. No real credential was used in the UI fixture.
