import { cleanAskLanguage } from "./home-ask-language.js";
/** Save compact, profile-scoped conversation bookmarks only, never weather snapshots or provider credentials. */
function cleanChat(chat) {
  return { ...chat, messages:chat.messages.map(entry => {
    const text = cleanAskLanguage(entry?.text);
    if (entry?.action) return { ...entry, text, action:{ ...entry.action, summary:cleanAskLanguage(entry.action.summary) } };
    return { ...entry, text };
  }).filter(entry => entry.text) };
}
export function savedWeatherChats(profile) {
  const key = "regardless.home-ask.v1:" + profile;
  const read = () => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return Array.isArray(value)
        ? value
            .filter(
              (item) =>
                typeof item?.id === "string" &&
                typeof item.place === "string" &&
                Number.isFinite(item.updated) &&
                Array.isArray(item.messages),
            )
            .slice(0, 16)
            .map(cleanChat)
        : [];
    } catch {
      return [];
    }
  };
  return {
    byId(id) {
      return read().find(item => item.id === id);
    },
    forPlace(place) {
      return read().filter((item) => item.place === place || item.homeKey === place);
    },
    save(chat) {
      if (!chat.messages.some((item) => item.role === "you")) return true;
      const next = [cleanChat(chat), ...read().filter((item) => item.id !== chat.id)].slice(0, 16);
      try {
        localStorage.setItem(key, JSON.stringify(next));
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** A lookup key for the active place, not a location anonymization or security boundary. */
export function chatPlaceKey(place) {
  let id = 2_166_136_261;
  for (const character of place) id = Math.imul(id ^ character.charCodeAt(0), 16_777_619);
  return (id >>> 0).toString(36);
}

/** An opaque local bookmark, not a share token or server lookup. */
export function weatherChatId(address) {
  const values = address.searchParams.getAll("chat");
  if (values.length !== 1) return null;
  return /^(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[0-9]{13})$/i.test(values[0]) ? values[0] : null;
}
