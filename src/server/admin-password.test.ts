import { expect, test } from "vitest";
import {
  adminLoginTokenConfigured,
  adminPasswordConfigured,
  createAdminLoginToken,
  hasAdminLoginToken,
  hashAdminPassword,
  verifyAdminPassword,
} from "./admin-password.js";

test("salts local password hashes and verifies without storing plaintext", async () => {
  const password = "fixture passphrase only";
  const a = await hashAdminPassword(password),
    b = await hashAdminPassword(password);
  expect(a).not.toBe(b);
  expect(a).not.toContain(password);
  const env = { REGARDLESS_ADMIN_PASSWORD_HASH: a };
  expect(adminPasswordConfigured(env)).toBe(true);
  expect(await verifyAdminPassword("different fake passphrase", env)).toBe(false);
  expect(await verifyAdminPassword(password, env)).toBe(true);
  expect(await verifyAdminPassword(password, { REGARDLESS_ADMIN_PASSWORD_HASH: "malformed" })).toBe(false);
  await expect(hashAdminPassword("too short")).rejects.toThrow("12 characters");
});
test("login tokens are generated, hash-only, and separate from API/agent credentials", () => {
  const { token, hash } = createAdminLoginToken();
  const env = { REGARDLESS_ADMIN_LOGIN_TOKEN_SHA256: hash };
  expect(adminLoginTokenConfigured(env)).toBe(true);
  expect(token).toHaveLength(43);
  expect(hash).toHaveLength(64);
  expect(hasAdminLoginToken(token, env)).toBe(true);
  expect(hasAdminLoginToken(token, {})).toBe(false);
  expect(hasAdminLoginToken(createAdminLoginToken().token, env)).toBe(false);
  expect(hasAdminLoginToken(token, { ...env, REGARDLESS_AGENT_TOKEN: token })).toBe(false);
});
