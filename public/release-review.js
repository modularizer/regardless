const status = document.querySelector("#release-status"),
  list = document.querySelector("#release-list"),
  auth = document.querySelector("#release-auth");
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
async function review(body) {
  try {
    const r = await fetch("./api/admin/release-review", {
      cache: "no-store",
      credentials: "same-origin",
      ...(body
        ? { method: "POST", headers: { "Content-Type": "application/json", "X-Regardless-Local": "1" }, body: JSON.stringify(body) }
        : {}),
    });
    const data = await r.json();
    auth.hidden = r.status !== 401;
    if (!r.ok) throw Error(data.error || "Release review is unavailable.");
    list.replaceChildren();
    for (const item of data.items) {
      const row = el("section", undefined, "card release-row"),
        verb = item.action === "merge" ? "Merge" : "Deploy",
        title = el("h2", verb + " PR #" + item.prNumber);
      if (item.pullRequestUrl) {
        const href = new URL(item.pullRequestUrl);
        if (href.origin === "https://github.com") {
          const a = el("a", title.textContent);
          a.href = href.href;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          title.replaceChildren(a);
        }
      }
      row.append(title, el("small", item.agentId + " · " + item.profileId + " · " + item.phase), el("code", item.expectedSha));
      if (item.phase === "pending") {
        const actions = el("div", undefined, "release-actions"),
          approve = el("button", "Approve " + verb.toLowerCase()),
          deny = el("button", "Reject", "secondary");
        for (const [b, value] of [
          [approve, true],
          [deny, false],
        ]) {
          b.type = "button";
          b.addEventListener("click", () => {
            approve.disabled = true;
            deny.disabled = true;
            void review({ id: item.id, approve: value }).finally(() => {
              approve.disabled = false;
              deny.disabled = false;
            });
          });
        }
        actions.append(approve, deny);
        row.append(actions);
      }
      list.append(row);
    }
    status.textContent = data.items.length ? "Check the PR and exact commit before approving." : "No release requests.";
  } catch (error) {
    status.textContent = error.message;
  }
}
document.querySelector("#release-refresh").addEventListener("click", () => void review());
void review();
