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
const tunnelMount = document.querySelector("#tunnel-share");
if (tunnelMount) void mountTunnelShare(tunnelMount);

function qrSvg(text, size = 210) {
  const make = window.qrcode;
  if (typeof make !== "function") return null;
  const qr = make(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const count = qr.getModuleCount();
  const margin = 4;
  const total = count + margin * 2;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR code for " + text.slice(0, 80));
  svg.style.background = "#fff";
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  let d = "";
  for (let row = 0; row < count; row++)
    for (let col = 0; col < count; col++) if (qr.isDark(row, col)) d += `M${col + margin} ${row + margin}h1v1h-1z`;
  path.setAttribute("d", d);
  path.setAttribute("fill", "#000");
  svg.append(path);
  return svg;
}

async function mountTunnelShare(mount) {
  const data = await request("tunnel").catch(() => null);
  if (!data?.server) return;
  mount.hidden = false;
  const title = el("h2", "Share access");
  title.id = "tunnel-share-title";
  const info = el("p", "Server: " + data.server, "ai-review-hint");
  mount.append(title, info);
  if (data.otpauth) {
    const otp = el("div", undefined, "tunnel-otp");
    otp.style.cssText = "margin:1rem 0;padding:1rem;border:1px solid #c9d3c6;border-radius:.75rem;";
    const otpTitle = el("h3", "Google Authenticator enrollment");
    const otpQr = qrSvg(data.otpauth);
    const otpText = el("p", "Scan this QR code in Google Authenticator. Keep it private.", "ai-review-hint");
    if (otpQr) otp.append(otpTitle, otpQr, otpText);
    mount.append(otp);
  } else {
    mount.append(el("p", "Set REGARDLESS_TUNNEL_TOTP_SECRET with npm run tunnel:setup to enable OTP pairing.", "ai-review-hint"));
  }
  const actions = el("div", "ai-review-actions");
  const access = button("New access link", false);
  const admin = button("New admin link");
  actions.append(access, admin);
  const output = el("div", undefined, "tunnel-link");
  mount.append(actions, output);
  async function create(scope) {
    output.replaceChildren(el("p", "Creating link…"));
    try {
      const result = await request("tunnel-invite", { body: { access: scope } });
      const link = result.link;
      const qr = qrSvg(link, 230);
      const copy = button("Copy link", false);
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(link);
          copy.textContent = "Copied";
        } catch {
          copy.textContent = "Select the link to copy";
        }
      });
      const note = el(
        "p",
        "Scan this QR code, or send the link. The recipient needs the Google Authenticator code. This link works until " +
          new Date(result.expiresAt).toLocaleString() +
          ".",
        "ai-review-hint",
      );
      const area = el("textarea", link);
      area.readOnly = true;
      area.rows = 3;
      area.style.cssText = "width:100%;box-sizing:border-box;font:13px ui-monospace,monospace;margin:.5rem 0;";
      area.setAttribute("aria-label", "Connection link");
      output.replaceChildren(...(qr ? [qr] : []), copy, area, note);
    } catch (error) {
      output.replaceChildren(el("p", error instanceof Error ? error.message : "Could not create a link."));
    }
  }
  access.addEventListener("click", () => void create("access"));
  admin.addEventListener("click", () => void create("admin"));
}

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
