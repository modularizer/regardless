/** Runtime-independent theme validation. */
export type Theme = string | { preset: string; accent?: string };
export class AppearanceError extends Error {
  readonly status = 400;
}
function preset(value: unknown, hasPreset: (value: string) => boolean): string {
  if (typeof value !== "string" || !hasPreset(value)) throw new AppearanceError("Choose a listed theme preset.");
  return value;
}
/** No user-provided style fragments enter CSS or the media encoder. */
export function parseThemeAgainst(value: unknown, hasPreset: (value: string) => boolean): Theme {
  if (typeof value === "string") return preset(value, hasPreset);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((k) => k !== "preset" && k !== "accent"))
    throw new AppearanceError("Use a theme ID or a preset with an optional hex accent.");
  const data = value as Record<string, unknown>;
  const id = preset(data.preset, hasPreset);
  if (data.accent === undefined) return { preset: id };
  if (typeof data.accent !== "string" || !/^#[0-9a-f]{6}$/i.test(data.accent))
    throw new AppearanceError("Use a six-digit hex accent such as #86d4c2.");
  return { preset: id, accent: data.accent.toLowerCase() };
}
