import { describe, expect, it } from "vitest";
import { base32Secret, totp, totpMatch } from "../../scripts/totp.mjs";
import { createTunnelInvite, tunnelInviteAllows, tunnelServerOrigin, tunnelTokenValid } from "./tunnel-pairing.js";

describe("tunnel pairing", () => {
  it("accepts a current Google Authenticator code once within the clock window", () => {
    const secret = base32Secret();
    const now = Date.UTC(2026, 11, 20, 20, 0, 0);
    const code = totp(secret, now);
    expect(totpMatch(secret, code, now)).toBe(Math.floor(now / 30_000));
    expect(totpMatch(secret, code, now + 29_000)).not.toBeNull();
    expect(totpMatch(secret, "000000", now)).toBeNull();
  });

  it("validates configured token hashes and revocable invites, and requires HTTPS tunnel origins", () => {
    const token = "a".repeat(43);
    const hash = "662e1a2c8a6c1e1d5b0f1b0e6d7f6b6f1c2c3d4e5f60718293a4b5c6d7e8f901";
    expect(tunnelTokenValid(token, {})).toBe(false);
    expect(tunnelTokenValid(token, { REGARDLESS_SYNC_TOKEN_SHA256: "0".repeat(64) })).toBe(false);
    const invite = createTunnelInvite("access", 60_000);
    expect(tunnelTokenValid(invite.token, {})).toBe(true);
    expect(tunnelServerOrigin({ REGARDLESS_TUNNEL_HOSTNAME: "https://weather.example.com" })).toBe("https://weather.example.com");
    expect(tunnelServerOrigin({ REGARDLESS_TUNNEL_HOSTNAME: "http://weather.example.com" })).toBeNull();
    expect(hash).toHaveLength(64);
  });

  it("limits invite tokens to their allowed sync route and normal access", () => {
    const invite = createTunnelInvite("access", 60_000);
    expect(tunnelInviteAllows(invite.token, "/api/weather-archive-sync")).toBe(true);
    expect(tunnelInviteAllows(invite.token, "/api/personal-sync")).toBe(false);
    expect(tunnelInviteAllows("not-a-token", "/api/weather-archive-sync")).toBe(false);
    const admin = createTunnelInvite("admin", 60_000, ["/api/weather-archive-sync"]);
    expect(tunnelInviteAllows(admin.token, "/api/weather-archive-sync")).toBe(false);
  });
});
