/** The static build cannot keep a provider credential secret. Never read the server's GEMINI_API_KEY. */
export function publicBrowserGeminiKey(env = process.env) {
  const key = env.REGARDLESS_PUBLIC_GEMINI_KEY?.trim() ?? "";
  if (!key) return "";
  if (env.REGARDLESS_ACKNOWLEDGE_GEMINI_KEY_IS_PUBLIC !== "1")
    throw new Error("The Gemini key will be visible to anyone with the static build. Enable only after expressly accepting exposure.");
  if (!/^(?:AIza[\w-]{35}|AQ\.[\w.-]{20,500})$/.test(key))
    throw new Error("REGARDLESS_PUBLIC_GEMINI_KEY is not a recognized Gemini key format.");
  return key;
}
