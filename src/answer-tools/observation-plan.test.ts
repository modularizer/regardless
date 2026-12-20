import { afterEach, describe, expect, it, vi } from "vitest";
import { ObservationPlanError, planObservation } from "./observation-plan.js";
afterEach(() => vi.unstubAllEnvs());

describe("drafting a spoken weather observation", () => {
  it("keeps the exact transcript, explicit temperature, activity and layer changes", async () => {
    const question =
      "I was hiking. I wore a shirt. I kept my fleece on. I took off my vest. I added a shell. I felt just right at 41 degrees Fahrenheit.";
    expect(await planObservation({ question })).toEqual({
      parser: "local",
      draft: {
        notes: question,
        activity: "hiking",
        clothing: "a shirt",
        layersKeptOn: "my fleece",
        layersTakenOff: "my vest",
        layersAdded: "a shell",
        comfort: "just-right",
        measurements: { temperatureC: 5 },
      },
    });
  });
  it("does not guess a unit or a timestamp, or turn negated clothing into a layer", async () => {
    const question = "I didn’t put on mittens. It was maybe 40 and I didn't feel cold.";
    expect(await planObservation({ question })).toEqual({ parser: "local", draft: { notes: question } });
    await expect(planObservation({ question: " " })).rejects.toBeInstanceOf(ObservationPlanError);
  });
  it("routes transcript only with explicit permission and validates grounded excerpts", async () => {
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-only-key");
    const question = "My cardigan worked well while birdwatching.";
    const mock = () =>
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          status: "completed",
          output: [
            {
              type: "message",
              role: "assistant",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({
                    activity: "birdwatching",
                    clothing: "cardigan",
                    layersKeptOn: null,
                    layersTakenOff: null,
                    layersAdded: null,
                  }),
                },
              ],
            },
          ],
        }),
      );
    const blocked = mock();
    expect(await planObservation({ question, latitude: 40, longitude: 111 }, blocked)).toMatchObject({
      parser: "local",
      draft: { notes: question },
    });
    expect(blocked).not.toHaveBeenCalled();
    const used = mock();
    expect(await planObservation({ question, allowCloud: true, latitude: 40, longitude: 111 }, used)).toEqual({
      parser: "model",
      draft: { notes: question, activity: "birdwatching", clothing: "cardigan" },
    });
    const body = JSON.parse(String(used.mock.calls[0]?.[1]?.body)) as { input: string };
    expect(JSON.parse(body.input)).toEqual({ question });
  });
  it("falls back to original notes if the optional model introduces an invented garment", async () => {
    vi.stubEnv("REGARDLESS_SEARCH_OPENAI_KEY", "test-only-key");
    const question = "It was breezy.";
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  activity: null,
                  clothing: "space suit",
                  layersKeptOn: null,
                  layersTakenOff: null,
                  layersAdded: null,
                }),
              },
            ],
          },
        ],
      }),
    );
    expect(await planObservation({ question, allowCloud: true }, fetch)).toMatchObject({
      parser: "local",
      draft: { notes: question },
      notice: expect.any(String),
    });
  });
});

it("retains a multiline typed observation", async () => {
  const question = "I was hiking. I wore fleece.\nFelt just right. It was 40 degrees Fahrenheit.";
  const result = await planObservation({ question });
  expect(result.draft.notes).toBe(question);
  expect(result.draft.measurements?.temperatureC).toBe(4.4);
});

it("keeps explicitly reported feels-like temperature distinct from actual air temperature", async () => {
  expect((await planObservation({ question: "It felt like 14 F." })).draft.measurements).toEqual({ apparentTemperatureC: -10 });
  expect((await planObservation({ question: "Air temperature was 8 C, but it felt like 0 C." })).draft.measurements).toEqual({
    temperatureC: 8,
    apparentTemperatureC: 0,
  });
  expect((await planObservation({ question: "It never felt like 100 F." })).draft.measurements).toBeUndefined();
});
