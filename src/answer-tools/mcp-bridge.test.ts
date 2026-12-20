import { afterAll, describe, expect, it, vi } from "vitest";
import { Database } from "../storage/database.js";
import { handleMcpRequest } from "./mcp-bridge.js";

const db = new Database("postgres://not-used@127.0.0.1:1/not_used");
const init = { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } };
const msg = (method: string, params?: unknown, id: string | number = 1) => ({ jsonrpc: "2.0", id, method, params });
afterAll(() => db.close());
describe("read/draft-only MCP handshake bridge", () => {
  it("negotiates supported legacy revisions and acknowledges initialization with no body", async () => {
    expect(await handleMcpRequest(db, msg("initialize", init, "hello"))).toMatchObject({
      status: 200,
      body: {
        jsonrpc: "2.0",
        id: "hello",
        result: { protocolVersion: "2025-11-25", capabilities: { tools: { listChanged: false } } },
      },
    });
    expect(await handleMcpRequest(db, msg("initialize", { ...init, protocolVersion: "2025-06-18" }))).toMatchObject({
      body: { result: { protocolVersion: "2025-06-18" } },
    });
    expect(await handleMcpRequest(db, msg("initialize", { ...init, protocolVersion: "2027-01-01" }))).toMatchObject({
      body: { result: { protocolVersion: "2025-11-25" } },
    });
    expect(await handleMcpRequest(db, { jsonrpc: "2.0", method: "notifications/initialized" }, "2025-11-25")).toEqual({ status: 202 });
    expect(await handleMcpRequest(db, msg("ping"))).toEqual({ status: 200, body: { jsonrpc: "2.0", id: 1, result: {} } });
  });
  it("gives connected chat agents the Regardless phrase without asking them to rewrite input", async () => {
    expect(await handleMcpRequest(db, msg("initialize", init))).toMatchObject({
      body: {
        result: {
          instructions: expect.stringMatching(
            /“weather or not” where it fits naturally.*Don’t force it, or change quotes, data, tool inputs, or code/,
          ),
        },
      },
    });
  });
  it("rejects malformed or unsupported headers, invalid RPC framing, and batches", async () => {
    expect(await handleMcpRequest(db, msg("tools/list"), "2026-07-28")).toMatchObject({ status: 400, body: { error: { code: -32600 } } });
    expect(await handleMcpRequest(db, msg("tools/list"), ["2025-11-25", "2025-03-26"])).toMatchObject({ status: 400 });
    expect(await handleMcpRequest(db, [msg("tools/list")])).toMatchObject({ status: 400, body: { id: null, error: { code: -32600 } } });
    expect(await handleMcpRequest(db, { ...msg("tools/list"), id: null })).toMatchObject({ status: 400 });
    expect(await handleMcpRequest(db, msg("notifications/initialized"))).toMatchObject({ status: 200, body: { error: { code: -32601 } } });
    expect(await handleMcpRequest(db, { jsonrpc: "2.0", method: "tools/call" })).toMatchObject({ status: 400 });
    expect(await handleMcpRequest(db, msg("tools/call", []))).toMatchObject({ status: 200, body: { error: { code: -32602 } } });
  });
  it("shows only enabled tools and cannot call unavailable names or RPC methods", async () => {
    const execute = vi.fn();
    const options = { allowTool: (name: string) => name === "search_aurora", execute };
    const reply = await handleMcpRequest(db, msg("tools/list"), undefined, options);
    expect(reply).toMatchObject({
      status: 200,
      body: { result: { tools: [{ name: "search_aurora", annotations: { readOnlyHint: true } }] } },
    });
    expect(await handleMcpRequest(db, msg("tools/call", { name: "search_trails" }), undefined, options)).toMatchObject({
      body: { error: { code: -32602, message: "Unknown or unavailable tool." } },
    });
    expect(await handleMcpRequest(db, msg("tools/call", { name: "savePersonalWeather" }), undefined, options)).toMatchObject({
      body: { error: { code: -32602, message: "Unknown or unavailable tool." } },
    });
    expect(await handleMcpRequest(db, msg("resources/read"), undefined, options)).toMatchObject({ body: { error: { code: -32601 } } });
    expect(execute).not.toHaveBeenCalled();
  });
  it("invokes the domain draft validator without saving and reports tool-level errors", async () => {
    const draft = { latitude: 42, longitude: -120, timezone: "UTC", localTime: "2025-11-11T15:00", kind: "observation", notes: "fog" };
    const response = await handleMcpRequest(db, msg("tools/call", { name: "draft_weather_record", arguments: draft }), "2025-11-25");
    expect(response).toMatchObject({
      body: {
        result: { isError: false, structuredContent: { view: "weather-record-draft", data: { requiresConfirmation: true, draft } } },
      },
    });
    expect(
      await handleMcpRequest(db, msg("tools/call", { name: "draft_weather_record", arguments: { ...draft, latitude: 100 } })),
    ).toMatchObject({ body: { result: { isError: true, content: [{ type: "text", text: "Choose a valid location." }] } } });
  });
  it("falls back to text-only legacy calls, bounds large results, and hides internal details", async () => {
    const draft = { latitude: 42, longitude: -120, timezone: "UTC", localTime: "2025-11-11T15:00", kind: "observation", notes: "fog" };
    const request = msg("tools/call", { name: "draft_weather_record", arguments: draft });
    const result = await handleMcpRequest(db, request);
    expect(result).toMatchObject({ body: { result: { content: [{ type: "text" }], isError: false } } });
    expect(result).not.toHaveProperty("body.result.structuredContent");
    const execute = vi.fn().mockResolvedValue({ summary: "x".repeat(140 * 1024) });
    expect(await handleMcpRequest(db, request, "2025-11-25", { execute })).toMatchObject({
      body: {
        result: { isError: true, content: [{ type: "text", text: "Tool result exceeds the bridge limit." }] },
      },
    });
    execute.mockRejectedValue(new Error("private implementation detail"));
    const failure = await handleMcpRequest(db, request, undefined, { execute });
    expect(failure).toMatchObject({ body: { result: { isError: true } } });
    expect(JSON.stringify(failure)).not.toContain("private implementation detail");
  });
});
