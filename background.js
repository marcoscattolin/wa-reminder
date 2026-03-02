chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "SCHEDULE_ALARM") {
    const { id, dueAt } = msg.payload || {};
    if (!id || !dueAt) {
      sendResponse({ ok: false, error: "missing id or dueAt" });
      return false;
    }
    chrome.alarms.create(`followup:${id}`, { when: dueAt });
    sendResponse({ ok: true });
    return false;
  }

  if (msg?.type === "GOTO_MESSAGE") {
    handleGotoMessage(msg.payload).then(sendResponse);
    return true; // keep channel open for async response
  }
});

async function handleGotoMessage({ msgId } = {}) {
  const tabs = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
  if (!tabs.length) {
    await chrome.tabs.create({ url: "https://web.whatsapp.com/" });
    return { ok: true, found: false };
  }

  const tab = tabs[0];
  await chrome.tabs.update(tab.id, { active: true });
  try {
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch (_) {
    /* may lack permission – non-critical */
  }

  if (!msgId) return { ok: true, found: false };

  try {
    const resp = await chrome.tabs.sendMessage(tab.id, {
      type: "GOTO_MESSAGE",
      payload: { msgId },
    });
    return { ok: true, found: resp?.found ?? false };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm?.name?.startsWith("followup:")) return;

  const id = alarm.name.split("followup:")[1];
  const data = await chrome.storage.local.get({ followups: [] });
  const followups = data.followups || [];

  const item = followups.find((f) => f.id === id);
  if (!item || item.status === "done") return;

  chrome.notifications.create(`n:${id}`, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "WhatsApp Reminder",
    message: `It's time to follow up: ${item.title}${item.note ? " — " + item.note : ""}`,
  });

  item.status = "due";
  await chrome.storage.local.set({ followups });
});

chrome.notifications.onClicked.addListener(async (notifId) => {
  if (!notifId.startsWith("n:")) return;
  await chrome.tabs.create({ url: "https://web.whatsapp.com/" });
});
