/** Remove whole-word profanity from chat text without rewriting paths or place-name substrings. */
const profanity = /(?<![\p{L}\p{N}])(?:f[u*@][c*@]k(?:s|ed|er|ers|ing|head|heads)?|motherfuck(?:er|ers|ing)?|bullshit(?:s|ting)?|shit(?:s|ty|ting|head|heads|show)?|asshole(?:s)?|jackass(?:es)?|dumbass(?:es)?|badass(?:es)?|bitch(?:es|y|ing)?|bastard(?:s)?|goddamn(?:ed)?|damn(?:ed|it)?|piss(?:es|ed|ing)?|dickhead(?:s)?|cock(?:s|sucker|suckers)?|cunt(?:s)?|twat(?:s)?|wank(?:er|ers|ing)?|crap(?:py)?|wtf|stfu)(?![\p{L}\p{N}])/giu;
export function cleanAskLanguage(input) {
  if (typeof input !== "string" || !input) return "";
  return input.replace(profanity, "").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([,.;:!?])/g, "$1").trim();
}

export const askDictationPrefix = "*dictation*: ";
export function askPromptText(text, dictated) {
  return dictated ? askDictationPrefix + text : text;
}
export function validAskPrompt(text) {
  if(typeof text!=="string" || !text.trim())return false;
  return text.startsWith(askDictationPrefix)
    ? text.slice(askDictationPrefix.length).trim().length>0 && text.length<=600+askDictationPrefix.length
    : text.length<=600;
}
