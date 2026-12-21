/** Connecting authenticates in place; archive transfers never choose another document. */
import { expect, test, vi } from "vitest";
import { connectInPlace } from "./server-connection.js";

const token = "x".repeat(43);
test("connects immediately after OTP and starts sync on the current page", async () => {
  const order = [];
  const pair = vi.fn(async (server, otp) => {
    expect([server, otp]).toEqual(["https://sync.example", "123456"]);
    order.push("paired");
    return token;
  });
  const sync = vi.fn(async (input) => {
    order.push("sync");
    expect(input.token).toBe(token);
    return { summary: "Weather is up to date." };
  });
  const connected = vi.fn(() => order.push("connected"));
  const result = await connectInPlace({ server: "https://sync.example", otp: "123456" }, { pair, sync, connected });
  expect(order).toEqual(["paired", "connected", "sync"]);
  expect(result.summary).toBe("Weather is up to date.");
});
test("does not connect or start sync when authentication fails", async () => {
  const connected = vi.fn(),
    sync = vi.fn();
  await expect(
    connectInPlace(
      { server: "https://sync.example", otp: "000000" },
      {
        pair: async () => {
          throw new Error("Invalid code");
        },
        connected,
        sync,
      },
    ),
  ).rejects.toThrow("Invalid code");
  expect(connected).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
});

test("uses the browser runtime's authenticated local action boundary", async () => {
  const previousFetch = globalThis.fetch;
  const previousDocument = globalThis.document;
  const fetcher = vi.fn(async () => Response.json({ summary: "Saved weather is up to date." }));
  globalThis.fetch = fetcher;
  globalThis.document = { baseURI: "https://weather.example/" };
  try {
    await connectInPlace({ server: "https://sync.example", otp: "123456" }, { pair: async () => token });
    expect(fetcher.mock.calls[0][1].headers["x-regardless-local"]).toBe("1");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
