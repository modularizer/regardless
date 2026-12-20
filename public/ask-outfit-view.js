/** Outfit answers on the illustrated mannequin. */
import { showEvidenceLink } from "./ask-history-filters.js";
import { startAnswer } from "./ask-speech.js";
import { body, chips, format, node, resultSection, shared, utcTime, validTime } from "./ask-state.js";

const aliases = [
  ["shell", /\b(rain\s?(jacket|coat|shell)|shell|windbreaker)\b/],
  ["fleece", /\b(fleece|sweater|hoodie|sweatshirt)\b/],
  ["vest", /\bvest\b/],
  ["beanie", /\b(beanie|hat|cap)\b/],
  ["gloves", /\b(gloves|mittens)\b/],
  ["boots", /\b(boots?|shoes|sneakers)\b/],
  ["pants", /\b(pants|jeans|trousers|leggings)\b/],
  ["base", /\b(shirt|tee|t-shirt|base layer|thermal top)\b/],
];

function garmentFor(item) {
  return aliases.find(([, pattern]) => pattern.test(item.toLowerCase()))?.[0];
}

async function showMannequin(target, items, list, ownedGarments) {
  const detail = (item) => ownedGarments.get(item.trim().toLowerCase());
  const sceneId = (item) => (detail(item)?.garment === "custom" ? undefined : (detail(item)?.garment ?? garmentFor(item)));
  const paints = Object.fromEntries(
    items.flatMap((item) => {
      const id = sceneId(item),
        paint = detail(item)?.color;
      return id && paint ? [[id, paint]] : [];
    }),
  );
  const designs = Object.fromEntries(
    items.flatMap((item) => {
      const id = sceneId(item),
        owned = detail(item);
      return id && owned ? [[id, owned]] : [];
    }),
  );
  const meshes = Object.fromEntries(
    items.flatMap((item) => {
      const id = sceneId(item);
      return id ? [[id, "wear"]] : [];
    }),
  );
  if (!Object.keys(meshes).length) {
    target.append(node("p", "No matching 3D clothes for this outfit. The original notes are shown beside it."));
    return;
  }
  const canvas = node("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "group");
  canvas.setAttribute("aria-label", "Outfit illustration. Rotate with the left and right arrow keys.");
  target.append(canvas);
  try {
    const { mountOutfitScene } = await import("./outfit-scene.js");
    if (!target.isConnected || resultSection.hidden) return;
    let spotlight;
    const controls = [];
    function inspect(id) {
      spotlight = spotlight === id ? undefined : id;
      shared.scene?.update(spotlight ? { [spotlight]: "wear" } : meshes, paints, designs);
      for (const [key, chip] of controls) chip.setAttribute("aria-pressed", String(key === spotlight));
    }
    shared.scene = mountOutfitScene(canvas, inspect);
    if (!shared.scene) throw new Error("No 3D support");
    shared.scene.update(meshes, paints, designs);
    items.forEach((item, index) => {
      const id = sceneId(item);
      if (!id) return;
      const chip = node("button", item);
      chip.type = "button";
      chip.setAttribute("aria-pressed", "false");
      chip.title = "Inspect " + item + " in 3D";
      chip.addEventListener("click", () => inspect(id));
      controls.push([id, chip]);
      list.children[index].classList.add("ask-inspect-item");
      list.children[index].replaceChildren(chip);
    });
    shared.resize = new ResizeObserver(() => shared.scene?.draw());
    shared.resize.observe(canvas);
  } catch {
    target.replaceChildren(node("p", "3D preview unavailable. The outfit is listed beside it."));
  }
}

export function renderOutfit(data) {
  const items = Array.isArray(data.outfit?.items) ? data.outfit.items.filter((item) => typeof item === "string" && item.trim()) : [];
  const ownedGarments = new Map();
  if (Array.isArray(data.outfit?.garments)) {
    const types = new Set(["custom", ...aliases.map(([id]) => id)]);
    const listed = new Set(items.map((item) => item.trim().toLowerCase()));
    for (const item of data.outfit.garments) {
      if (typeof item?.label !== "string" || !item.label.trim() || !types.has(item.garment)) continue;
      const id = item.label.trim().toLowerCase();
      ownedGarments.set(id, {
        garment: item.garment,
        color: item.color,
        accentColor: item.accentColor,
        pattern: item.pattern,
        cut: item.cut,
      });
      if (!listed.has(id)) {
        listed.add(id);
        items.push(item.label);
      }
    }
  }
  const good = data.status === "suggested" && items.length > 0;
  startAnswer(
    "FROM YOUR WEATHER LOG",
    good ? "An outfit that worked for you" : "Not enough outfit history",
    typeof data.reason === "string"
      ? data.reason
      : good
        ? "This comes from an outfit you logged in similar conditions."
        : "Log what you wore and how it felt in similar conditions.",
  );
  const t = data.target ?? {};
  const details = [
    Number.isFinite(t.temperatureC) ? format(t.temperatureC, "°C") : "",
    Number.isFinite(t.windSpeedKmh) ? format(t.windSpeedKmh, "km/h wind") : "",
    Number.isFinite(t.precipitationMm) ? format(t.precipitationMm, "mm precip.") : "",
    typeof t.activity === "string" ? t.activity : "",
  ].filter(Boolean);
  if (details.length) body.append(node("p", details.join(" · "), "ask-conditions"));
  const basis = data.weatherBasis;
  if (basis)
    body.append(
      node(
        "p",
        [basis.label || basis.source, basis.kind, basis.validAt ? "valid " + utcTime(basis.validAt) : ""].filter(Boolean).join(" · "),
        "ask-conditions",
      ),
    );
  if (good) {
    const card = node("div", undefined, "ask-outfit");
    const stage = node("div", undefined, "ask-outfit-stage");
    const content = node("div");
    const list = node("ul", undefined, "ask-outfit-list");
    list.append(...items.map((item) => node("li", item)));
    content.append(node("h3", "What you wore"), list, node("p", "3D outfit is illustrative.", "muted"));
    card.append(stage, content);
    body.append(card);
    void showMannequin(stage, items, list, ownedGarments);
  }
  const count = data.counts ?? {};
  chips(
    body,
    [
      [count.similar, "similar"],
      [count.justRight, "just right"],
      [count.cold, "cold"],
      [count.warm, "warm"],
      [count.unrated, "unrated"],
    ]
      .filter(([value]) => Number.isFinite(value))
      .map(([value, tag]) => format(value) + " " + tag),
    "ask-counts",
  );
  if (Array.isArray(data.evidence) && data.evidence.length) {
    const list = node("ul", undefined, "ask-evidence-list");
    for (const item of data.evidence) {
      const record = node("li");
      const matched = data.outfit?.observationId === item.id;
      const title = [
        validTime(item.observedAt),
        format(item.temperatureC, "°C"),
        item.activity,
        item.comfort?.replaceAll?.("-", " "),
        matched ? "chosen outfit" : "",
      ].filter(Boolean);
      record.append(node("strong", title.join(" · ")));
      const lines = [
        [item.clothing, "Wore"],
        [item.layersKeptOn, "Kept on"],
        [item.layersTakenOff, "Took off"],
        [item.layersAdded, "Added"],
      ];
      const clothes = lines.filter(([text]) => typeof text === "string" && text).map(([text, label]) => label + ": " + text);
      if (clothes.length) record.append(node("p", clothes.join(" · "), "muted"));
      if (item.notes) record.append(node("p", item.notes));
      if (Array.isArray(item.missingConditions) && item.missingConditions.length)
        record.append(
          node(
            "p",
            "Not recorded: " +
              item.missingConditions
                .map((key) => ({ windSpeedKmh: "wind", precipitationMm: "precipitation", activity: "activity" })[key] ?? key)
                .join(", "),
            "muted",
          ),
        );
      list.append(record);
    }
    showEvidenceLink("Observations behind this answer", "Outfit evidence", list);
  }
}
