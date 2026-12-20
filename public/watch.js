/** Preview the same bounded regional watch plan used by the archive collector. */
const $ = (id) => document.getElementById(id),
  args = new URLSearchParams(location.search);
let saved = null,
  active;
for (const name of ["name", "latitude", "longitude"]) {
  if (args.has(name)) $(name).value = args.get(name);
}
$("watch-form").addEventListener("input", () => {
  active?.abort();
  saved = null;
  $("save-plan").disabled = true;
  $("plan-points").replaceChildren();
  $("plan-status").textContent = "";
});
$("watch-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!$("watch-form").reportValidity()) return;
  active?.abort();
  const pending = new AbortController();
  active = pending;
  const region = {
    name: $("name").value.trim(),
    latitude: Number($("latitude").value),
    longitude: Number($("longitude").value),
    radiusKm: Number($("radius").value),
    spacingKm: Number($("spacing").value),
  };
  $("plan-status").textContent = "Calculating capture points…";
  try {
    const response = await fetch("./previewRegion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(region),
      signal: pending.signal,
    });
    if (!response.ok) throw new Error("This plan is too dense or invalid. Increase the spacing or reduce the radius (20-location limit).");
    const result = await response.json();
    if (active !== pending || pending.signal.aborted) return;
    saved = { places: [], regions: [region] };
    $("save-plan").disabled = false;
    $("plan-status").textContent = result.count + " capture " + (result.count === 1 ? "point" : "points") + ".";
    $("plan-points").replaceChildren(
      ...result.points.map((p) => {
        const node = document.createElement("li");
        node.textContent = p.latitude.toFixed(4) + ", " + p.longitude.toFixed(4);
        return node;
      }),
    );
  } catch (error) {
    if (!pending.signal.aborted) $("plan-status").textContent = error.message;
  }
});
$("save-plan").addEventListener("click", () => {
  if (!saved) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(saved, null, 2) + "\n"], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "regardless-watch-list.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 250);
});
