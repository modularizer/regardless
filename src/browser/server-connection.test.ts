/** In-page connection uses the shared sync port and makes downloads visible without a reload. */
import { afterEach, expect, it, vi } from "vitest";
import { browserWeatherSync } from "../sync/browser-sync.js";
import { syncServerConnection } from "./server-connection.js";
vi.mock("../sync/browser-sync.js", async (original) => ({
  ...(await original<typeof import("../sync/browser-sync.js")>()),
  browserWeatherSync: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const connection = { server: "https://sync.example", token: "x".repeat(43), mode: "both", kind: "weather" };
it("syncs in place and announces new archive data without storing the credential", async () => {
  vi.mocked(browserWeatherSync).mockResolvedValue({
    uploaded: { inserted: 0, existing: 2 },
    downloaded: { inserted: 3, existing: 1 },
  });
  const setItem = vi.fn(),
    dispatch = vi.fn();
  vi.stubGlobal("localStorage", { setItem });
  vi.stubGlobal("dispatchEvent", dispatch);
  const result = await syncServerConnection(connection);
  expect(result.summary).toBe("3 weather captures synced.");
  expect(browserWeatherSync).toHaveBeenCalledWith(connection.server, connection.token, "both");
  expect(setItem).toHaveBeenCalledExactlyOnceWith("regardless-weather-sync-origin:v1", connection.server);
  expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ type: "regardless:weather-synced", detail: { origin: connection.server } });
});
it("rejects invalid tokens and missing private profile scopes before transferring", async () => {
  await expect(syncServerConnection({ ...connection, token: "bad" })).rejects.toThrow("valid server");
  await expect(syncServerConnection({ ...connection, kind: "personal" })).rejects.toThrow("paired profile");
  expect(browserWeatherSync).not.toHaveBeenCalled();
});
