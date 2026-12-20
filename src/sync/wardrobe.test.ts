import { describe, expect, it } from "vitest";
import { copyWardrobe, decideWardrobe, decodeWardrobe, wardrobeDigest, wardrobePhotoBytes } from "./wardrobe.js";
import { parseWardrobeItem } from "../personal-weather/wardrobe-domain.js";

const item = parseWardrobeItem({ id: "aa4ce06f-5ec2-4427-8c1d-660adc74c128", label: "Orange test vest", garment: "vest" });
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII="), c => c.charCodeAt(0));
describe("wardrobe sync decisions", () => {
  it("round-trips the photo and gives a reproducible version digest", async () => {
    const copy = copyWardrobe(item, { mime: "image/png", bytes: png });
    expect(wardrobePhotoBytes(copy.photo!).bytes).toEqual(png);
    expect(await wardrobeDigest(decodeWardrobe(JSON.parse(JSON.stringify(copy))))).toEqual(await wardrobeDigest(copy));
    expect(await wardrobeDigest(copyWardrobe(item))).not.toEqual(await wardrobeDigest(copy));
    expect(() => decodeWardrobe({ ...copy, photo: { ...copy.photo, mime: "image/jpeg" } })).toThrow();
    expect(() => decodeWardrobe({ ...copy, item: { ...item, owner: "someone else" } })).toThrow();
  });
  it("merges one-sided edits but never clobbers divergent, archived, or deleted data", () => {
    expect(decideWardrobe(null, "x", null, false, true, false)).toBe("inserted");
    expect(decideWardrobe(null, "x", null, true, true, false)).toBe("conflict");
    expect(decideWardrobe("base", "x", "base", false, true, true)).toBe("updated");
    expect(decideWardrobe("base", "base", "x", false, true, true)).toBe("retained");
    expect(decideWardrobe("base", "x", "y", false, true, true)).toBe("conflict");
    expect(decideWardrobe("base", "x", "base", false, false, true)).toBe("conflict");
    expect(decideWardrobe(null, "x", "x", false, true, true)).toBe("exists");
    expect(decideWardrobe(null, "x", "y", false, true, true)).toBe("conflict");
  });
});
