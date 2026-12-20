# Record outfits from a trusted chat bot

The headless outfit endpoint reuses the app’s local sentence interpreter and atomic household save. No browser UI is required. This is a provider-neutral HTTP contract; it has not been connected to Muse or another hosted bot. Regular MCP tools and the general gateway token cannot save these drafts.

## Opt in

Set the same values on the app and the local agent gateway. Keep the gateway behind trusted HTTPS for any remote clients, and keep the full app on loopback:

- `REGARDLESS_OUTFIT_BOT_TOKEN`: a new randomly generated 32–128 character URL-safe secret, distinct from `REGARDLESS_AGENT_TOKEN`.
- `REGARDLESS_OUTFIT_BOT_PROFILE`: the speaker’s registered profile ID (`self-hosted` for the primary profile).
- `REGARDLESS_OUTFIT_BOT_ALLOWED_PROFILES`: optional comma-separated registered profile IDs, **including the speaker**. The default only permits the speaker. Grant other people’s profiles explicitly when desired; never install this token for an untrusted bot.

The operator is trusting the bot to show or speak the full summary and relay approval. A transcript sent by a bot is not proof of who spoke, and a holder of the token could fabricate confirmation. Do not give this token to a general-purpose tool or a model; inject it in a trusted connector after its own chat identity and consent checks. Remove the token on both processes and restart to revoke. This route grants only outfit observations; it does not grant reads of existing logs or profiles, arbitrary writes, or MCP access.

For a private Cloudflare Access deployment, add exactly `/botOutfits` to the gateway’s allowlisted tunnel path, under the trusted service identity. Never expose a dashboard route wildcard. Do not put tokens in URLs, logs, model prompts or copy-pasted chat.

## Conversation

POST to `/botOutfits` with `Authorization: Bearer …` and `Content-Type: application/json`:

```json
{
  "action": "stage",
  "sentence": "I wore a fleece and my wife wore a blue rain shell",
  "location": {
    "latitude": 44.05,
    "longitude": -121.3,
    "timezone": "America/New_York",
    "localTime": "2025-12-01T15:00",
    "placeLabel": "Example City"
  }
}
```

Ask the user for missing place or time context; do not invent it. The response includes an exact draft ID, a human-readable summary, expiry, and the confirmation phrase. Read the full summary aloud or show it in the chat, and wait for a new explicit reply. To correct an outfit, send the full corrected sentence and location with `action: "revise"` and the old `draftId`; successful revision invalidates the previous ID and requires a fresh readback. Use `action: "review"` with the draft ID to repeat it or `action: "discard"` to cancel.

When the person says **“save these outfits”** after hearing or reading the current version, send `{"action":"confirm","draftId":"…","confirmation":"save these outfits"}`. Confirming saves every reviewed entry or none. Retrying that exact confirmation while the draft is valid returns the same saved receipt. Drafts expire after five minutes and are deliberately not recoverable across restarts; confirmed observations remain archived. Reshow the draft and ask again if the service restarted before confirmation. No bot should restage a possibly saved draft automatically after a lost reply.
