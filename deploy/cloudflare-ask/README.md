# Optional Cloudflare Workers AI adapter

Regardless still runs as a static app if this adapter is not configured.
The adapter uses a fixed `@cf/openai/gpt-oss-20b` Workers AI binding instead of
a browser API key. It only accepts Regardless's weather-card and read-only
weather-workflow requests. It does not serve files, execute tools, edit pages,
or proxy arbitrary model requests. The app still executes its own weather
queries and validates the model's response.

## Private setup

1. Use your existing Cloudflare Workers **Free** account. Do not add a paid plan
   for this setup. Choose a private preview hostname for Regardless and put the
   whole hostname, including the AI route, behind a Cloudflare Access policy
   for intended testers. Keep workers.dev and Worker Preview URLs disabled.
2. Set `ALLOWED_ORIGIN` to the application's exact HTTPS origin (no slash) in the
   Wrangler config or deploy variables. Attach only
   `<private-preview-hostname>/api/ask/cloudflare` to this Worker; do not
   replace the app's existing static routes. This checked-in config has no route
   and an empty allowlist, so it does not expose anything by default.
3. In the repository root, run `node --test deploy/cloudflare-ask/worker.test.mjs`
   and then `npx wrangler deploy --dry-run --config deploy/cloudflare-ask/wrangler.toml`.
   After configuring the private route, use the same deploy command without
   `--dry-run` from an already authenticated account or CI with Workers
   deployment permissions. No provider token is needed in browser code.
4. Configure the app to use the resulting same-origin `/api/ask/cloudflare`
   endpoint. Verify an authenticated browser can read its readiness response
   and then complete a forecast or observation query end to end.

The Origin allowlist is **not authentication**. It restricts browser CORS; it does
not identify a caller. Do not expose a public anonymous endpoint on this basis.
The app does not add a per-minute cap to the private Worker by default.
If the operator explicitly configures a rate-limit binding, the Worker
labels that as its own limit, not an upstream quota.
Keep the account on the Free plan so inference returns a limit error when the
[free allocation](https://developers.cloudflare.com/workers-ai/platform/pricing/)
is exhausted. Do not log request content or put tokens in the repository.
Weather questions and the evidence needed to plan an answer are sent to
Cloudflare; see the [model documentation](https://developers.cloudflare.com/workers-ai/models/gpt-oss-20b/).

## Contract

- `GET /api/ask/cloudflare` returns `{"available":true}` if the bindings and
  allowed origin are configured. It does not consume an inference call.
- `POST /api/ask/cloudflare` accepts `application/json` containing only
  `{name,input}` from `homeAskModelInput` or `homeAskWorkflowInput`.
  The model names in this envelope are actually plan identifiers:
  `weather_card_intent` and `weather_workflow_decision`.
  The Worker rebuilds instructions itself and returns `{output}` after
  validating the model's answer. No endpoint, schema, credentials, or
  model ID are accepted from the browser.
- Rejected decisions return `422`; unavailable inference returns `502`, and
  enforced rate limits return `429` with `Retry-After`.

The local tests use a mock AI binding and do not prove that a Cloudflare
account, private route, or the upstream model is live.
