/** Search and page through the local report art index: load previews only as needed. */
import { reportIllustration, reportIcon } from "./report-art.js";
const by = (id) => document.getElementById(id);
const kind = by("art-kind"),
  categories = by("art-categories"),
  search = by("art-search"),
  status = by("art-status");
const results = by("art-results"),
  more = by("art-more");
const pageSize = { icons: 72, illustrations: 24 };
let catalog,
  selected = "illustrations",
  category = "",
  limit = pageSize.illustrations;
const index = (entry) => [entry.label, entry.id, entry.category, ...(entry.tags ?? [])].filter(Boolean).join(" ").toLowerCase();
function tile(entry) {
  const card = document.createElement("figure");
  const art = (selected === "illustrations" ? reportIllustration : reportIcon)(entry.id);
  if (art) {
    if (art.tagName === "IMG") art.loading = "lazy";
    card.append(art);
  }
  const cap = document.createElement("figcaption");
  const id = document.createElement("code");
  id.textContent = entry.id;
  cap.append(document.createTextNode(entry.label), id);
  card.append(cap);
  return card;
}
function draw() {
  if (!catalog) return;
  const terms = search.value
    .toLowerCase()
    .trim()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const matches = catalog[selected].filter(
    (entry) => (!category || category === entry.category) && terms.every((term) => entry.index.includes(term)),
  );
  results.className = selected === "illustrations" ? "scene-grid" : "icon-grid";
  const shown = matches.slice(0, limit);
  results.replaceChildren(...shown.map(tile));
  const noun = selected === "icons" ? "icons" : "illustrations";
  status.textContent = matches.length
    ? shown.length + " of " + matches.length + " " + noun
    : "No " + noun + " match. Try a shorter search or another category.";
  more.hidden = matches.length <= limit;
}
function showCategories() {
  if (!catalog) return;
  const labels = [...new Set(catalog[selected].map((item) => item.category).filter(Boolean))].sort();
  categories.hidden = labels.length === 0;
  categories.replaceChildren(
    ...["", ...labels].map((label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label || "All";
      button.setAttribute("aria-pressed", String(category === label));
      button.addEventListener("click", () => {
        category = label;
        limit = pageSize[selected];
        for (const sibling of categories.children) sibling.setAttribute("aria-pressed", String(sibling === button));
        draw();
      });
      return button;
    }),
  );
}
kind.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-kind]");
  if (!button || button.dataset.kind === selected) return;
  selected = button.dataset.kind;
  category = "";
  limit = pageSize[selected];
  for (const sibling of kind.children) sibling.setAttribute("aria-pressed", String(sibling === button));
  showCategories();
  draw();
});
search.addEventListener("input", () => {
  category = "";
  limit = pageSize[selected];
  showCategories();
  draw();
});
more.addEventListener("click", () => {
  const previous = limit;
  limit += pageSize[selected];
  draw();
  // If this was the final page, preserve a sensible focus position for keyboard users.
  if (more.hidden && results.children[previous]) {
    results.children[previous].tabIndex = -1;
    results.children[previous].focus();
  }
});
async function load() {
  const res = await fetch("./report-art/index.json");
  if (!res.ok) throw new Error("Report art temporarily unavailable.");
  const data = await res.json();
  catalog = Object.fromEntries(
    ["icons", "illustrations"].map((name) => [name, data[name].map((item) => ({ ...item, index: index(item) }))]),
  );
  showCategories();
  draw();
}
load().catch(() => {
  status.textContent = "Couldn’t load report art. Refresh to try again.";
});
