# Connect an agent to Regardless

Use the **agent gateway**, not the dashboard URL. The gateway offers the Regardless JSON API and a separate MCP endpoint with read/draft defaults and authenticated opt-in actions. Use `/mcp` for a compatible MCP client that can send the required authentication headers. Keep using the JSON paths for boards and visuals.

| Path | Method | Purpose |
| --- | --- | --- |
| `/agentCapabilities` | GET | Discover the tool and board contracts. |
| `/agentTool` | POST | Run a listed query or prepare a draft. The tool does not save a record. |
| `/agentBoardPublish` | POST | Send a validated view to a paired Regardless workspace. Boards are ephemeral; this is not a journal or forecast write. |
| `/agentVisual` | GET, POST | Render a [standalone component or complete view](SERVER_RENDERING.md) as SVG, PNG, GIF, or MP4. |
| `/mcp` | POST | Discover and call the fixed archive read and weather-draft tools. Paired layout edits and opt-in GitHub workflows are separate; no arbitrary shell or archive writes. |

## Fast setup: no Cloudflare required

Run these from the Regardless checkout on your server:

```bash
npm run agent:connect -- add weather-assistant
docker compose --profile agent up -d --build app agent-gateway
npm run agent:connect -- check weather-assistant
```

This creates a named credential, stores only its hash in `.env`, and writes the
bearer to a private file whose path is shown once the command succeeds. Import
that file's contents into the client's secret store, not into a prompt or
repository. Recreating the app and optional gateway loads the new environment
without replacing the database service or its volume. If you already use the
development Compose override, include the same `-f compose.yaml -f compose.dev.yaml`
flags when applying the change. The initial check expects the approved manifest
to succeed with the bearer, get 403 anonymously, and return 404 at the gateway
root. This does not make anything public.

- **Only your devices:** use [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) with `tailscale serve --bg http://127.0.0.1:3001` on your tailnet. Keep the Regardless bearer on the client too.
- **Agent outside your network:** use your [ngrok assigned development domain](https://ngrok.com/docs/pricing-limits/free-plan-limits). Install ngrok and configure the account on the host. Start the tunnel with `ngrok http --inspect=false http://127.0.0.1:3001`. Use the HTTPS origin it shows. Disabling local HTTP inspection avoids storing the Regardless bearer in the local inspector. The hostname is public, only the restricted gateway is behind it, and requests still need a bearer. Do not tunnel port 3000 or the database.
- **Already own a Cloudflare domain:** the [Cloudflare Access setup below](#set-up-a-private-tunnel-endpoint) adds an independent authentication layer. The simple checker does not send Cloudflare Access headers; use that section's checks.

If your gateway uses a different `REGARDLESS_AGENT_PORT`, substitute that port in
the tunnel command. Verify your remote gateway before sharing its URL:

```bash
npm run agent:connect -- check weather-assistant https://YOUR-HOST
```

The checker prints a copyable `https://YOUR-HOST/mcp` URL but never prints the
bearer. Only run the check against a hostname you control: the credential is
sent to that gateway. On clients supporting custom bearer auth, use the URL
as Streamable HTTP and put the bearer in the client's credential field. A URL
alone will not work. For Codex CLI, a trusted configuration can reference an
environment variable populated from its secret store:

```toml
[mcp_servers.regardless]
url = "https://YOUR-HOST/mcp"
bearer_token_env_var = "REGARDLESS_AGENT_TOKEN"
```

For Claude Code, use the example below without the two Cloudflare headers if
using ngrok or Tailscale. For HTTP clients, use the same base URL with
`/agentCapabilities` and `/agentTool`. A hosted client must be permitted to
reach the chosen network and handle this gateway's authentication. This does
not install a connector for Dot or ChatGPT.

Revoke a client with `npm run agent:connect -- remove weather-assistant` and
recreate both services as above. Other agents keep their own credentials.

## Ask in Regardless, or let your chatbot call the same search

- **In the app:** type or dictate in Ask. Regardless parses straightforward queries itself, then uses a configured local model for questions that need interpretation.
- **From a connected chatbot:** call `ask_past_weather` via MCP (or `/agentTool`). Send a location, time zone, and a short question, or exact filters such as `date:2025-01-15 metric:temperature_2m source:estimate`. The chatbot can use the result itself or use the separate visuals API to display it. No per-chatbot approval or re-enrollment is required when the host enables or improves this capability.
- **Together:** a chatbot can handle the conversation and delegate the weather search to Regardless. The same server-side parser resolves the question and Regardless performs the lookup. No prompt becomes SQL or a shell command. Measurements and reanalysis estimates stay labeled separately. This tool does not write anything.

To enable local host interpretation, install a local model in Ollama, [disable Ollama cloud features](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) on the Ollama service, and add `REGARDLESS_HOST_OLLAMA_MODEL` to Regardless's private server environment (for example, `REGARDLESS_HOST_OLLAMA_MODEL=qwen3:4b` if that local model is installed). Restart the services after changing their configuration. The local interpreter receives only the short question and local calendar date, not separately supplied coordinates or archive rows. Clear the setting to turn it off. Routine structured queries work with no model at all. The existing optional OpenAI interpreter remains opt-in for each browser question; MCP callers can set `useCloudParser: true` on an individual question to request it when no local interpreter is configured and the host has provided the key.

Detection and approval of Codex, Claude Code and Gemini CLI are separate: those CLIs are not callable from MCP. The contract exposes supported weather capabilities, not general terminal or filesystem access.

## Set up a private tunnel endpoint

1. Build Regardless, set `REGARDLESS_AGENT_TOKEN` in a private environment shared by both processes, and start the local archive app and `npm run agent:gateway` on the same host. The gateway proxies only the listed paths to loopback port 3000 (override with `REGARDLESS_APP_PORT`). Use a strong, independent gateway token. The example below uses port `3001`; change the example if the gateway listens on a different port. Keep both dashboard and gateway off the public network interfaces. Do not tunnel the dashboard, database, or any of the local archive save endpoints.
2. Use a hostname you control in a Cloudflare DNS zone, such as `agent.example.com`. In Zero Trust, create a self-hosted **Access** application for that entire hostname. Give it a **Service Auth** policy that includes only the individual service tokens you issue to authorized agents. Do not add an all-users or **Bypass** rule. Use separate named tokens per client so you can revoke one without affecting the others. Follow [Cloudflare service-token setup](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/).
3. Copy [the example ingress file](../examples/cloudflared.agent.yml) to a private configuration file, then set the hostname, named tunnel ID, tunnel credentials path, Access team name and application audience (`AUD`). The team name is the part before `.cloudflareaccess.com`. The ingress and the app’s loopback gateway both limit paths. The ingress also makes `cloudflared` verify the Access JWT before proxying. The catch-all must stay a 404. Use a current `cloudflared` and keep URL normalization enabled. Follow [create a locally managed named tunnel](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/create-local-tunnel/) and [origin Access verification](https://developers.cloudflare.com/tunnel/reference/origin-parameters/#access).
4. Validate the rule before exposing anything. After Access protection is in place, route DNS and start the tunnel. Treat the tunnel credential file, Cloudflare client secret, and Regardless token as separate secrets. Keep them in a local secret store or environment private to the trusted client. Never paste them into a model prompt, URL, client-side JavaScript, repository, or screenshot.

```bash
cloudflared tunnel --config "$HOME/.cloudflared/regardless-agent.yml" ingress validate
cloudflared tunnel --config "$HOME/.cloudflared/regardless-agent.yml" ingress rule "https://agent.example.com/agentCapabilities"
cloudflared tunnel --config "$HOME/.cloudflared/regardless-agent.yml" ingress rule "https://agent.example.com/savePersonalWeather"
cloudflared tunnel route dns YOUR_TUNNEL_NAME agent.example.com
cloudflared tunnel --config "$HOME/.cloudflared/regardless-agent.yml" --disable-path-normalization=false run YOUR_TUNNEL_NAME
```

The first rule test should report the loopback agent gateway; the second must match the built-in 404. These checks only validate routing, not authentication.

### Verify locally and from another network

Load the values below into your shell from a private store first. Do not enable shell tracing. Run the loopback check on the gateway machine; skip that line when repeating the public tests from another network. The temporary files let curl read secrets from headers without logging them or putting them in curl's process arguments. Replace the example hostname and the location/date with your actual selection.

```bash
(
  set -eu
  umask 077
  gateway_headers=$(mktemp)
  access_headers=$(mktemp)
  trap 'rm -f "$gateway_headers" "$access_headers"' EXIT
  printf 'Authorization: Bearer %s\n' "${REGARDLESS_AGENT_TOKEN:?}" >"$gateway_headers"
  printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' \
    "${CF_ACCESS_CLIENT_ID:?}" "${CF_ACCESS_CLIENT_SECRET:?}" >"$access_headers"
  base='https://agent.example.com'

  # On the gateway machine, verify loopback works without Cloudflare.
  curl -fsS --max-time 10 -H @"$gateway_headers" http://127.0.0.1:3001/agentCapabilities
  # From another network, verify Cloudflare plus the gateway.
  curl -fsS --max-time 15 -H @"$access_headers" -H @"$gateway_headers" "$base/agentCapabilities"
  curl -fsS --max-time 15 -H @"$access_headers" -H @"$gateway_headers" \
    -H 'Content-Type: application/json' \
    --data '{"tool":"search_weather_log","input":{"latitude":40.7128,"longitude":-74.0060,"timezone":"America/New_York","date":"2026-12-15"}}' \
    "$base/agentTool"

  # Negative checks: missing Cloudflare credentials must not return data.
  curl -sS --max-time 10 -o /dev/null -w 'Without Access: %{http_code}\n' "$base/agentCapabilities"
  # Cloudflare credentials alone must not open the gateway.
  curl -sS --max-time 10 -o /dev/null -w 'Without app token: %{http_code}\n' -H @"$access_headers" "$base/agentCapabilities"
  # Both sets of credentials still cannot reach dashboard/write routes.
  curl -sS --max-time 10 -o /dev/null -w 'Unrouted archive write: %{http_code}\n' -H @"$access_headers" -H @"$gateway_headers" "$base/savePersonalWeather"
)
```

Expected: the manifest identifies the JSON tool protocol; the example read identifies a saved weather-log view and may contain zero entries; the negative checks return no data (Access denial or sign-in redirect, an app-token denial, and 404 respectively). Do not follow redirects with authentication headers. Use the manifest for the exact current result schema. A browser hosted on another origin is intentionally not a client. Server-to-server traffic needs no CORS; do not bypass Access preflights or enable wildcard CORS just to put a secret in a browser. See [Cloudflare Access CORS guidance](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/cors/).

## Connect Claude Code through MCP

Use this in the trusted project's [Claude Code MCP configuration](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcpjson). Load the three environment variables from your private secret store before starting Claude Code. Keep only the references in configuration, never literal secret values.

```json
{
  "mcpServers": {
    "regardless": {
      "type": "http",
      "url": "https://agent.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${REGARDLESS_AGENT_TOKEN}",
        "CF-Access-Client-Id": "${CF_ACCESS_CLIENT_ID}",
        "CF-Access-Client-Secret": "${CF_ACCESS_CLIENT_SECRET}"
      }
    }
  }
}
```

Check connection status in `/mcp`, then try listing tools before making a read. This gateway implements the handshake revisions `2025-11-25`, `2025-06-18`, and `2025-03-26` over [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). It returns JSON, does not open an SSE stream or issue a session ID, and has no OAuth server. A client requiring only [the newer 2026-07-28 protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) needs a compatible client or fallback and is not supported in that mode.

To verify the protocol independently, use the same private header files as above and send the following POST from inside that shell block. Expect the server name, negotiated version and a tools capability in the JSON-RPC response. Then send `notifications/initialized` with no `id` (expect HTTP 202 and no body), and `tools/list` as a request with an `id`; add `MCP-Protocol-Version: 2025-11-25` to both follow-ups.

```bash
curl -fsS --max-time 15 -H @"$access_headers" -H @"$gateway_headers" \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"regardless-smoke-test","version":"1"}}}' \
  "$base/mcp"
```

## Which clients can connect?

- **Claude Code, Codex CLI, or another agent with permitted terminal access** on a machine that can reach the endpoint: use a trusted local runner to make HTTPS calls like the examples. Keep authentication on the runner side rather than giving the model the headers. Claude Code can use the separate `/mcp` path via the setup above.
- **Claude web/desktop custom connectors:** a [remote MCP server](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) is required, and the remote connection is made from Anthropic's infrastructure. Its connector setup supports OAuth and API keys (including some approved custom headers) and offers additional headers. We have not tested whether it accepts Cloudflare's header pair. The separate [Messages API MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector) documents a bearer authorization token. A native Claude connection to this gateway is unverified.
- **ChatGPT native connector:** [full custom MCP support requires an eligible workspace and developer mode](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). Regardless does not offer the compatible OAuth flow required for this private gateway. [OpenAI's authentication guide](https://developers.openai.com/plugins/build/auth) says ChatGPT cannot supply custom API keys or machine-to-machine OAuth grants. This MCP bridge has no compatible OAuth provider or user-token validation. Server-side code you control can call the JSON API directly. The [OpenAI Responses API's remote MCP tool](https://platform.openai.com/docs/guides/tools-remote-mcp) separately supports passing authorization from your own integration; that is not the same as connecting through the ChatGPT or Dot UI.
- **Muse:** this guide does not assume a specific Muse product or its capabilities. If your Muse has a trusted HTTPS connector that supports custom headers, use the generic contract. If it accepts remote MCP with custom headers and a supported revision, try `/mcp`; URL-only clients that cannot supply required authentication cannot connect.

No Cloudflare hostname, Access credential, or native Claude/ChatGPT/Muse connector is provisioned by these files. A successful direct MCP request checks the protocol and authentication path, not that each hosted product works. Anyone with the authorized read scopes can see the corresponding private records; do not pass those records to a hosted model unless the owner has approved that separate data flow.

See [agent credentials and protected releases](AGENT_CODE_RELEASES.md) for individually authenticated agents, private branches, draft PRs and approval-gated releases.

## Let a connected agent show weather on your desktop

In the local Regardless weather tab, open forecast options (…), select **Pair this weather tab with an agent**, then **Pair this tab**. Copy the two short-lived headers **into your agent client's private connection settings**. Keep the gateway bearer in its own secret store. Do not paste either secret into a shared chat, put it in a URL, or replace a regular profile pairing with this display-only pairing. A separate unpaired MCP connection can still use normal weather research tools.

On the paired MCP connection, `tools/list` exposes only `show_weather_in_tab`. It can show the forecast grid, a day's weather, forecast history, marine guidance, or an astronomy view. Dates use YYYY-MM-DD. Locations are optional public names, not street addresses or coordinates. The tool confirms it sent a view, not that the browser successfully loaded it. A JSON HTTP client can instead `POST /agentBoardPublish` with `{ "id": "<paired tab ID>", "view": { "view": "sky", "event": "sunset", "date": "2026-12-19" } }` and both the gateway authorization and the tab key header.

The connection acts only on the weather tab that generated the pairing. It cannot read that tab's transcript or profile, modify saved settings, navigate outside the app, or drive other tabs. It expires in 15 minutes. Use the header's disconnect button to stop it immediately; reloading the tab also ends the session.

This is app-side support for agents that can send authenticated HTTP tools. It does not install a custom connector into ChatGPT Plus or its voice mode.

### Create or revoke an agent key from Ask

Open the local app directly on the host and type **/connect** or **connect an agent** (or **create an agent credential named weather-assistant**) into Ask. This opens a private setup panel instead of sending the request to a model. Complete local admin enrollment or unlock there if prompted, then create the credential. Copy the key once into your agent client's secret setting. The panel can revoke credentials created there; keys are not stored in the chat. The old CLI remains available for headless hosts.

Rebuild once to install browser-managed credentials and start the optional gateway if it is not already running. Subsequent browser-issued keys and revocations take effect immediately in the running gateway. Issuing a key does not start a public tunnel or add an external connector.

Type a lone `/` in Ask to browse and filter its slash shortcuts, including editable examples of exact weather paths. Use the arrow keys and Enter, or tap.

### Edit the local development checkout

Run the app with `npm run dev`. In Ask’s agent credential setup, explicitly enable **Allow editing the development checkout** for the new agent key and pair the agent with the open tab. Existing weather keys do not get code access. The remote gateway requires a separate [remote access grant](#remote-access-grants) in addition to the bearer key; send these only over the trusted HTTPS connection.

Use the `development_checkout` MCP tool with the same `action` and `input` shown below, or `POST /agentCheckout` with the bearer and the paired board’s `X-Regardless-Board-ID` and `X-Regardless-Board-Key` headers. The authenticated capabilities response advertises this endpoint when the connection can use it.

- List tracked source: `{"action":"list","input":{"prefix":"public/"}}`.
- Read a file and obtain its revision: `{"action":"read","input":{"path":"public/example.js"}}`.
- Apply an exact, unique replacement: `{"action":"edit","input":{"path":"public/example.js","revision":"<revision from read>","before":"<unique current snippet>","after":"<replacement>"}}`.

If a revision changed, read again before editing. This updates existing tracked source in the local working tree, not a GitHub branch. Revoke the named key to remove access immediately. There is no shell, automatic commit/push, deploy, or production checkout access.

### Remote access grants

There is no shared admin password for remote connections. The host launcher generates a private
`REGARDLESS_REMOTE_ACCESS_SECRET` in `.env`. Do not share that secret. Direct loopback remains
exempt. A tunneled request is still remote even if the tunnel connects to a loopback socket.

In the local admin browser, type `/access` in Ask. Issue a **Revocable password** for repeated
access, or a **One-time code** that expires after five minutes. Copy the credential when issued;
the app only stores a digest. Revoking an entry also disables any session redeemed from it.

- For a remote browser viewing the app over HTTPS, enter the password or code at the access
  prompt (the username is arbitrary). A redeemed code creates an eight-hour browser session.
- For an agent, keep the existing `Authorization: Bearer <agent-key>`. Send the access password
  in `X-Regardless-Access`. To use a one-time code instead, make a `GET /agentAccessExchange`
  with the agent key and the code in `X-Regardless-Access`. Save the returned `session` and send
  that value in `X-Regardless-Access` for the next eight hours. The grant never changes the
  agent’s underlying permissions.

Run the app and gateway in the same Compose deployment so they share the grant volume.
When running both directly on the host, launch from the same checkout directory (the default
store is `data/remote-access`) or give both the same absolute `REGARDLESS_REMOTE_ACCESS_DIR`.
