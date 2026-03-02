(() => {
  const APP_ID = "war-whatsapp-reminder";
  if (document.getElementById(APP_ID)) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function throttle(fn, ms) {
    let last = 0;
    return (...args) => {
      const now = Date.now();
      if (now - last >= ms) {
        last = now;
        fn(...args);
      }
    };
  }

  // ---- State ----
  let selectedMsg = null; // { msgId, preview } | null
  let onMsgSelected = () => {};

  // ---- Chat title detection (multi-strategy) ----

  function looksLikeParticipantList(text) {
    if (!text) return false;
    const parts = text.split(",");
    if (parts.length < 3) return false;
    const allShort = parts.every((p) => p.trim().length <= 25);
    return allShort;
  }

  function getActiveChatTitle() {
    const strategies = [
      // WhatsApp Web data-testid for the conversation/group title
      () => {
        const el = document.querySelector(
          '#main header [data-testid="conversation-title"]'
        );
        return el?.textContent?.trim() || el?.getAttribute("title")?.trim() || null;
      },
      () => {
        const el = document.querySelector(
          '[data-testid="conversation-info-header-chat-title"]'
        );
        return el?.textContent?.trim() || null;
      },
      // span[title] in main header, but skip participant lists
      () => {
        const el = document.querySelector("#main header span[title]");
        const t = el?.getAttribute("title")?.trim();
        if (t && !looksLikeParticipantList(t)) return t;
        return null;
      },
      () => {
        for (const el of document.querySelectorAll(
          '#main header span[dir="auto"]'
        )) {
          const t = (el.textContent || "").trim();
          if (t && t.length >= 2 && t.length <= 60 && !looksLikeParticipantList(t))
            return t;
        }
        return null;
      },
      () => {
        const headers = document.querySelectorAll("header");
        for (let i = 1; i < headers.length; i++) {
          const el = headers[i].querySelector("span[title]");
          const t = el?.getAttribute("title")?.trim();
          if (t && t.length >= 2 && !looksLikeParticipantList(t)) return t;
        }
        return null;
      },
      () => {
        const headers = document.querySelectorAll("header");
        for (let i = 1; i < headers.length; i++) {
          for (const el of headers[i].querySelectorAll('span[dir="auto"]')) {
            const t = (el.textContent || "").trim();
            if (t && t.length >= 2 && t.length <= 60 && !looksLikeParticipantList(t))
              return t;
          }
        }
        return null;
      },
    ];
    for (const fn of strategies) {
      const r = fn();
      if (r) return r;
    }
    return null;
  }

  function getChatKey() {
    const hash = location.hash || "";
    const phoneMatch = hash.match(/(\d{7,15})/);
    if (phoneMatch) return `phone:${phoneMatch[1]}`;

    const mainRow = document.querySelector(
      '#main [data-id], [data-testid="conversation-panel-wrapper"]'
    );
    const dataId = mainRow?.getAttribute("data-id");
    if (dataId) return `jid:${dataId}`;

    return `title:${getActiveChatTitle() || "unknown"}`;
  }

  // ---- Message data extraction ----
  function getMessageData(rowEl) {
    const msgId = rowEl.getAttribute("data-id");
    if (!msgId) return null;

    const textEl =
      rowEl.querySelector(".selectable-text span") ||
      rowEl.querySelector('[data-testid="msg-text"]') ||
      rowEl.querySelector('span[dir="ltr"]');

    const fullText = textEl?.textContent?.trim() || "";
    const preview = fullText
      ? fullText.length > 100
        ? fullText.slice(0, 100) + "…"
        : fullText
      : "(media / attachment)";

    return { msgId, preview };
  }

  // ---- Toast ----
  function showToast(text, duration = 3000) {
    let toast = document.querySelector(".war-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "war-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.classList.add("war-toast-show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(
      () => toast.classList.remove("war-toast-show"),
      duration
    );
  }

  // ---- Scroll-to-message ----
  function scrollToMessage(msgId) {
    if (!msgId) return false;
    const el = document.querySelector(`[data-id="${CSS.escape(msgId)}"]`);
    if (!el) return false;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("war-highlight");
    setTimeout(() => el.classList.remove("war-highlight"), 2500);
    return true;
  }

  // ---- Due-at helpers ----
  function dueIn(minutes) {
    return Date.now() + minutes * 60 * 1000;
  }

  function tomorrowAt9() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  }

  function fmtDue(ts) {
    const d = new Date(ts);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const isTomorrow = d.toDateString() === tomorrow.toDateString();
    const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (isToday) return `today at ${time}`;
    if (isTomorrow) return `tomorrow at ${time}`;
    return d.toLocaleDateString([], { day: "numeric", month: "short" }) + ` ${time}`;
  }

  // ---- Save follow-up ----
  async function saveFollowUp({ dueAt, note }) {
    const title = getActiveChatTitle() || "Unknown chat";
    const chatKey = getChatKey();

    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const item = {
      id,
      title,
      chatKey,
      msgId: selectedMsg?.msgId || null,
      msgPreview: selectedMsg?.preview || null,
      note: note || "",
      dueAt,
      status: "open",
      createdAt: Date.now(),
    };

    const data = await chrome.storage.local.get({ followups: [] });
    const followups = data.followups || [];
    followups.push(item);
    await chrome.storage.local.set({ followups });

    const resp = await chrome.runtime.sendMessage({
      type: "SCHEDULE_ALARM",
      payload: { id, dueAt },
    });
    if (resp && !resp.ok) {
      console.warn("[WA Reminder] alarm scheduling failed:", resp.error);
    }

    return item;
  }

  // ---- Listen for messages from popup / background ----
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "GOTO_MESSAGE") {
      const found = scrollToMessage(msg.payload?.msgId);
      if (!found) {
        showToast("Messaggio non visibile. Scorri nella chat per caricarlo.");
      }
      sendResponse({ ok: true, found });
      return false;
    }
  });

  // ---- Main card UI ----
  function mountUI() {
    const root = document.createElement("div");
    root.id = APP_ID;

    root.innerHTML = `
      <button class="war-toggle" id="warToggle" title="Mostra/Nascondi">▼</button>
      <div class="war-card" id="warCard">
        <div class="war-title">WhatsApp Reminder</div>

        <div class="war-row">
          <div class="war-label">Chat</div>
          <div class="war-chat" id="warChat">—</div>
        </div>

        <div class="war-selected-msg" id="warSelectedMsg" style="display:none">
          <div class="war-selected-msg-body">
            <div class="war-selected-msg-label">📌 Messaggio</div>
            <div class="war-selected-msg-text" id="warMsgPreview"></div>
          </div>
          <button class="war-selected-msg-clear" id="warClearMsg" title="Rimuovi selezione">✕</button>
        </div>

        <div class="war-row war-buttons">
          <button class="war-btn war-btn-primary" id="war5m">5 minutes</button>
          <button class="war-btn war-btn-secondary" id="war1h">1 hour</button>
          <button class="war-btn war-btn-accent" id="war9am">Tomorrow 9:00</button>
        </div>

        <div class="war-row">
          <textarea class="war-note" id="warNote" placeholder="Nota opzionale"></textarea>
        </div>

        <div class="war-row war-mini">
          <span id="warStatus">Pronto</span>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    const chatEl = root.querySelector("#warChat");
    const statusEl = root.querySelector("#warStatus");
    const noteEl = root.querySelector("#warNote");
    const card = root.querySelector("#warCard");
    const toggleBtn = root.querySelector("#warToggle");
    const selectedMsgEl = root.querySelector("#warSelectedMsg");
    const msgPreviewEl = root.querySelector("#warMsgPreview");
    const clearMsgBtn = root.querySelector("#warClearMsg");

    // Collapse / expand
    let collapsed = false;
    toggleBtn.addEventListener("click", () => {
      collapsed = !collapsed;
      card.style.display = collapsed ? "none" : "";
      toggleBtn.textContent = collapsed ? "▲" : "▼";
      toggleBtn.title = collapsed ? "Mostra Reminder" : "Nascondi Reminder";
    });

    // Clear selected message
    clearMsgBtn.addEventListener("click", () => {
      selectedMsg = null;
      selectedMsgEl.style.display = "none";
      statusEl.textContent = "Pronto";
    });

    // Called when user clicks ⏰ on a message
    onMsgSelected = (data) => {
      selectedMsg = data;
      msgPreviewEl.textContent = `"${data.preview}"`;
      selectedMsgEl.style.display = "flex";
      if (collapsed) {
        collapsed = false;
        card.style.display = "";
        toggleBtn.textContent = "▼";
      }
      statusEl.textContent = "Messaggio selezionato — scegli durata";
    };

    async function doFollowUp(dueAt) {
      if (!getActiveChatTitle()) {
        statusEl.textContent = "Apri prima una chat";
        return;
      }
      try {
        statusEl.textContent = "Salvo…";
        const item = await saveFollowUp({ dueAt, note: noteEl.value });
        const msgHint = item.msgId ? " 📌" : "";
        statusEl.textContent = `✓ ${item.title} — ${fmtDue(dueAt)}${msgHint}`;
        noteEl.value = "";
        selectedMsg = null;
        selectedMsgEl.style.display = "none";
      } catch (e) {
        console.error(e);
        statusEl.textContent = "Errore nel salvataggio";
      }
    }

    root.querySelector("#war5m").addEventListener("click", () => doFollowUp(dueIn(5)));
    root.querySelector("#war1h").addEventListener("click", () => doFollowUp(dueIn(60)));
    root.querySelector("#war9am").addEventListener("click", () => doFollowUp(tomorrowAt9()));

    // Chat label update
    let lastDebugLog = 0;
    setInterval(() => {
      const t = getActiveChatTitle();
      chatEl.textContent = t || "— (apri una chat)";
      if (!t && Date.now() - lastDebugLog > 10000) {
        lastDebugLog = Date.now();
        console.debug(
          "[WA Reminder] chat detection miss —",
          "#main exists:",
          !!document.querySelector("#main"),
          "| headers:",
          document.querySelectorAll("header").length
        );
      }
    }, 1000);
  }

  // ---- Floating ⏰ button on message hover ----
  function mountMessageButton() {
    const btn = document.createElement("button");
    btn.className = "war-msg-btn";
    btn.innerHTML = "⏰";
    btn.title = "Aggiungi reminder per questo messaggio";
    btn.style.display = "none";
    document.body.appendChild(btn);

    let currentRow = null;

    const reposition = throttle((e) => {
      const row = e.target.closest("#main [data-id]");
      if (row) {
        currentRow = row;
        const rect = row.getBoundingClientRect();
        btn.style.display = "flex";
        btn.style.top = `${rect.top + 4}px`;
        btn.style.left = `${rect.right - 40}px`;
      } else if (
        !e.target.closest(".war-msg-btn") &&
        !e.target.closest("#" + APP_ID)
      ) {
        btn.style.display = "none";
        currentRow = null;
      }
    }, 80);

    document.addEventListener("mousemove", reposition);

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (!currentRow) return;
      const data = getMessageData(currentRow);
      if (!data) {
        showToast("Non riesco a leggere questo messaggio.");
        return;
      }
      onMsgSelected(data);
    });
  }

  // ---- Boot ----
  const boot = async () => {
    for (let i = 0; i < 30; i++) {
      if (document.querySelector("div#app, header, canvas")) break;
      await sleep(500);
    }
    mountUI();
    mountMessageButton();
  };

  boot();
})();
