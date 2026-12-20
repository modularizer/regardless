import { expect, it } from "vitest";
import { groomingConfigs, publicGroomingSource } from "./grooming-connector.js";
const base = {
  id: "friendly-club",
  label: "Friendly Club",
  area: "North range",
  feedUrl: "https://groom.example.com/events.json",
  publicUrl: "https://groom.example.com/trails",
  permissionConfirmed: true,
  tokenEnv: "REGARDLESS_GROOMING_TOKEN_CLUB",
};
it("only exposes attribution, never the intake URL or secret name", () => {
  const source = groomingConfigs([base])[0]!;
  expect(publicGroomingSource(source)).toEqual({ id: base.id, label: base.label, area: base.area, publicUrl: base.publicUrl });
  expect(source.feedUrl.href).toBe(base.feedUrl);
});
it("requires owner-confirmed collection rights and avoids unapproved Nordic Pulse intake", () => {
  expect(() => groomingConfigs([{ ...base, permissionConfirmed: false }])).toThrow("permits collection");
  expect(() => groomingConfigs([{ ...base, feedUrl: "https://api.nordic-pulse.com/feed" }])).toThrow("separate approval");
  expect(() => groomingConfigs([{ ...base, feedUrl: "https://127.0.0.1/feed" }])).toThrow("direct public HTTPS");
  expect(() => groomingConfigs([{ ...base, tokenEnv: "DATABASE_URL" }])).toThrow("separate");
  expect(() => groomingConfigs([base, base])).toThrow("unique");
});
