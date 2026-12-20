/** Run the locally bundled English Tesseract model in an on-demand worker. */
type OcrWorker = {
  recognize(image: Blob): Promise<{ data: { text: string } }>;
  setParameters(options: { tessedit_pageseg_mode: string }): Promise<unknown>;
  terminate(): Promise<unknown>;
};
type OcrModule = { default: { createWorker(language: string, engine: number, options: Record<string, unknown>): Promise<OcrWorker> } };
let active = false;
export async function webcamTranscript(image: Blob, base: URL): Promise<string> {
  if (active) throw new Error("An instrument scan is already in progress.");
  active = true;
  const assets = new URL("./local-ocr/", base);
  let worker: OcrWorker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const work = (async () => {
    const modulePath = new URL("api.js", assets).href;
    const api = (await import(modulePath) as OcrModule).default;
    worker = await api.createWorker("eng", 1, {
      workerPath: new URL("worker.min.js", assets).href, workerBlobURL: false,
      corePath: new URL("./", assets).href,
      langPath: new URL("./", assets).href, cacheMethod: "none", gzip: true,
    });
    if (expired) { await worker.terminate(); worker = undefined; throw new Error("Local OCR expired."); }
    await worker.setParameters({ tessedit_pageseg_mode: "6" });
    const result = await worker.recognize(image);
    if (typeof result.data.text !== "string" || result.data.text.length > 32_000) throw new Error("Instrument transcript was too long.");
    return result.data.text;
  })();
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => { expired = true; reject(new Error("Local OCR timed out.")); }, 35_000);
    })]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (worker) await worker.terminate().catch(() => {});
    active = false;
  }
}
