import { afterEach, expect, it, vi } from "vitest";
import { maxGarmentPhotoBytes, planGarmentPhoto } from "./garment-photo-plan.js";

const photo = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13);
const approved = { allowCloud: true, photo, mimeType: "image/png" } as const;
const modelResponse = (draft: object) =>
  Response.json({
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        content: [
          {
            type: "output_text",
            text: JSON.stringify({ garment: "custom", color: null, accentColor: null, pattern: null, cut: null, ...draft }),
          },
        ],
      },
    ],
  });
afterEach(() => vi.unstubAllEnvs());

it("never sends without opt-in, a configured key and valid bounded image data", async () => {
  const transport = vi.fn<typeof fetch>();
  vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "");
  await expect(planGarmentPhoto(approved, transport)).rejects.toMatchObject({ status: 503 });
  vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "mock-key");
  await expect(planGarmentPhoto({ ...approved, allowCloud: false }, transport)).rejects.toMatchObject({ status: 403 });
  await expect(planGarmentPhoto({ ...approved, mimeType: "image/jpeg" }, transport)).rejects.toMatchObject({ status: 400 });
  await expect(planGarmentPhoto({ ...approved, photo: new Uint8Array(maxGarmentPhotoBytes + 1) }, transport)).rejects.toMatchObject({
    status: 400,
  });
  expect(transport).not.toHaveBeenCalled();
});

it("sends only one photo to the fixed opt-in model endpoint and returns editable design fields", async () => {
  vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "mock-key");
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValue(modelResponse({ garment: "base", color: "#A13200", pattern: "stripes", cut: "short-sleeve" }));
  expect(await planGarmentPhoto(approved, transport)).toEqual({
    design: { garment: "base", color: "#a13200", pattern: "stripes", cut: "short-sleeve" },
  });
  expect(transport).toHaveBeenCalledOnce();
  const [url, init] = transport.mock.calls[0]!;
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(init?.redirect).toBe("error");
  const body = JSON.parse(String(init?.body)) as { input: unknown; tools?: unknown };
  expect(body).toMatchObject({
    model: "gpt-6.3-astra",
    store: false,
    max_output_tokens: 1000,
    text: { format: { type: "json_schema", strict: true } },
  });
  expect(body.input).toEqual([
    {
      role: "user",
      content: [{ type: "input_image", detail: "high", image_url: "data:image/png;base64," + Buffer.from(photo).toString("base64") }],
    },
  ]);
  expect(body.tools).toBeUndefined();
});

it("handles uncertain photos as custom and rejects unexpected or malformed output", async () => {
  vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "mock-key");
  const result = (draft: object) => planGarmentPhoto(approved, vi.fn<typeof fetch>().mockResolvedValue(modelResponse(draft)));
  expect(await result({})).toEqual({ design: { garment: "custom" } });
  await expect(result({ garment: "custom", script: "untrusted" })).rejects.toMatchObject({ status: 502 });
  await expect(result({ color: "url(fake)" })).rejects.toMatchObject({ status: 502 });
});
