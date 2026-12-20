// Public Weather.com US city daily view. Does not read embedded scripts or private feeds.
type Place = { latitude: number; longitude: number; timezone: string; name?: string; region?: string };
type Row = {
  date: string;
  high: number | null;
  low: number | null;
  windKmh?: number | null;
  precipitationProbability?: number | null;
  condition?: string | null;
};

const codes =
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(
    " ",
  );
const states =
  "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming".split(
    "|",
  );
const slug = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
function identity(place: Place) {
  if (!place.name || !place.region) return null;
  const parts = place.region
    .split(",")
    .map((part) => part.trim().replace(/^US-/i, ""))
    .filter(Boolean);
  if (parts.length > 1 && /^(?:united states(?: of america)?|usa|us)$/i.test(parts.at(-1) ?? "")) parts.pop();
  const region = parts.at(-1) ?? "";
  const state = states[codes.indexOf(region.toUpperCase())] || states.find((s) => slug(s) === slug(region));
  if (parts.length > 1 && (parts.length !== 2 || slug(parts[0] ?? "") !== slug(place.name))) return null;
  if (
    !state ||
    !slug(place.name) ||
    place.name.length > 120 ||
    !Number.isFinite(place.latitude) ||
    !Number.isFinite(place.longitude) ||
    Math.abs(place.latitude) > 90 ||
    Math.abs(place.longitude) > 180
  )
    return null;
  return { city: slug(place.name), state: slug(state) };
}
export function weatherComPage(place: Place): URL | null {
  const id = identity(place);
  return id ? new URL(`https://weather.com/us/${id.state}/city/${id.city}/tenday`) : null;
}

type Node = { tag: string; attr: Record<string, string>; children: (Node | string)[] };
const voidTags = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
function tree(html: string): Node {
  const root: Node = { tag: "", attr: {}, children: [] },
    stack = [root];
  const tokens = /<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[a-zA-Z][^<>]*>|[^<]+/gi;
  for (const match of html.matchAll(tokens)) {
    const token = match[0];
    const top = stack.at(-1) ?? root;
    if (token[0] !== "<") {
      top.children.push(token);
      continue;
    }
    if (match[1]) continue;
    const tag = /^<(\/)?([a-zA-Z][\w:-]*)/.exec(token);
    if (!tag) continue;
    const name = (tag[2] ?? "").toLowerCase();
    if (tag[1]) {
      let i = stack.length - 1;
      while (i > 0 && stack[i]?.tag !== name) i--;
      if (i > 0) stack.length = i;
      continue;
    }
    const node: Node = { tag: name, attr: Object.create(null), children: [] };
    for (const a of token.slice(tag[0].length).matchAll(/([^\s=<>\/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      if (a[1]) node.attr[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? "";
    }
    top.children.push(node);
    if (!voidTags.has(name) && !token.endsWith("/>")) stack.push(node);
  }
  return root;
}
const children = (n: Node) => n.children.filter((c): c is Node => typeof c !== "string");
function scan(n: Node, p: (c: Node) => boolean): Node[] {
  const result: Node[] = [],
    stack = [n];
  while (stack.length) {
    const current = stack.pop()!;
    if (p(current)) result.push(current);
    stack.push(...children(current).reverse());
  }
  return result;
}
const ent: Record<string, string> = {
  deg: "°",
  nbsp: " ",
  minus: "−",
  mdash: "—",
  ndash: "–",
  amp: "&",
  quot: '"',
  apos: "'",
  rsquo: "’",
};
const clean = (s: string) =>
  s
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, name: string) => {
      if (name[0] !== "#") return ent[name] || full;
      const cp = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    })
    .replace(/\s+/g, " ")
    .trim();
function visible(n: Node): string {
  const stack = [...n.children].reverse(),
    pieces: string[] = [];
  while (stack.length) {
    const c = stack.pop()!;
    if (typeof c === "string") pieces.push(c);
    else if (c.attr["aria-hidden"] !== "true") stack.push(...[...c.children].reverse());
  }
  return clean(pieces.join(""));
}
const missing = (s: string) => /^\s*[-—–]*\s*$/.test(s);
function tmp(s: string): number | null {
  if (missing(s)) return null;
  const m = /^([+−-]?\d{1,3})\s*°\s*F?$/.exec(s);
  return m ? ((Number((m[1] ?? "").replace("−", "-")) - 32) * 5) / 9 : NaN;
}
export function parseWeatherComPage(html: string, place: Place, at: Date | string): { rows: Row[]; label?: string } | null {
  const id = identity(place),
    url = weatherComPage(place);
  if (!id || !url || !html || html.length > 8_000_000) return null;
  try {
    const fmt = new Intl.DateTimeFormat("en-US", { timeZone: place.timezone, year: "numeric", month: "numeric", day: "numeric" });
    const parts = Object.fromEntries(fmt.formatToParts(new Date(at)).map((p) => [p.type, p.value]));
    const date = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
    const dom = tree(html);
    if (!scan(dom, (n) => n.tag === "h1").some((n) => slug(visible(n)) === `${id.city}-daily-forecast`)) return null;
    const loc = scan(dom, (n) => n.tag === "h2")
      .map(visible)
      .find((s) => slug(s) === `${id.city}-${id.state}`);
    if (!loc) return null;
    const prefix = url.pathname.slice(0, -"/tenday".length) + "/hourbyhour/day-";
    const entries = scan(dom, (n) => n.tag === "a" && (n.attr.href || "").startsWith(prefix));
    if (entries.length < 2 || entries.length > 15) return null;
    const rows: Row[] = [];
    let verifiedUnits = false;
    for (const [i, entry] of entries.entries()) {
      if (entry.attr.href !== prefix + (i + 1)) return null;
      const groups = children(entry),
        cols = groups[0] ? children(groups[0]) : [];
      if (cols.length < 4 || !cols[0] || !cols[2]) return null;
      const day = date.getUTCDate(),
        weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getUTCDay()];
      const label = visible(cols[0]);
      if (
        label !== `${weekday} ${day}` &&
        label !== `${weekday} ${String(day).padStart(2, "0")}` &&
        !(i === 0 && /^(Today|Tonight)$/.test(label))
      )
        return null;
      const values = (name: string) => scan(entry, (n) => n.attr["data-testid"] === name).map(visible);
      const temps = values("TemperatureValue");
      if (temps.length !== 2) return null;
      const [low = null, high = null] = temps.map(tmp);
      if (Number.isNaN(low) || Number.isNaN(high) || (low != null && high != null && low > high)) return null;
      const probs = values("PercentageValue");
      if (probs.length !== 1 || !/^\d{1,3}\s*%$/.test(probs[0] ?? "")) return null;
      const precipitationProbability = parseInt(probs[0] ?? "", 10);
      if (precipitationProbability > 100) return null;
      const speed = values("Wind")
        .map((w) => /^(\d{1,3})\s*mph$/.exec(w))
        .find(Boolean);
      const windKmh = speed ? Number(speed[1]) * 1.609344 : null;
      verifiedUnits ||= speed != null || temps.some((s) => /°\s*F$/.test(s));
      rows.push({
        date: date.toISOString().slice(0, 10),
        high,
        low,
        windKmh,
        precipitationProbability,
        condition: visible(cols[2]).slice(0, 120) || null,
      });
      date.setUTCDate(day + 1);
    }
    return verifiedUnits && rows.some((r) => r.high != null || r.low != null) ? { rows, label: loc } : null;
  } catch {
    return null;
  }
}
