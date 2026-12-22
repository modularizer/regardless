import test from "node:test";
import assert from "node:assert/strict";
import { publicBrowserGeminiKey } from "./browser-gemini-config.mjs";
const fake = "AQ.fixture_not_a_real_api_credential";
test("ignores private keys, demands explicit exposure opt-in, and never echoes invalid input", () => {
  assert.equal(publicBrowserGeminiKey({ GEMINI_API_KEY: fake }), "");
  assert.throws(() => publicBrowserGeminiKey({REGARDLESS_PUBLIC_GEMINI_KEY:fake}), /visible/);
  assert.equal(publicBrowserGeminiKey({REGARDLESS_PUBLIC_GEMINI_KEY:fake,REGARDLESS_ACKNOWLEDGE_GEMINI_KEY_IS_PUBLIC:"1"}),fake);
  assert.throws(() => publicBrowserGeminiKey({REGARDLESS_PUBLIC_GEMINI_KEY:"fake",REGARDLESS_ACKNOWLEDGE_GEMINI_KEY_IS_PUBLIC:"1"}),
    err=>!err.message.includes("fake"));
});
