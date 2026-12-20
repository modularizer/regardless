/** Home artwork and layout validation share one identifier format on both runtimes. */
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isHomeAssetId = (input: unknown): input is string => typeof input === "string" && uuid.test(input) && input.length === 36;
