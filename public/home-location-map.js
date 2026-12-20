/** Small Web Mercator viewport. Requests only visible OpenStreetMap tiles while opened. */
const tile = 256;
const edge = 85.05112878;
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const wrap = (x, size) => ((x % size) + size) % size;
export function project({ latitude, longitude }, zoom) {
  const world = tile * 2 ** zoom;
  const phi = (clamp(latitude, -edge, edge) * Math.PI) / 180;
  return { x: ((longitude + 180) / 360) * world, y: ((1 - Math.asinh(Math.tan(phi)) / Math.PI) * world) / 2 };
}
export function unproject({ x, y }, zoom) {
  const world = tile * 2 ** zoom;
  const rad = Math.atan(Math.sinh(Math.PI * (1 - (2 * clamp(y, 0, world)) / world)));
  return { latitude: (rad * 180) / Math.PI, longitude: (wrap(x, world) * 360) / world - 180 };
}
export function createHomeLocationMap(stage, { onView, onPick, onSelect }) {
  const tiles = document.createElement("div"),
    layer = document.createElement("div");
  tiles.className = "home-map-tiles";
  layer.className = "home-map-labels";
  stage.prepend(tiles, layer);
  const renderedTiles = new Map();
  let suppressMarkerClick = false;
  let open = false,
    center,
    zoom = 10,
    markers = [],
    picking = false,
    pointer,
    dragMarker,
    frame;
  const viewport = () => ({ width: stage.clientWidth, height: stage.clientHeight });
  function paint() {
    const { width, height } = viewport();
    if (!open || !center || !width || !height) return;
    const base = project(center, zoom),
      world = tile * 2 ** zoom;
    const left = base.x - width / 2,
      top = base.y - height / 2;
    const alive = new Set();
    for (let y = Math.max(0, Math.floor(top / tile)); y <= Math.min(2 ** zoom - 1, Math.floor((top + height - 1) / tile)); y++) {
      for (let x = Math.floor(left / tile); x <= Math.floor((left + width - 1) / tile); x++) {
        const id = zoom + "/" + x + "/" + y;
        alive.add(id);
        let pic = renderedTiles.get(id);
        if (!pic) {
          pic = document.createElement("img");
          pic.alt = "";
          pic.draggable = false;
          pic.referrerPolicy = "strict-origin-when-cross-origin";
          pic.src = "https://tile.openstreetmap.org/" + zoom + "/" + wrap(x, 2 ** zoom) + "/" + y + ".png";
          pic.addEventListener("error", () => {
            pic.hidden = true;
          });
          renderedTiles.set(id, pic);
          tiles.append(pic);
        }
        pic.style.transform = `translate(${x * tile - left}px,${y * tile - top}px)`;
      }
    }
    for (const [id, pic] of renderedTiles)
      if (!alive.has(id)) {
        pic.remove();
        renderedTiles.delete(id);
      }
    // A newly loaded station list must not replace the element currently receiving a drag.
    if (pointer?.marker) return;
    layer.replaceChildren();
    for (const [i, marker] of markers.entries()) {
      const p = project(marker.place, zoom);
      const x = wrap(p.x - base.x + world / 2, world) - world / 2 + width / 2;
      const y = p.y - top;
      if (x < 0 || x > width || y < 0 || y > height) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.marker = String(i);
      button.dataset.kind = marker.kind;
      button.className = "home-map-label";
      button.style.left = x + "px";
      button.style.top = y + "px";
      button.dataset.right = String(x > width * 0.6);
      button.textContent = marker.kind === "station" ? marker.place.id : marker.place.name;
      button.title = marker.place.name;
      button.setAttribute("aria-label", marker.kind === "station" ? marker.place.name + " · " + marker.place.id : marker.place.name);
      if (marker.kind === "draft") button.setAttribute("aria-label", "Draft pin, draggable");
      layer.append(button);
    }
  }
  function render() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(paint);
  }
  const resize = new ResizeObserver(render);
  function setView(point, newZoom = zoom, notify = true) {
    center = { ...point, latitude: clamp(point.latitude, -edge, edge) };
    zoom = clamp(newZoom, 2, 15);
    render();
    if (notify && open) onView(center);
  }
  function coordinates(event) {
    const rect = stage.getBoundingClientRect();
    const base = project(center, zoom);
    return unproject(
      { x: base.x + event.clientX - rect.left - rect.width / 2, y: base.y + event.clientY - rect.top - rect.height / 2 },
      zoom,
    );
  }
  stage.addEventListener("pointerdown", (event) => {
    if (!open || !center || event.button !== 0 || event.target.closest("[data-map-ui]")) return;
    suppressMarkerClick = false;
    const marker = event.target.closest("[data-marker]");
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, base: project(center, zoom), marker, moved: false };
    dragMarker = marker ? markers[Number(marker.dataset.marker)] : null;
    if (!marker) stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener("pointermove", (event) => {
    if (pointer?.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x,
      dy = event.clientY - pointer.y;
    if (!pointer.moved && Math.hypot(dx, dy) < 6) return;
    pointer.moved = true;
    if (dragMarker && !["draft", "favorite"].includes(dragMarker.kind)) return;
    if (pointer.marker) stage.setPointerCapture(event.pointerId);
    if (dragMarker) {
      const p = coordinates(event),
        { width, height } = viewport(),
        base = project(center, zoom),
        point = project(p, zoom);
      pointer.marker.style.left = point.x - base.x + width / 2 + "px";
      pointer.marker.style.top = point.y - base.y + height / 2 + "px";
      return;
    }
    setView(unproject({ x: pointer.base.x - dx, y: pointer.base.y - dy }, zoom), zoom, false);
  });
  stage.addEventListener("pointerup", (event) => {
    if (pointer?.id !== event.pointerId) return;
    const moved = pointer.moved;
    suppressMarkerClick = moved;
    const marker = dragMarker;
    pointer = dragMarker = null;
    if (marker && moved && ["draft", "favorite"].includes(marker.kind)) onPick(coordinates(event), marker);
    else if (!marker && moved) onView(center);
    else if (!marker && picking) onPick(coordinates(event), null);
    if (moved) render();
  });
  stage.addEventListener("pointercancel", () => {
    pointer = dragMarker = null;
    render();
  });
  stage.addEventListener("click", (event) => {
    if (event.detail && suppressMarkerClick) return;
    const node = event.target.closest("[data-marker]");
    if (!node || !layer.contains(node)) return;
    const marker = markers[Number(node.dataset.marker)];
    if (marker) onSelect(marker);
  });
  stage.addEventListener(
    "wheel",
    (event) => {
      if (!center || !open || event.ctrlKey || event.target.closest("[data-map-ui]")) return;
      event.preventDefault();
      setView(center, zoom + (event.deltaY < 0 ? 1 : -1));
    },
    { passive: false },
  );
  stage.addEventListener("keydown", (event) => {
    if (event.target !== stage || !center) return;
    const offsets = { ArrowUp: [0, -50], ArrowDown: [0, 50], ArrowLeft: [-50, 0], ArrowRight: [50, 0] };
    if (event.key in offsets) {
      event.preventDefault();
      const [dx, dy] = offsets[event.key],
        p = project(center, zoom);
      setView(unproject({ x: p.x + dx, y: p.y + dy }, zoom));
    } else if (event.key === "Enter" && picking) {
      event.preventDefault();
      onPick(center, null);
    }
  });
  return {
    open(place) {
      open = true;
      resize.observe(stage);
      if (place) setView(place, 10);
      else setView({ latitude: 0, longitude: 0 }, 2, false);
    },
    close() {
      open = false;
      resize.disconnect();
      cancelAnimationFrame(frame);
      tiles.replaceChildren();
      renderedTiles.clear();
    },
    setView,
    zoom(step) {
      if (center) setView(center, zoom + step);
    },
    setMarkers(next) {
      markers = next;
      render();
    },
    setPicking(value) {
      picking = value;
      stage.dataset.picking = String(value);
    },
  };
}
