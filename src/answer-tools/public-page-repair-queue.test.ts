import { describe, expect, it, vi } from "vitest";
import { availableForRepair } from "./public-page-repair-queue.js";
vi.mock("../agent-sources/jobs.js", () => ({ queue: vi.fn() }));

describe("repair eligibility", () => {
  it("recognizes a regular page with a changed layout", () => {
    expect(availableForRepair("<html><title>City weather forecast</title><main>Forecast</main></html>")).toBe(true);
  });
  it.each([
    "<title>Weather forecast denied</title>",
    "<title>Weather forecast</title><form id='challenge-form'></form>",
    "<title>Weather forecast</title><h1>Verify you are human</h1>",
    "<title>Weather forecast</title><iframe title='captcha challenge'></iframe>",
  ])("does not send challenge or denial pages to Claude: %s", (html) => {
    expect(availableForRepair(html)).toBe(false);
  });
});
