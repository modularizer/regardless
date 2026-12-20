import { expect, it } from "vitest";
import { viewMode } from "./ask-views.js";

it("routes the forecast conversation scenarios without a form", () => {
  const date = "2026-12-16";
  for (const [question, mode] of [
    ["What is happening now and what did forecasts say for this hour?", "forecast-now"],
    ["What does it feel like right now?", "forecast-now"],
    ["I wore a coat and my wife wore a fleece.", "draft"],
    ["It felt like 5 Fahrenheit.", "draft"],
    ["Record that it feels like 5 Fahrenheit outside", "draft"],
    ["How have forecasts for the next seven days evolved?", "forecast-week"],
    ["How do forecast sources differ this week?", "forecast-sources"],
    ["Notify me if tomorrow’s 3 PM forecast changes by five degrees Fahrenheit", "forecast-watch"],
    ["Show forecast change notifications", "forecast-notices"],
    ["What's the forecast tomorrow?", "forecast"],
  ])
    expect(viewMode(question, date), question).toBe(mode);
});
