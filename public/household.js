/** Per-tab household selection and explicit same-origin private record requests. */
const key = "regardless.household.active.v1",
  primary = "self-hosted";
const profileId = (value) =>
  typeof value === "string" && (value === primary || /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value));
function read(store) {
  try {
    return window[store].getItem(key);
  } catch {
    return null;
  }
}
function write(store, value) {
  try {
    window[store].setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
const tab = read("sessionStorage"),
  last = read("localStorage");
const selected = profileId(tab) ? tab : profileId(last) ? last : primary;
if (typeof window !== "undefined") write("sessionStorage", selected);
export const activeProfile = () => selected;
function sameOrigin(value) {
  const input = value instanceof Request ? value.url : String(value);
  const url = new URL(input, globalThis.document?.baseURI ?? location.href);
  if (url.origin !== location.origin || url.username || url.password) throw new TypeError("Profile requests must stay on this site.");
  return url;
}
export function profileFetch(url, options = {}) {
  sameOrigin(url);
  const headers = new Headers(options.headers ?? (url instanceof Request ? url.headers : undefined));
  headers.set("X-Regardless-Profile", selected);
  return fetch(url, { ...options, headers });
}
export function personalMedia(value) {
  const url = sameOrigin(value);
  url.searchParams.set("profile", selected);
  return url.pathname + url.search;
}
export async function listHouseholdProfiles() {
  const reply = await fetch("./householdProfiles", { headers: { Accept: "application/json" } });
  if (!reply.ok) throw new Error("Profiles aren’t available. Check the local archive setup.");
  const data = await reply.json();
  if (!Array.isArray(data.profiles)) throw new Error("Profiles are temporarily unavailable.");
  return data.profiles;
}

const relations = [
  ["other", "Not set"],
  ["wife", "Wife"],
  ["husband", "Husband"],
  ["partner", "Partner"],
  ["child", "Child"],
];
const relationName = (id) => relations.find(([value]) => value === id)?.[1] ?? "";
const personIcon = (name) => {
  const node = document.createElement("span");
  node.className = "household-avatar";
  node.setAttribute("aria-hidden", "true");
  node.textContent =
    name
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => Array.from(part)[0])
      .join("")
      .toLocaleUpperCase() || "◉";
  return node;
};
function el(tag, cls, value) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value !== undefined) node.textContent = value;
  return node;
}
function control(label, cls, action) {
  const button = el("button", cls, label);
  button.type = "button";
  if (action) button.addEventListener("click", action);
  return button;
}
export function pencilIcon() {
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  const stroke = document.createElementNS(ns, "path");
  stroke.setAttribute("d", "m4 16-.9 4.9 4.9-.9L19.5 8.5a2.8 2.8 0 0 0-4-4L4 16Zm10-10 4 4");
  icon.append(stroke);
  return icon;
}
function build(host) {
  const label = el("span", "household-current", "Profiles");
  const open = control(undefined, "household-trigger");
  open.setAttribute("aria-haspopup", "dialog");
  open.setAttribute("aria-label", "Switch household profile");
  open.append(personIcon(), label);
  const caret = el("span", "household-caret");
  caret.setAttribute("aria-hidden", "true");
  open.append(caret);
  host.append(open);
  const dialog = el("dialog", "household-dialog");
  dialog.setAttribute("aria-labelledby", "household-title");
  const head = el("header", "household-head"),
    words = el("div");
  words.append(el("p", "household-kicker", "YOUR HOUSEHOLD"));
  const title = el("h2", null, "Who’s here?");
  title.id = "household-title";
  words.append(title);
  const close = control("×", "household-close", () => dialog.close());
  close.setAttribute("aria-label", "Close profiles");
  head.append(words, close);
  const content = el("div", "household-content");
  const status = el("p", "household-status");
  status.setAttribute("role", "status");
  dialog.append(head, content, status);
  document.body.append(dialog);
  let profiles = [],
    busy = false;
  const select = (id) => {
    if (id === selected) {
      dialog.close();
      return;
    }
    const inTab = write("sessionStorage", id);
    if (!inTab && !write("localStorage", id)) {
      status.textContent = "This browser is blocking profile selection.";
      return;
    }
    if (inTab) write("localStorage", id);
    location.reload();
  };
  const paintTrigger = () => {
    const active = profiles.find((profile) => profile.id === selected);
    if (!active) return;
    label.textContent = active.name;
    open.firstElementChild.replaceWith(personIcon(active.name));
    open.setAttribute("aria-label", "Switch household profile: " + active.name);
  };
  function showList(editing) {
    title.textContent = "Who’s here?";
    content.replaceChildren(el("p", "household-intro", "Separate wardrobes, reports, and weather logs under one account."));
    const list = el("ul", "household-list");
    for (const profile of profiles) {
      const row = el("li", "household-row");
      if (editing?.id === profile.id) {
        row.classList.add("household-row-editing");
        row.append(editor(profile));
        list.append(row);
        continue;
      }
      const current = profile.id === selected;
      const pick = control(undefined, "household-person", () => select(profile.id));
      if (current) {
        pick.setAttribute("aria-current", "true");
        row.classList.add("household-row-current");
      }
      const info = el("span", "household-info");
      info.append(el("strong", null, profile.name));
      const relationship =
        profile.id === primary ? "Primary profile" : profile.relationship === "other" ? "" : relationName(profile.relationship);
      if (relationship) info.append(el("small", null, relationship));
      pick.append(personIcon(profile.name), info);
      if (current) pick.append(el("span", "household-badge", "Active"));
      const edit = control(undefined, "household-pencil", () => {
        status.textContent = "";
        showList(profile);
        content.querySelector("#household-name")?.focus();
      });
      edit.setAttribute("aria-label", "Edit " + profile.name);
      edit.append(pencilIcon());
      row.append(pick, edit);
      list.append(row);
    }
    if (editing === "new") {
      const row = el("li", "household-row household-row-editing");
      row.append(editor());
      list.append(row);
    }
    content.append(
      list,
      ...(editing
        ? []
        : [
            control("+ Add person", "household-main", () => {
              status.textContent = "";
              showList("new");
              content.querySelector("#household-name")?.focus();
            }),
          ]),
      el("p", "household-note", "Switching profiles closes any unsaved drafts."),
    );
  }
  function editor(profile) {
    const form = el("form", "household-form");
    const name = el("input");
    name.id = "household-name";
    name.placeholder = "First name or nickname";
    name.maxLength = 60;
    name.required = true;
    name.autocomplete = "off";
    name.value = profile?.name ?? "";
    name.setAttribute("aria-label", "Name");
    let relationship = relations.some(([id]) => id === profile?.relationship) ? profile.relationship : "other";
    const relationGroup = el("div", "household-relations");
    relationGroup.setAttribute("role", "group");
    relationGroup.setAttribute("aria-label", "Relationship to the primary profile");
    for (const [value, text] of relations) {
      const option = control(text, "household-chip", () => {
        relationship = value;
        for (const sibling of relationGroup.children) sibling.setAttribute("aria-pressed", String(sibling === option));
      });
      option.setAttribute("aria-pressed", String(value === relationship));
      relationGroup.append(option);
    }
    const submit = el("button", "household-main", profile ? "Save profile" : "Add person");
    submit.type = "submit";
    const actions = el("div", "household-actions");
    const cancel = control("Cancel", "household-edit", () => {
      status.textContent = "";
      showList();
    });
    actions.append(cancel, submit);
    const nameRow = el("div", "household-name-row");
    nameRow.append(personIcon(profile?.name), name);
    form.append(nameRow);
    if (profile?.id !== primary) {
      form.append(relationGroup);
    }
    form.append(actions);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy) return;
      if (!name.value.trim()) {
        status.textContent = "Enter a name before saving.";
        name.focus();
        return;
      }
      busy = true;
      submit.disabled = true;
      try {
        const reply = await fetch("./saveHouseholdProfile", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" },
          body: JSON.stringify({ ...(profile ? { id: profile.id } : {}), name: name.value.trim(), relationship }),
        });
        const data = await reply.json();
        if (!reply.ok) throw new Error(data.error ?? "Couldn’t save this profile.");
        if (!profileId(data.id)) throw new Error("The profile was saved but its ID could not be read. Reopen the list.");
        profiles = profile ? profiles.map((person) => (person.id === data.id ? data : person)) : [...profiles, data];
        paintTrigger();
        showList();
        status.textContent = "Saved " + data.name + ".";
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : "Couldn’t save this profile.";
      } finally {
        busy = false;
        submit.disabled = false;
      }
    });
    return form;
  }
  const refresh = async () => {
    try {
      profiles = await listHouseholdProfiles();
      paintTrigger();
      return true;
    } catch (error) {
      if (dialog.open) status.textContent = error.message;
      return false;
    }
  };
  open.addEventListener("click", async () => {
    if (!dialog.open) dialog.showModal();
    status.textContent = "";
    content.replaceChildren(el("p", "household-intro", "Opening your profiles…"));
    if (await refresh()) showList();
    else content.replaceChildren(control("Try again", "household-main", () => open.click()));
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  void refresh();
}
if (typeof document !== "undefined") for (const host of document.querySelectorAll("[data-household]")) build(host);
