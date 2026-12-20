/** Camera QR scanner for server connection links. The decoder loads locally on first use. */
function loadQrDecoder() {
  if (typeof window.jsQR === "function") return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = new URL("./jsqr.js", document.baseURI).href;
    script.onload = () => resolve(typeof window.jsQR === "function");
    script.onerror = () => resolve(false);
    document.head.append(script);
  });
}

/** Open the camera, scan QR frames, and return a message when a scanned code is not accepted. */
export function scanQr(handle) {
  const dialog = document.createElement("dialog");
  dialog.className = "server-camera-dialog";
  dialog.setAttribute("aria-label", "Scan a server connection QR code");
  const title = document.createElement("h2");
  title.textContent = "Scan connection QR";
  const hint = document.createElement("p");
  hint.textContent = "Point the camera at the QR code from your server command line.";
  const video = document.createElement("video");
  video.playsInline = true;
  video.muted = true;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = "Starting camera…";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  dialog.append(title, hint, video, status, cancel);
  let stream;
  let frame = 0;
  let lastScan = 0;
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream = undefined;
    video.srcObject = null;
  }
  function close() {
    stop();
    if (dialog.open) dialog.close();
    dialog.remove();
  }
  cancel.onclick = close;
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  document.body.append(dialog);
  dialog.showModal();
  void (async () => {
    if (!(await loadQrDecoder())) {
      status.textContent = "QR scanning could not load. Paste the link instead.";
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      status.textContent = "Looking for a QR code…";
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const tick = (time) => {
        if (time - lastScan > 120 && video.readyState >= 2 && video.videoWidth && context) {
          lastScan = time;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const found = window.jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" });
          if (found && typeof found.data === "string") {
            const problem = handle(found.data);
            if (!problem) {
              close();
              return;
            }
            status.textContent = problem;
          }
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    } catch (error) {
      const denied = error && typeof error === "object" && "name" in error && error.name === "NotAllowedError";
      status.textContent = denied
        ? "Camera permission was denied. Allow camera access and try again."
        : "The camera could not start. Check that this page uses HTTPS and a camera is available.";
    }
  })();
}
