const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const action = (title, fn) => {
  const b = el("button", title, "secondary");
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
};
const dates = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

export function publicWeatherIntent(text) {
  if (/^\s*(?:show|list|open)\s+(?:my\s+)?saved weather (?:reports|references|sources)\b/i.test(text)) return "saved-public-weather";
  if (
    /^\s*(?:please\s+)?(?:find|search(?: for)?|show|look for)\s+(?:(?:public|news|social)\s+)?weather\s+(?:news|photos|reports|posts)\b/i.test(
      text,
    )
  )
    return "public-weather";
}
export async function showPublicWeather(mode, { text, signal, fetchData, startAnswer, body }) {
  const saved = mode === "saved-public-weather";
  const headline = saved ? "Saved weather reports" : "Weather reports";
  const kind = /\bweather news\b|\bnews weather\b/i.test(text)
    ? "news"
    : /\bsocial weather\b|\bweather posts\b/i.test(text)
      ? "social"
      : undefined;
  const photosOnly = /\bweather photos\b/i.test(text);
  const query = text
    .replace(
      /^\s*(?:please\s+)?(?:find|search(?: for)?|show|look for)\s+(?:(?:public|news|social)\s+)?weather\s+(?:news|photos|reports|posts)\s*(?::|about\b|for\b|of\b|near\b)?\s*/i,
      "",
    )
    .replace(/[?!.]+$/, "")
    .trim();
  if (!saved && query.length < 2) {
    const hint = "Try “Find weather photos: freezing rain in Toronto” or “Find weather news: flooding”.";
    startAnswer("", headline, hint, hint);
    return;
  }
  const data = saved
    ? await fetchData("savedPublicWeather", signal)
    : await fetchData("reviewPublicWeather", signal, { query, kind, photosOnly });
  if (signal?.aborted) return;
  const reports = Array.isArray(data.reports) ? data.reports : [];
  const summary =
    data.notice ||
    (!reports.length && (data.sources ?? []).length && (data.sources ?? []).every((x) => x.status === "unavailable")
      ? "Public sources are unavailable right now."
      : "") ||
    (reports.length
      ? saved
        ? "Saved links, not verified observations."
        : "Unverified reports. Check the originals for context."
      : "No reports matched.");
  startAnswer("", headline, summary, summary);
  const feed = el("div", undefined, "public-weather-feed");
  body.append(feed);
  for (const r of reports) {
    let link;
    try {
      link = new URL(r.url);
    } catch {
      continue;
    }
    if (link.protocol !== "https:" || link.username || link.password || link.port) continue;
    const card = el("article", undefined, "public-weather-card");
    const date = r.publishedAt && new Date(r.publishedAt);
    const source = [
      r.sourceLabel,
      date && Number.isFinite(+date) ? dates.format(date) : "",
      r.photoCount ? r.photoCount + " " + (r.photoCount === 1 ? "photo" : "photos") : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const original = el("a", r.title || "Open original");
    original.href = link.href;
    original.target = "_blank";
    original.rel = "noopener noreferrer";
    card.append(el("small", source), original);
    if (r.snippet && !/^Photo reference/.test(r.snippet)) card.append(el("p", r.snippet));
    const actions = el("div", undefined, "public-weather-actions");
    if (r.photo?.thumbnail && r.photo.credit && r.photo.license) {
      let preview;
      const toggle = action("Show photo", () => {
        if (preview) {
          preview.remove();
          preview = undefined;
          toggle.textContent = "Show photo";
          toggle.setAttribute("aria-expanded", "false");
          return;
        }
        let thumb;
        try {
          thumb = new URL(r.photo.thumbnail);
        } catch {
          return;
        }
        if (thumb.origin !== "https://upload.wikimedia.org" || !thumb.pathname.startsWith("/wikipedia/commons/thumb/")) return;
        preview = el("figure");
        const img = el("img");
        img.alt = r.title;
        img.referrerPolicy = "no-referrer";
        img.src = thumb.href;
        preview.append(img, el("figcaption", r.photo.credit + " · " + r.photo.license));
        card.append(preview);
        toggle.textContent = "Hide photo";
        toggle.setAttribute("aria-expanded", "true");
      });
      toggle.setAttribute("aria-expanded", "false");
      actions.append(toggle);
    }
    if (r.reviewId) {
      const save = action("Save link", async () => {
        save.disabled = true;
        try {
          await fetchData("savePublicWeather", undefined, { reviewId: r.reviewId });
          save.textContent = "Saved";
        } catch (error) {
          save.disabled = false;
          save.textContent = "Try again";
          const msg = el("p", error.message || "Couldn’t save this link.");
          msg.setAttribute("role", "status");
          card.append(msg);
        }
      });
      actions.append(save);
    }
    if (actions.childElementCount) card.append(actions);
    feed.append(card);
  }
  const unavailable = (data.sources ?? []).filter((x) => x.status === "unavailable").map((x) => x.label);
  if (unavailable.length) body.append(el("p", "Unavailable: " + unavailable.join(", "), "public-weather-note"));
}
