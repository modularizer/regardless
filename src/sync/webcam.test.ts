import { describe, expect, it } from "vitest";
import { decodeWebcamCopy, planWebcamMerge, webcamDigest, webcamBytes, type WebcamCopy } from "./webcam.js";
import { captureSlotMs } from "../webcams/capture-domain.js";
const acquiredAt = "2026-12-17T18:00:00.000Z", recordedAt = "2026-12-17T18:01:00.000Z";
const now = Date.parse("2026-12-17T19:00:00.000Z");
const image = { mime: "image/png" as const, base64: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8Dw//9/AAv7A/3dF29HAAAAAElFTkSuQmCC" };
async function value() {
  const digest = await webcamDigest(webcamBytes(image));
  return { version:1, image, frame: {
    id:"d64da247-589c-4eea-952e-08120f110a89",camera:"ridge",label:"Ridge",credit:"Local",
    latitude:44,longitude:-121,acquiredAt,slot:Math.floor(Date.parse(acquiredAt)/captureSlotMs),sha256:digest,
    width:2,height:1,sourceKind:"file",
  },analyses:[{captureId:"d64da247-589c-4eea-952e-08120f110a89",sha256:digest,classifier:"ocr",version:"v1",
    method:"deterministic",recordedAt,measurements:[{rawText:"Temperature: 50 F",value:100,unit:"C"}]}]};
}
describe("webcam archive synchronization", () => {
  it("verifies original bytes and recalculates the instrument reading from exact text",async () => {
    const raw=await value();
    const decoded=await decodeWebcamCopy(raw,now);
    expect(decoded.analyses[0]?.measurements?.[0]?.value).toBe(10);
    expect(decoded.image).toEqual(image);
    await expect(decodeWebcamCopy({...raw,frame:{...raw.frame,sha256:"0".repeat(64)}},now)).rejects.toThrow();
    await expect(decodeWebcamCopy({...raw,analyses:[{...raw.analyses[0],method:"agent"}]},now)).rejects.toThrow();
    await expect(decodeWebcamCopy({...raw,frame:{...raw.frame,slot:raw.frame.slot + 1}},now)).rejects.toThrow();
  });
  it("never overwrites a different frame or recorded evidence and can add missing analysis",async () => {
    const decoded:WebcamCopy=await decodeWebcamCopy(await value(),now);
    expect(planWebcamMerge(null,decoded,true).result).toBe("conflict");
    expect(planWebcamMerge(null,decoded,false).result).toBe("inserted");
    expect(planWebcamMerge(decoded,decoded,true).result).toBe("exists");
    expect(planWebcamMerge({...decoded,analyses:[]},decoded,true).result).toBe("updated");
    expect(planWebcamMerge({...decoded,analyses:decoded.analyses.map(x=>({...x,notes:"Different"}))},decoded,true).result).toBe("conflict");
  });
});
