/** Same-origin browser adapter for the existing profile/record form APIs. */
import { primaryProfileId } from "../storage/household-domain.js";
import { boundedBytes } from "../weather/provider-archive-port.js";
import { inspectImageDimensions, webcamMaxBytes } from "../webcams/image-dimensions.js";
import { WardrobeError } from "../personal-weather/wardrobe-domain.js";
import { checkGarmentRecipe, garmentPatterns, garmentTemplates, sleeveCuts } from "../personal-weather/garment-tools.js";
import { localPersonal } from "./personal-store.js";

const read = new Map<string, (owner: string, query: Record<string, string>) => Promise<unknown>>([
  ["garmentTemplates", async () => ({ templates: garmentTemplates, patterns: garmentPatterns, sleeveCuts })],
  ["householdProfiles", () => localPersonal.profiles()],
  ["myWardrobe", async (owner) => ({ items: await localPersonal.wardrobe(owner) })],
  ["customMetrics", (owner) => localPersonal.metrics(owner)],
  ["getPersonalWeather", (owner, query) => localPersonal.weather(owner, query)],
]);
const write = new Map<string, [number, (owner: string, body: unknown) => Promise<unknown>]>([
  ["checkGarmentRecipe", [200, async (_owner,input) => checkGarmentRecipe(input)]],
  ["saveHouseholdProfile", [201, (_owner, input) => localPersonal.saveProfile(input)]],
  ["saveHouseholdObservations", [201, (_owner, input) => localPersonal.saveHousehold(input)]],
  ["saveWardrobeItem", [201, (owner, input) => localPersonal.saveWardrobe(owner, input)]],
  ["removeWardrobeItem", [200, (owner, input) => localPersonal.removeWardrobe(owner, input)]],
  ["saveCustomMetric", [201, (owner, input) => localPersonal.saveMetric(owner, input)]],
  ["removeWardrobePhoto", [200, (owner, input) => localPersonal.saveWardrobePhoto(owner, (input && typeof input === "object" && "id" in input) ? input.id : null, null)]],
  ["savePersonalWeather", [201, (owner, input) => localPersonal.saveWeather(owner, input)]],
]);
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function handleBrowserPersonal(route: string, url: URL, request: Request): Promise<Response | undefined> {
  const get = read.get(route), post = write.get(route);
  const photo = /^wardrobePhoto\/([a-z0-9-]+)$/.exec(route);
  if (!get && !post && !photo && route !== "uploadWardrobePhoto") return undefined;
  const owner = request.headers.get("x-regardless-profile") ?? (photo ? url.searchParams.get("profile") : null) ?? primaryProfileId;
  try {
    request.signal.throwIfAborted();
    if (photo && request.method === "GET") {
      const content = await localPersonal.wardrobePhoto(owner, photo[1]);
      if (!content) return json({ error:"This wardrobe photo was not found." },404);
      return new Response(content,{ headers:{"Content-Type":content.type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"} });
    }
    if (route === "uploadWardrobePhoto" && request.method === "POST") {
      if (request.headers.get("x-regardless-local") !== "1") return json({ error:"Only the local dashboard can use this action." },403);
      let image: Blob;
      try {
        const declared = request.headers.get("content-type");
        if (!request.body || !declared) throw new Error("Missing image");
        const bytes = await boundedBytes(request.body, webcamMaxBytes);
        const { mime } = inspectImageDimensions(bytes,declared);
        image = new Blob([Uint8Array.from(bytes)],{type:mime});
      } catch { throw new WardrobeError("Use a valid JPEG or PNG up to 3 MiB and 8 megapixels."); }
      return json(await localPersonal.saveWardrobePhoto(owner,url.searchParams.get("id"),image),201);
    }
    if (get && request.method === "GET") return json(await get(owner, Object.fromEntries(url.searchParams)));
    if (post && request.method === "POST") {
      if (request.headers.get("x-regardless-local") !== "1") return json({ error: "Only the local dashboard can use this action." }, 403);
      if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
        return json({ error: "Expected JSON." }, 415);
      let data: unknown;
      try {
        if (!request.body) return json({ error: "A record is required." }, 400);
        data = JSON.parse(new TextDecoder().decode(await boundedBytes(request.body, 128_000)));
      } catch { return json({ error: "The local record is too large or is not valid JSON." }, 400); }
      request.signal.throwIfAborted();
      return json(await post[1](owner, data), post[0]);
    }
    return json({ error: "That method is not supported." }, 405);
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof Error && "status" in error && typeof error.status === "number" && error.status >= 400 && error.status <= 499)
      return json({ error: error.message }, error.status);
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      return json({ error: "Browser storage is full. Your record was not saved." }, 507);
    return json({ error: "The browser's personal archive could not be opened or written." }, 503);
  }
}
