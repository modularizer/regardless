/** Small static raster fixtures and safeguards for owner-provided webcam sources. */
import { describe, expect, it } from "vitest";
import { inspectImage, webcamMaxBytes } from "./images.js";
import { isPublicAddress, snapshotUrl } from "./source.js";

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7MsAAAAASUVORK5CYII=";
describe("webcam image intake", () => {
  it("stores original static PNG bytes, dimensions, type and stable checksum", () => {
    const bytes = Buffer.from(pixel, "base64");
    expect(inspectImage(bytes)).toMatchObject({
      mime: "image/png",
      bytes,
      width: 1,
      height: 1,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(inspectImage(bytes).sha256).toBe(inspectImage(bytes).sha256);
  });
  it("rejects wrong types, truncated images, excessive bytes and dimensions", () => {
    const bytes = Buffer.from(pixel, "base64");
    expect(() => inspectImage(bytes, "image/jpeg")).toThrow();
    expect(() => inspectImage(bytes.subarray(0, 28))).toThrow();
    expect(() => inspectImage(Buffer.alloc(webcamMaxBytes + 1))).toThrow();
    expect(() => inspectImage(Buffer.from("<svg/>"))).toThrow();
    bytes.writeUInt32BE(8192, 16);
    expect(() => inspectImage(bytes)).toThrow("dimensions");
  });
});
describe("external webcam addresses", () => {
  it("accepts named public HTTPS endpoints and rejects local IPs, credentials, and non-HTTPS", () => {
    expect(snapshotUrl("https://camera.example/now.jpg").hostname).toBe("camera.example");
    for (const url of [
      "http://camera.example/a.jpg",
      "https://127.0.0.1/a.jpg",
      "https://[::1]/now.jpg",
      "https://camera.example:8443/now.jpg",
      "https://a:b@camera.example/now.jpg",
      "file:///tmp/now.jpg",
    ]) {
      expect(() => snapshotUrl(url)).toThrow();
    }
    for (const ip of ["127.0.0.1", "169.254.169.254", "10.0.0.1", "172.16.1.2", "192.168.1.2", "100.100.100.200", "224.0.0.1", "::1"])
      expect(isPublicAddress(ip)).toBe(false);
    expect(isPublicAddress("8.8.8.8")).toBe(true);
  });
});
