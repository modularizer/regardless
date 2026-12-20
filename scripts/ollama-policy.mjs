/** Ollama moved its local cloud-policy response from /api/v1/cloud to /api/status. */
export async function readOllamaCloudDisabled(read) {
  let status;
  try {
    status = await read("/api/v1/cloud");
    if (typeof status?.disabled === "boolean") return status.disabled;
  } catch (error) {
    // Only an absent legacy route permits the alternate status probe.
    if (error?.status !== 404 && error?.status !== 405) throw error;
  }
  const current = await read("/api/status");
  if (typeof current?.cloud?.disabled === "boolean") return current.cloud.disabled;
  throw new Error("Ollama /api/status did not report whether cloud features are disabled.");
}
