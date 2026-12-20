# Weather icon studio

Open `/icons.html` or follow the icon link in the dashboard's sources. **Weather** sets the example inputs; **Style** controls palette, shading, background, line weight, accent, wind markers, and export size. **Use on dashboard** saves only visual style to this browser. It never substitutes the studio's weather inputs for the forecast. Copy and download produce standalone SVG with no script or remote assets.

## One renderer

```js
import { weatherIcon } from "./weather-icon.js";

const svg = weatherIcon({
  condition: "heavyRain",
  daylight: "day",
  cloudPercent: 82,
  precipitationMm: 6.2,
  precipitationProbability: 25,
  windKmh: 27,
  gustKmh: 46,
  windFromDegrees: 315,
}, "metric", {palette: "alpine", texture: "shaded", background: "round", size: 128});
```

- **Wind:** Speed thickens trails; gusts are shown separately. The compass arrow points downwind, so a wind *from* NW points southeast. The Wind speed view also shows source bearings and the highest reported gust for the chosen hour. The accessible label includes direction, sustained speed, and gusts when the provider supplies them.
- **Precipitation:** Amount controls drop length and spacing; chance controls the width of the band, not the size or density of the drops. The diagram shows a supplied chance of *any* precipitation, not necessarily the chance of the depicted type. Hollow marks indicate a supplied chance without a declared precipitation type or positive amount. An unknown chance is unscaled and has no percentage label. A known 0% draws no drops.
- **Hazards:** Optional explicit tornado, flood, flash flood, damaging wind, winter storm, tropical cyclone, wildfire, smoke and dust marks. `hazardOnly` renders the symbol by itself. An explicitly supplied `hazardProbability` can add a separate bar. The studio examples are not warnings, and no hazard or hazard probability is inferred from a normal weather forecast.
- **Air quality:** The optional `airQualityIndex` adds a US AQI ring and accessible value. The dashboard shows it separately from weather-model icons because it comes from CAMS, not those models.

Cloud and precipitation quantities come from the same model and lead as the chosen sample. Missing model fields stay missing. The studio can also override precipitation type, sky light, visibility and lightning for explicitly constructed examples.
