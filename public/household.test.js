import { afterEach, expect, it, vi } from "vitest";

const second = "a51166ba-4801-4ced-8a5c-7c44f067a511";
const storage = (value) => ({ getItem: vi.fn(() => value), setItem: vi.fn() });
async function load({ tab = null, last = null } = {}) {
  vi.resetModules();
  vi.stubGlobal("window", { sessionStorage: storage(tab), localStorage: storage(last) });
  vi.stubGlobal("location", new URL("https://regardless.example/ask.html"));
  vi.stubGlobal("fetch", vi.fn());
  return import("./household.js");
}

afterEach(() => vi.unstubAllGlobals());
it("pins selection per tab and sends a fixed profile header without dropping other headers", async () => {
  const { activeProfile, profileFetch } = await load({ tab: second, last: "self-hosted" });
  expect(activeProfile()).toBe(second);
  profileFetch("/myWardrobe", { headers: { Accept: "application/json", "X-Regardless-Profile": "self-hosted" } });
  const [[url, { headers }]] = fetch.mock.calls;
  expect(url).toBe("/myWardrobe");
  expect(headers.get("Accept")).toBe("application/json");
  expect(headers.get("X-Regardless-Profile")).toBe(second);
  expect(window.sessionStorage.setItem).toHaveBeenCalledWith("regardless.household.active.v1", second);
});
it("does not transmit profile identifiers to another host", async () => {
  const { personalMedia, profileFetch } = await load({ tab: "broken", last: second });
  expect(personalMedia("/sportsPhoto/uuid?size=small")).toBe("/sportsPhoto/uuid?size=small&profile=" + second);
  expect(() => profileFetch("https://other.example/getPersonalWeather")).toThrow("stay on this site");
  expect(() => personalMedia("//other.example/sportsPhoto/x")).toThrow("stay on this site");
  expect(fetch).not.toHaveBeenCalled();
});
