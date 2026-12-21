# Cloudflare tunnel, OTP pairing, and self-hosting

Any operator can host Regardless with Docker Compose and their own Cloudflare tunnel. The static client can stay on GitHub Pages or use a Cloudflare Pages custom domain; see [Cloudflare Pages](BROWSER_RUNTIME.md#cloudflare-pages). When the static client has its own custom domain, use a separate hostname for the tunnel.

## One-command setup (recommended)

From a checkout with Docker running:

```sh
npm run host:setup
```

On a terminal the script asks for a permanent named tunnel or a temporary quick tunnel. For a named tunnel it asks for the public hostname and the Cloudflare tunnel token (hidden input), then:

- writes the hostname, OTP secret, token, sync origin, and sync token to `.env`;
- writes `public/tunnel.json`;
- starts the app, database, and named `cloudflared` container with Docker Compose;
- prints the private connection link, terminal QR codes, and a local page with both QR codes;
- saves the setup QR page in the system temp folder (it contains secrets).

Non-interactive examples:

```sh
# Permanent named Cloudflare tunnel
npm run host:setup -- --host https://weather.example.com --token-file /path/to/tunnel-token --open

# Temporary quick tunnel
npm run host:setup -- --quick --open
```

For a custom static site, add `--site https://your.site/`. Commit and push `public/tunnel.json` when it should be published to your static site. Existing installs can use `--dev` to reuse the development Compose target.

## Quick tunnel option (temporary)

For a fast test without a Cloudflare account, keep the app running and use:

```sh
npm run tunnel:quick -- --open
```

This starts the `quick` Docker profile, reads the random `trycloudflare.com` URL, saves OTP and sync settings, and prints the connection link and QR codes. The URL changes when the tunnel restarts, so do not use it for a permanent host. Remove that container before starting the named tunnel:

```sh
docker compose --profile quick down
```

## Permanent named tunnel setup (repeat for each host)

1. In the Cloudflare dashboard, copy an existing tunnel token and choose its public hostname. Route the hostname to `http://127.0.0.1:3000`.
2. In the checkout, add the token to `.env` as `REGARDLESS_TUNNEL_TOKEN=...` (or use `--token-file`). Do not pass the token on the command line.
3. Configure the tunnel hostname and Google Authenticator secret:

```sh
npm run tunnel:setup -- --host https://weather.example.com
```

   This writes the TOTP secret and hostname to the ignored `.env`, writes `public/tunnel.json`, and prints a QR code for Google Authenticator. Set `REGARDLESS_STATIC_SITE_URL` when the static site is not the public Regardless GitHub Pages site.

4. Start the app and tunnel:

```sh
docker compose up -d --build app db
docker compose --profile tunnel up -d cloudflared
```

5. Create a connection link for your static site. This also allows that site origin to pair and sync:

```sh
npm run connect:link -- --site https://your.site/ --server https://weather.example.com --open
```

   The CLI prints the link and a terminal QR code, saves the token hash in `.env`, and with `--open` opens a local QR page. Restart the app container so it reads the new `.env` values.

   `npm run connect:link -- --site ... --server ... --access admin` creates an admin login token instead.

Optional: commit `public/tunnel.json` and rebuild the static site so clients discover your tunnel automatically. If you do not publish a site, users can still type your tunnel hostname in **Connect to a server**.

## Connecting a client

Enter the 6-digit authenticator code beside an online server in **Connect to a server**. The sixth digit submits automatically. Pairing closes the dialog immediately; archive sync continues on the same weather page without changing its theme.

Other ways to find the server:

- **Tunnel name:** In **Connect to a server**, type the tunnel hostname (for example `weather.example.com`) and choose **Connect by tunnel name**. Enter the 6-digit Google Authenticator code. The server checks the code and issues a new access token for that browser.
- **Camera scan:** Choose **Scan QR with camera** in **Connect to a server**, allow camera access, and point the camera at the QR code from `connect:link` or the hub. The local decoder works on HTTPS pages and does not send camera images to a server.
- **CLI link:** Open the link or scan the QR code made by `npm run connect:link -- --open` or the single-file hub. Enter the Google Authenticator code when asked.

The client remembers only a SHA-256 pairing ID in local storage. An authenticator code cannot be reused for the same token or for a new client. OTP-only pairing issues an invite token that works for weather archive sync.

## Admin sharing page

Open `http://127.0.0.1:3000/ai-tools` on the host and unlock the local admin browser. The **Share access** section can show the Google Authenticator enrollment QR, create a new normal-access or admin link, and show it as a QR code. Invite links expire after 24 hours or when the server restarts. Admin links still cannot use loopback-only admin pages through the tunnel.
