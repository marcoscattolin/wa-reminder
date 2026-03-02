let currentFilter = "active";

function fmtTime(ms) {
  return new Date(ms).toLocaleString();
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function badgeClass(status) {
  if (status === "due") return "badge-due";
  if (status === "done") return "badge-done";
  return "badge-open";
}

async function load() {
  const { followups = [] } = await chrome.storage.local.get({ followups: [] });
  followups.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));

  const filtered = followups.filter((f) => {
    if (currentFilter === "active") return f.status !== "done";
    if (currentFilter === "done") return f.status === "done";
    return true;
  });

  const list = document.getElementById("list");
  list.innerHTML = "";

  if (!filtered.length) {
    list.innerHTML = `<div class="empty">Nessun reminder${currentFilter === "active" ? " da fare" : ""}.</div>`;
    return;
  }

  for (const f of filtered) {
    const el = document.createElement("div");
    el.className = `item status-${f.status || "open"}`;

    const isDone = f.status === "done";
    const isDue = f.status === "due";
    const hasMsg = !!f.msgId;

    el.innerHTML = `
      <div class="top">
        <div class="title">${escapeHtml(f.title || "Chat")}</div>
        <span class="badge ${badgeClass(f.status)}">${escapeHtml(f.status || "open")}</span>
      </div>
      ${hasMsg ? `<div class="msg-preview">📌 "${escapeHtml(f.msgPreview || "")}"</div>` : ""}
      <div class="meta">Scadenza: ${fmtTime(f.dueAt)}${isDue ? " ⚠️" : ""}</div>
      ${f.note ? `<div class="note">📝 ${escapeHtml(f.note)}</div>` : ""}
      <div class="actions">
        ${!isDone ? `<button class="btn-done" data-action="done" data-id="${f.id}">✓ Fatto</button>` : ""}
        ${hasMsg ? `<button class="btn-goto" data-action="goto" data-msgid="${escapeHtml(f.msgId)}">↗ Vai al messaggio</button>` : ""}
        <button class="btn-delete" data-action="delete" data-id="${f.id}">✕ Elimina</button>
      </div>
    `;

    el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "done") markDone(btn.dataset.id);
      if (action === "delete") deleteItem(btn.dataset.id);
      if (action === "goto") gotoMessage(btn.dataset.msgid);
    });

    list.appendChild(el);
  }
}

async function markDone(id) {
  const data = await chrome.storage.local.get({ followups: [] });
  const followups = data.followups || [];
  const item = followups.find((x) => x.id === id);
  if (!item) return;
  item.status = "done";
  await chrome.storage.local.set({ followups });
  await load();
}

async function deleteItem(id) {
  const data = await chrome.storage.local.get({ followups: [] });
  let followups = data.followups || [];
  followups = followups.filter((x) => x.id !== id);
  await chrome.storage.local.set({ followups });
  await chrome.alarms.clear(`followup:${id}`).catch(() => {});
  await load();
}

async function gotoMessage(msgId) {
  try {
    await chrome.runtime.sendMessage({
      type: "GOTO_MESSAGE",
      payload: { msgId },
    });
  } catch (e) {
    console.warn("goto failed:", e);
  }
}

// Filter tabs
document.getElementById("filters").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-filter]");
  if (!btn) return;
  currentFilter = btn.dataset.filter;
  for (const b of document.querySelectorAll(".filter-btn")) {
    b.classList.toggle("active", b === btn);
  }
  load();
});

load();
