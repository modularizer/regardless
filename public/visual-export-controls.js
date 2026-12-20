/** View-local export controls; no endpoint or external upload. */
export const downloadVisual = (blob, format, base) => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = base + "." + format;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
};

export function showExportPreview(img, blob) {
  const url = URL.createObjectURL(blob);
  const release = () => URL.revokeObjectURL(url);
  img.addEventListener("load", release, { once: true });
  img.addEventListener("error", release, { once: true });
  img.src = url;
}

export function mountVisualExports(container, engine, getRecipe, status, options = {}) {
  const buttons = [];
  let pending;
  const order = ["svg", "png", "gif", "mp4"];
  for (const format of order) {
    if (format === "mp4" && !engine.browserMp4Supported()) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = format.toUpperCase();
    button.setAttribute("aria-label", "Download " + format.toUpperCase());
    button.classList.toggle("primary", format === (options.primary ?? "png"));
    button.addEventListener("click", async () => {
      const operation = new AbortController();
      pending = operation;
      for (const item of buttons) item.disabled = true;
      status.textContent = "Preparing " + format.toUpperCase() + "…";
      try {
        const { visual, theme, name = "regardless" } = getRecipe();
        const blob = await engine.exportBrowserVisual({ ...visual, format }, theme, operation.signal);
        if (operation.signal.aborted) return;
        downloadVisual(blob, format, name);
        status.textContent = format.toUpperCase() + " download ready.";
      } catch (error) {
        if (!operation.signal.aborted) status.textContent = error.message;
      } finally {
        if (pending === operation) {
          pending = undefined;
          for (const item of buttons) item.disabled = false;
        }
      }
    });
    buttons.push(button);
    container.append(button);
  }
  return () => { pending?.abort(); };
}
