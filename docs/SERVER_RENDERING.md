# Server-rendered components

Trusted agents can use `GET /agentVisual` or `POST /agentVisual` without a browser. Responses are standalone SVG, PNG, GIF or MP4 bytes. An agent can ask for a single component, a new full view, the existing live board or one indexed block from that board. An isolated component has no surrounding board title, page, controls or navigation. Weather illustrations can animate in GIF/MP4; data-only cards remain still.

## Render URL

Use `URLSearchParams` (or an equivalent URL encoder) to construct the URL:

```js
const params = new URLSearchParams({
  format: "png",
  width: "560",
  theme: "glacier",
  component: "series",
  props: JSON.stringify({
    heading: "Morning temperature",
    unit: "°C",
    points: [{label:"6 AM", value:-2}, {label:"8 AM", value:0}, {label:"10 AM", value:5}]
  })
});
const url = "/agentVisual?" + params;
```

| Target | Query options |
| --- | --- |
| Standalone component | `component=text\|metrics\|list\|series\|report\|weather\|forecast-comparison\|condition-timeline` and `props` as a JSON object, omitting the block's `type` |
| Full composed view | `view` as a JSON object containing `title`, optional `summary`, and `blocks` in display order |
| Existing live board | `boardId` (opaque board ID), optionally `block=0` for the first component or `source=board` to request the whole board explicitly |
| Original weather illustration | `condition`, optional `isDay=true\|false`, `title`, `detail` |

Format defaults to SVG for GET. Use `width` from 320 to 960 pixels (even for MP4); height follows the component or view. Optional `theme` can be a preset or a JSON object with `preset` and `accent`; for a preset you can alternatively set `accent` separately. Example: `/agentVisual?condition=rain&isDay=false&width=480&format=gif&theme=water`. Use one target at a time. Rendered report cards are previews rather than forms; dense lists and long labels are capped or abbreviated. Ask for fewer components or SVG/PNG if a tall combined view exceeds the animated frame budget.

GET and POST use the same component validators. For POST, send `{"visual":{"format":"png","width":560,"component":{"type":"series","heading":"…","points":[{"label":"…","value":0}]}}}`. For a whole view use `visual.view`; to render an existing paired board pass its `boardId` alongside `visual.fromBoard` with an optional zero-based `blockIndex`.

## Access and privacy

Use the existing authenticated agent gateway or, on loopback, an active pairing key. Existing board content always requires the matching agent key in the `X-Regardless-Board-Key` header, even if the caller has a gateway token. Never put tokens in the URL. For private display values prefer POST or an authenticated board reference, since URL values can enter client or reverse-proxy logs. Results are not cached. The gateway only accepts GET query strings for the exact rendering path.

Recipes contain data, not HTML, CSS, scripts, file paths or remote asset URLs. Width, URL length, chart data, render concurrency and encoded size are bounded. For longer recipes, use POST. No data is fetched from an arbitrary URL supplied in a request. This endpoint composes the supplied data or the current paired board snapshot; it does not screenshot arbitrary pages.

Browse actual fixed sample renders, copy reusable recipes, and discover props at `/component-library.html` or `GET /componentCatalog`. The catalog's public previews take a sample ID, fixed width, and preset, never custom data. For actual data use authenticated rendering or the paired board.
