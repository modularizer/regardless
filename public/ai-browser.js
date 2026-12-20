/** Direct localhost review; approval never launches an installed tool. */
const api = "./api/admin/";
const url = "./ai-tools.html";
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const button = (label, secondary = true) => {
  const b = el("button", label, secondary ? "secondary" : "");
  b.type = "button";
  return b;
};
async function request(path, { body } = {}) {
  const r = await fetch(api + path, {
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json", "X-Regardless-Local": "1" } : {}),
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Couldn’t reach admin settings.");
  return data;
}
for (const mount of document.querySelectorAll("[data-installed-ai]")) void mountTools(mount);

async function mountTools(mount) {
  const standalone = mount.dataset.installedAi === "page";
  const notice = button("Review AI tools");
  notice.classList.add("ai-review-notice");
  notice.setAttribute("aria-haspopup", "dialog");
  const dialog = standalone ? el("section", undefined, "ai-review-sheet") : el("dialog", undefined, "ai-review-sheet");
  const title = el("h2", "AI tools");
  title.id = "ai-review-title";
  dialog.setAttribute("aria-labelledby", title.id);
  const close = button("×");
  close.classList.add("ai-review-close");
  close.setAttribute("aria-label", "Close AI tools");
  const head = el("header", undefined, "ai-review-head");
  const content = el("div", undefined, "ai-review-content");
  const status = el("p", undefined, "ai-review-status");
  status.setAttribute("role", "status");
  head.append(title);
  if (!standalone) head.append(close);
  dialog.append(head, content, status);
  if (standalone) mount.append(dialog);
  else {
    mount.append(notice);
    document.body.append(dialog);
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      if (mount.hidden) (document.querySelector("#ask-plus") ?? document.querySelector("#workspace-place"))?.focus();
    });
    notice.addEventListener("click", () => {
      dialog.showModal();
      void refresh(true);
    });
  }
  let ready = false,
    tools = [],
    busy = false;
  function render() {
    const pending = tools.filter((row) => !row.decidedAt);
    if (!standalone) {
      mount.hidden = !ready || !pending.length;
      notice.textContent = "Review " + pending.length + " AI " + (pending.length === 1 ? "tool" : "tools");
    }
    content.replaceChildren();
    if (ready) {
      const list = el("ul", undefined, "ai-review-list");
      for (const tool of tools) {
        const row = el("li");
        const name = el("strong", tool.label);
        const desc = el("small", tool.approved ? "Approved" : tool.decidedAt ? "Not approved" : "Needs your approval");
        const ident = el("div");
        ident.append(name, desc);
        const actions = el("div", undefined, "ai-review-actions");
        const approve = button(tool.approved ? "Revoke" : "Approve", tool.approved);
        approve.setAttribute("aria-label", (tool.approved ? "Revoke " : "Approve ") + tool.label);
        approve.addEventListener(
          "click",
          () =>
            void mutate(async () => {
              tools = (await request("installed-ai", { body: { id: tool.id, fingerprint: tool.fingerprint, approved: !tool.approved } }))
                .tools;
              return tool.approved ? "Approval revoked." : "Approval saved. No tool was started.";
            }),
        );
        actions.append(approve);
        if (!tool.decidedAt) {
          const decline = button("Decline");
          decline.setAttribute("aria-label", "Decline " + tool.label);
          decline.addEventListener(
            "click",
            () =>
              void mutate(async () => {
                tools = (await request("installed-ai", { body: { id: tool.id, fingerprint: tool.fingerprint, approved: false } })).tools;
                return "Declined.";
              }),
          );
          actions.prepend(decline);
        }
        row.append(ident, actions);
        list.append(row);
      }
      content.append(
        el(
          "p",
          tools.length ? "Approval doesn’t start a tool or share data." : "No supported AI tools found on this server.",
          "ai-review-hint",
        ),
        list,
      );
      const rescan = button("Rescan");
      rescan.addEventListener("click", () => void refresh(true));
      if (standalone) content.append(rescan);
    }
    if (!standalone && dialog.open) {
      const manage = el("a", "Manage tools", "ai-review-manage");
      manage.href = url;
      content.append(manage);
    }
  }
  async function refresh(interactive = false) {
    if (busy) return;
    busy = true;
    try {
      tools = (await request("installed-ai")).tools;
      ready = true;
      status.textContent = "";
      render();
    } catch (error) {
      if (standalone || interactive) {
        render();
        status.textContent = error.message;
      }
    } finally {
      busy = false;
    }
  }
  async function mutate(work) {
    if (busy) return;
    busy = true;
    status.textContent = "Saving…";
    for (const b of content.querySelectorAll("button")) b.disabled = true;
    try {
      status.textContent = await work();
      render();
    } catch (error) {
      status.textContent = error.message;
      try {
        tools = (await request("installed-ai")).tools;
        ready = true;
        render();
      } catch {
        /* Keep the useful failure visible. */
      }
    } finally {
      busy = false;
      for (const b of content.querySelectorAll("button")) b.disabled = false;
    }
  }
  await refresh();
}
