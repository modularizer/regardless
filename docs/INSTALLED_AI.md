# Installed AI tools

Run Regardless on the app server’s loopback address with the local PostgreSQL
archive enabled and its migrations applied. Open the app in a browser.
It checks the server’s PATH for Codex, Claude Code, and Gemini CLI without
running them. **Set up AI tools** appears if it finds a supported tool.

The first browser owner can choose **Set up this browser**. That makes it the
admin browser without a password or token if neither is configured. Then
approve or decline tools individually. The app prompts again for newly
detected or replaced installations; **Installed AI tools** (in Ask → Tools)
lets the admin review or revoke any decision. Household profiles share this
one admin enrollment; they aren’t independent sign-ins.

## Password or login token

On the server, from the checkout:

```sh
npm run admin:password  # Enter and confirm a password, without echo.
npm run admin:token     # Optional: generate a login token shown once.
```

Restart the server. `npm start` and `npm run dev` load the ignored `.env`;
if you run the server directly or in a container, pass these settings through
the environment. The commands write only a salted scrypt password hash or
a SHA-256 hash of the random 256-bit token, preserve other `.env` entries, and
use owner-only permissions for the file. Never commit `.env` or share the token.
Run the token command again to replace it. Existing deployments can still
use a separate `REGARDLESS_ADMIN_TOKEN` as a recovery token, not the agent or
outfit token.

If a credential is configured, the app requires it before an unenrolled
browser can claim admin access. Use the password or select **Use login token**
on the **AI tools** page. Unlocking another browser replaces the old browser’s
session. The browser gets an HttpOnly, same-site session cookie and only its
hash is stored in PostgreSQL. It does not store the actual password or login
token. A new household profile cannot take ownership. Password verification
is rate-limited.

These admin screens require direct same-origin loopback access, not a public
URL or the agent gateway. Do not mount the admin endpoints through a tunnel.
No executable paths, credentials, or tool inventory are shown to the public.

**Approval records permission only.** It does not connect or launch an agent,
authenticate to a provider, or share weather data. Agent-board and MCP
connections still use their existing, separate credentials and scopes.
