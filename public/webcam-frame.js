// Programmatic fetch works with the browser archive and the host transport.
export function createFrameView() {
  let objectURL, request;
  function clear() {
    request?.abort();
    request = undefined;
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = undefined;
  }
  async function show(image, id) {
    clear();
    image.removeAttribute("src");
    const next = new AbortController();
    request = next;
    try {
      const response = await fetch("./webcamImage/" + encodeURIComponent(id), { cache: "no-store", signal: next.signal });
      if (!response.ok) throw new Error("Couldn’t load this saved image.");
      const bytes = await response.blob();
      if (request !== next || next.signal.aborted) return;
      objectURL = URL.createObjectURL(bytes);
      image.src = objectURL;
    } catch (error) {
      if (!next.signal.aborted) throw error;
    }
  }
  return { show, clear };
}
