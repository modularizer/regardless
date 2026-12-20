/** Private, profile-scoped feature requests; never posted to GitHub or sent externally. */
export function savedWeatherFeedback(profile, storage) {
  const key = "regardless.ask-capabilities.v1:" + profile;
  const read = () => {
    try {
      const rows = JSON.parse((storage ?? globalThis.localStorage).getItem(key));
      return Array.isArray(rows) ? rows.filter(row => typeof row?.capability === "string" &&
        Number.isFinite(row.count) && Number.isFinite(row.updated)).slice(0,80) : [];
    } catch { return []; }
  };
  return {
    list:read,
    record(capability) {
      const clean = typeof capability === "string" ? capability.trim().replace(/\s+/g," ") : "";
      if (clean.length < 8 || clean.length > 140 || /[<>@]|https?:|\b[A-Za-z0-9_-]{28,}\b/i.test(clean)) return false;
      const id = clean.toLowerCase();
      const rows = read();
      const old = rows.find(row => row.capability.toLowerCase() === id);
      const item = { capability:clean, count:(old?.count ?? 0)+1, updated:Date.now() };
      // Store the missing capability, not the person's prompt, address, or query parameters.
      try {
        (storage ?? globalThis.localStorage).setItem(key, JSON.stringify([item,...rows.filter(row => row.capability.toLowerCase() !== id)].slice(0,80)));
        return true;
      } catch { return false; }
    },
  };
}
