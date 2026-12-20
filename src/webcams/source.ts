/** Read owner-configured snapshots only. Remote reads use pinned public IPv4 over verified HTTPS. */
import { lookup } from "node:dns/promises";
import { open } from "node:fs/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { inspectImage, webcamMaxBytes } from "./images.js";

const privateNetworks = new BlockList();
for (const [net, mask] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  privateNetworks.addSubnet(net, mask, "ipv4");
}
export function isPublicAddress(address: string): boolean {
  return isIP(address) === 4 && !privateNetworks.check(address, "ipv4");
}
export { snapshotUrl } from "./capture-domain.js";
export async function remoteSnapshot(url: URL) {
  // Abort TTL applies to socket and payload, not only to starting the request.
  const answers = await lookup(url.hostname, { family: 4, all: true });
  const address = answers[0]?.address;
  if (!address || answers.some((answer) => !isPublicAddress(answer.address)))
    throw new Error("Camera host does not resolve exclusively to public IPv4");
  return await new Promise<ReturnType<typeof inspectImage>>((resolve, reject) => {
    // Connect to the checked address without a second resolution. TLS still authenticates the hostname.
    const req = request(
      {
        hostname: address,
        servername: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        signal: AbortSignal.timeout(8000),
        agent: false,
        headers: {
          Host: url.hostname,
          Accept: "image/jpeg, image/png",
          "Accept-Encoding": "identity",
          "User-Agent": "Regardless-Webcam/1.0",
        },
      },
      (response) => {
        const mime = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        const encoding = response.headers["content-encoding"];
        if (
          response.statusCode !== 200 ||
          (mime !== "image/jpeg" && mime !== "image/png") ||
          (encoding && encoding !== "identity") ||
          Number(response.headers["content-length"]) > webcamMaxBytes
        ) {
          reject(new Error("Camera did not return a usable direct JPEG or PNG response"));
          response.destroy();
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > webcamMaxBytes) response.destroy(new Error("Camera response exceeds 3 MiB"));
          else chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve(inspectImage(Buffer.concat(chunks), mime));
          } catch (error) {
            reject(error instanceof Error ? error : new Error("Unreadable camera image", { cause: error }));
          }
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export async function fileSnapshot(path: string) {
  const handle = await open(path, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > webcamMaxBytes) throw new Error("Use a regular JPEG or PNG file up to 3 MiB");
    const buffer = Buffer.alloc(webcamMaxBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    return inspectImage(buffer.subarray(0, size));
  } finally {
    await handle.close();
  }
}
