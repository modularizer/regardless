/** Imagery controls and object URL lifecycle; loading remains explicit. */
export function recordsImagery({ el, formatMonth, select, selectedHour, active, pane, refreshRecords }) {
  const browser = () => document.documentElement.dataset.runtime === "browser";
  let preferredRaster;
  let releaseRaster = () => {};
  function importImagery(root) {
    const button = el("button", "Import imagery", "secondary");
    button.type = "button";
    const files = el("input");
    files.type = "file";
    files.multiple = true;
    files.accept = ".json,.png,.jpg,.jpeg";
    files.hidden = true;
    const status = el("p", undefined, "muted");
    status.setAttribute("role", "status");
    status.hidden = true;
    const choices = el("div", undefined, "icon-switch");
    const approve = el("button", "Fetch and save", "secondary");
    const cancel = el("button", "Cancel", "secondary");
    approve.type = cancel.type = "button";
    choices.hidden = true;
    choices.append(approve, cancel);
    let pendingImport;
    button.addEventListener("click", () => files.click());
    cancel.addEventListener("click", () => {
      pendingImport = undefined;
      choices.hidden = true;
      status.hidden = true;
      button.focus();
    });
    approve.addEventListener("click", () => {
      if (pendingImport) void save(pendingImport);
    });
    files.addEventListener("change", async () => {
      const selected = [...files.files];
      files.value = "";
      if (!selected.length) return;
      pendingImport = undefined;
      choices.hidden = true;
      status.hidden = false;
      const manifests = selected.filter(file => /\.json$/i.test(file.name));
      const images = selected.filter(file => /\.(?:png|jpe?g)$/i.test(file.name));
      if (manifests.length !== 1 || selected.length !== 1 + images.length || manifests[0].size > 96 * 1024) {
        status.textContent = "Choose one frames.json file (up to 96 KB), with its PNG or JPEG files if needed.";
        return;
      }
      button.disabled = true;
      try {
        const manifest = JSON.parse(await manifests[0].text());
        if (!Array.isArray(manifest) || !manifest.length || manifest.length > 32) throw new Error("Choose a manifest of 1 to 32 frames.");
        const origins = new Set();
        for (const frame of manifest) {
          if (!frame || typeof frame !== "object" || frame.permissionConfirmed !== true)
            throw new Error("Each frame must have confirmed recording permission in the manifest.");
          if (frame.url == null) continue;
          if (typeof frame.url !== "string" || frame.url.length > 2048) throw new Error("Use direct public HTTPS image links.");
          const source = new URL(frame.url);
          if (source.protocol !== "https:" || source.username || source.password)
            throw new Error("Use direct public HTTPS image links.");
          origins.add(source.origin);
        }
        const form = new FormData();
        form.append("manifest", manifests[0]);
        for (const file of images) form.append("frame", file);
        for (const origin of origins) form.append("origin", origin);
        if (origins.size) {
          pendingImport = form;
          choices.hidden = false;
          status.textContent = "Fetch permitted images from " + [...origins].join(", ") + "?";
        } else await save(form);
      } catch (error) {
        status.textContent = error instanceof SyntaxError ? "This file is not a valid imagery manifest." : error.message;
      } finally { button.disabled = false; }
    });
    async function save(form) {
      pendingImport = undefined;
      choices.hidden = true;
      button.disabled = true;
      status.textContent = "Saving images on this device…";
      try {
        const response = await fetch("./importBrowserRaster", { method: "POST", headers: { "X-Regardless-Local": "1" }, body: form });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Couldn’t save the selected images.");
        const message = result.inserted ? `Saved ${result.inserted} ${result.inserted === 1 ? "frame" : "frames"}.` : "These images are already saved.";
        if (!active()) return;
        refreshRecords();
        const notice = el("p", message, "muted");
        notice.setAttribute("role", "status");
        // Keep the confirmation outside the result area that the day load replaces.
        const previous = pane().querySelector("[data-raster-notice]");
        previous?.remove();
        notice.dataset.rasterNotice = "";
        root.after(notice);
      } catch (error) {
        status.textContent = error.message;
      } finally { button.disabled = false; }
    }
    root.append(button, files, status, choices);
  }

  function builtInImagery(root) {
    const controls = el("div", undefined, "icon-switch");
    const notice = el("p", undefined, "muted");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    const buttons = [
      ["radar", "Save radar", "Getting the NEXRAD image…"],
      ["satellite", "Save satellite", "Getting the GOES image…"],
      ["cloud-forecast", "Save cloud forecast", "Getting the GDPS cloud forecast…"],
    ].map(([feed, label, loading]) => {
      const button = el("button", label, "secondary");
      button.type = "button";
      button.addEventListener("click", async () => {
        const { latitude, longitude, date, timezone } = select();
        const hour = selectedHour();
        for (const item of buttons) item.disabled = true;
        notice.hidden = false;
        notice.textContent = loading;
        try {
          const res = await fetch("./captureBrowserRaster", { method: "POST",
            headers: { "X-Regardless-Local": "1", "Content-Type": "application/json" },
            body: JSON.stringify({ feed, latitude: Number(latitude), longitude: Number(longitude), date, timezone, hour }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error ?? "Couldn’t save this image.");
          const current = select();
          if (!active() || date !== current.date || timezone !== current.timezone
            || latitude !== current.latitude || longitude !== current.longitude) return;
          preferredRaster = data.id;
          refreshRecords();
        } catch (error) { notice.textContent = error.message; }
        finally { for (const item of buttons) item.disabled = false; }
      });
      return button;
    });
    controls.append(...buttons);
    root.append(controls, notice);
  }

  function renderImagery(root, frames, timezone) {
    if (browser()) {
      builtInImagery(root);
      importImagery(root);
    }
    if (!frames.length) {
      root.append(el("p", "No saved imagery covers this time and location. This does not mean there was no precipitation.", "muted"));
      return;
    }
    const figure = el("figure", undefined, "record-raster"),
      image = el("img"),
      caption = el("figcaption", undefined, "muted"),
      legend = el("p", undefined, "muted"),
      missing = el("p", "This archived image is unavailable.", "muted"),
      controls = el("div", undefined, "icon-switch"),
      back = el("button", "‹", "secondary"),
      forward = el("button", "›", "secondary"),
      count = el("span", undefined, "muted");
    back.type = forward.type = "button";
    back.setAttribute("aria-label", "Previous frame");
    forward.setAttribute("aria-label", "Next frame");
    count.setAttribute("aria-live", "polite");
    controls.append(back, count, forward);
    figure.append(image, missing, caption, legend);
    const labelFor = (f) => f.radar?.label ?? f.label;
    const notesByFeed = {
      "iem-nexrad-mosaic": "Blank areas do not distinguish no echo from unavailable radar coverage.",
      "noaa-goes-geocolor": "Satellite composite; timestamp is the scan end.",
      "msc-gdps-cloud-cover": "Modeled total cloud cover, not radar, satellite observations or precipitation.",
    };
    let selected = Math.max(0, frames.findIndex(frame => frame.id === preferredRaster)), imageRequest, objectUrl;
    releaseRaster = () => {
      imageRequest?.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
      image.removeAttribute("src");
    };
    image.addEventListener("error", () => {
      image.hidden = true;
      missing.hidden = false;
    });
    image.addEventListener("load", () => {
      image.hidden = false;
      missing.hidden = true;
    });
    const show = () => {
      const frame = frames[selected];
      if (!frame) return;
      preferredRaster = frame.id;
      releaseRaster();
      back.disabled = selected === 0;
      forward.disabled = selected === frames.length - 1;
      count.textContent = `${selected + 1} / ${frames.length}`;
      image.hidden = true;
      missing.hidden = true;
      image.alt = labelFor(frame);
      const imagePath = "./rasterImage/" + encodeURIComponent(frame.id);
      if (browser()) {
        const current = new AbortController();
        imageRequest = current;
        fetch(imagePath, { signal: current.signal }).then(async response => {
          if (!response.ok) throw new Error("Image unavailable.");
          const blob = await response.blob();
          if (current.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
          image.src = objectUrl;
        }).catch(() => { if (!current.signal.aborted) missing.hidden = false; });
      } else image.src = imagePath;
      legend.replaceChildren();
      legend.hidden = !frame.radar && !Object.hasOwn(notesByFeed, frame.productId);
      if (frame.radar) {
        const radar = frame.radar,
          time = frame.validAt
            .replace("T", " ")
            .replace(/\.000Z$/, " UTC")
            .replace(/Z$/, " UTC");
        const notes = [radar.label, (radar.observedAt ? "scan " : "valid ") + time];
        if (radar.runAt)
          notes.push(
            "model run " +
              radar.runAt
                .replace("T", " ")
                .replace(/\.000Z$/, " UTC")
                .replace(/Z$/, " UTC"),
            "+" + radar.leadMinutes / 60 + "h lead",
          );
        if (radar.station) notes.push(radar.station);
        notes.push(frame.credit);
        caption.textContent = notes.join(" · ");
        caption.append(" · ");
        const source = el("a", radar.source);
        source.href = radar.reference;
        caption.append(source);
        legend.append("Reflectivity (dBZ), lower bounds: ");
        for (const { minDbz, color } of radar.legend) {
          const dot = el("span", "●");
          dot.style.color = color;
          dot.setAttribute("aria-hidden", "true");
          legend.append(dot, " " + minDbz + "  ");
        }
        legend.append(" · Transparent: no data or below the lowest rendered threshold. Not a rain-rate measurement.");
      } else {
        const notes = [
          frame.kind === "forecast" ? "Model forecast image" : "Recorded image",
          "valid " + formatMonth(frame.validAt, timezone),
        ];
        if (frame.issuedAt) notes.push((frame.productId === "msc-gdps-cloud-cover" ? "model run " : "issued ") + formatMonth(frame.issuedAt, timezone));
        notes.push("retrieved " + formatMonth(frame.retrievedAt, timezone), frame.credit);
        caption.textContent = notes.join(" · ");
        if (Object.hasOwn(notesByFeed, frame.productId)) legend.textContent = notesByFeed[frame.productId];
        if (frame.productId === "msc-gdps-cloud-cover") {
          const licence = el("a", "Data licence");
          licence.href = "https://eccc-msc.github.io/open-data/licence/readme_en/";
          legend.append(" ", licence);
        }
      }
    };
    back.addEventListener("click", () => { if (selected > 0) { selected -= 1; show(); } });
    forward.addEventListener("click", () => { if (selected < frames.length - 1) { selected += 1; show(); } });
    if (frames.length > 1) root.append(controls);
    root.append(figure);
    show();
  }
  return { render: renderImagery, release: () => releaseRaster() };
}
