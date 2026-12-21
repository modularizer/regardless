/** Host bridge protocol fixtures: no installed CLI or credentials are used. */
import { expect, it, vi } from "vitest";
import { bridgeHostPrograms, runHostConversation } from "./host-claude-bridge.js";

const connection = { url: "http://127.0.0.1:12345", authorization: "Bearer fixture" };
it("ignores malformed catalog rows while retaining exact host model IDs", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        status: "ready",
        models: [null, 42, { model: {}, label: "bad" }, { model: "sonnet", label: "Sonnet" }],
      }),
    )
    .mockResolvedValueOnce(Response.json({}));
  const result = await bridgeHostPrograms(fetcher, connection);
  expect(result?.models).toEqual([{ id: "host-claude-code:sonnet", label: "Sonnet", cloud: true }]);
});
it("reads progress and result events without a cancellation signal", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(
        [
          "null",
          JSON.stringify({ type: "progress", label: "Reading weather" }),
          JSON.stringify({ type: "result", status: "found", message: "Fixture result" }),
          "",
        ].join("\n"),
        { headers: { "content-type": "application/x-ndjson" } },
      ),
    );
  const progress = vi.fn();
  const result = await runHostConversation("host-claude-code:sonnet", {}, undefined, progress, fetcher, connection);
  expect(progress).toHaveBeenCalledWith({ label: "Reading weather" });
  expect(result).toEqual({ status: "found", message: "Fixture result" });
  expect(fetcher.mock.calls[0]?.[1]?.signal).toBeNull();
});
