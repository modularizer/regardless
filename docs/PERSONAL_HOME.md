# Personal Home

Home is the idle screen in Ask. Each profile gets a separate layout saved in PostgreSQL. The pencil opens a compact editor for the widget and shortcut order. Bookmark an answered question with the bookmark icon; opening it prefills Ask without running it. The record-weather shortcut opens the local observation draft but does not submit it.

Widgets run predefined, read-only queries for the selected location: recent measured conditions, seven-day forecast highs with their model named, the calibrated forecast panel, or forecast-change notices. A widget without data says so. Home does not invent readings or run arbitrary scripts, requests, or code when it opens.

## Agents change the interface through data

- `get_home_layout` reads the profile's saved Home and revision.
- Pair the browser to that profile with Ask → Tools → Connect an agent. Provide the board ID and agent key to the trusted agent along with its own gateway credential. Only an actively paired browser's profile can be edited.
- `update_home_layout` accepts the full typed layout and its current revision. Reorder or turn on widgets, arrange shortcut buttons, and add supported in-app bookmarks. Stale revisions fail instead of overwriting a person's newer edits. The paired browser refreshes its Home when changes arrive.
- `upload_home_asset` accepts base64-encoded PNG, JPEG, SVG, or GIF, up to 39,000 bytes before encoding. Reference the returned ID in the layout's `images` object, keyed by widget or shortcut ID. Images are private to the profile. SVGs support simple geometry only, with no events, styles, external resources, script, or embedded content. GIF dimensions, frame count, and decoded frame size are bounded. Reduced-motion mode shows the built-in icons instead of uploaded art.
- Example layout: `{"version":1,"revision":0,"widgets":["forecast-week","forecast-notices"],"shortcuts":["journal"],"bookmarks":[{"id":"trail-notes","label":"Trail reports","path":"/sports.html"}]}`. To attach art, add `"images":{"journal":"<asset UUID>"}`. Use the actual revision and a previously uploaded ID owned by the same profile.

These tools work over MCP and the authenticated JSON API. The only new writes are layout preferences and artwork for the paired profile. Live board composition is a separate feature; neither pathway edits source code or grants terminal access. Apply the `0001_initial.sql` baseline before saving Home.
