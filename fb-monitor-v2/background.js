// ============================================================
// FB Group Monitor v2.0 - Background Service Worker
// ============================================================

// ---- Ambil link Messenger dari profil FB ----
function getMessengerLink(profileLink) {
  if (!profileLink) return null;
  try {
    const url = new URL(profileLink);
    const idParam = url.searchParams.get("id");
    if (idParam) return `https://www.facebook.com/messages/t/${idParam}`;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length > 0 && !["groups", "pages", "profile.php"].includes(parts[0])) {
      return `https://www.facebook.com/messages/t/${parts[0]}`;
    }
  } catch (e) {}
  return null;
}

// ---- Escape Markdown untuk Telegram ----
function escapeMarkdown(text) {
  if (!text) return "";
  return String(text).replace(/([_*[\]()~`>#+=|{}.!\\-])/g, "\\$1");
}

// ---- Kirim notifikasi ke Telegram ----
async function sendToTelegram(post) {
  const config = await chrome.storage.sync.get(["telegramToken", "telegramChatId"]);
  const token = config.telegramToken;
  const chatId = config.telegramChatId;
  if (!token || !chatId) return;

  const messengerLink = getMessengerLink(post.profileLink);
  const lines = [
    `🚨 *Penjual Akun Terdeteksi\\!*`,
    ``,
    `👤 *Nama:* ${escapeMarkdown(post.author)}`,
    `🏘️ *Grup:* ${escapeMarkdown(post.groupName)}`,
    `🔑 *Keyword:* ${escapeMarkdown(post.keywords.join(", "))}`,
    ``,
    `💬 *Pesan:*`,
    escapeMarkdown(post.message.slice(0, 280)),
    ``,
  ];
  if (post.postLink)     lines.push(`📄 [Lihat Post](${post.postLink})`);
  if (post.profileLink)  lines.push(`👤 [Profil FB](${post.profileLink})`);
  if (messengerLink)     lines.push(`💬 [Chat Messenger](${messengerLink})`);
  lines.push(``, `🕐 ${new Date(post.detectedAt).toLocaleString("id-ID")}`);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: lines.join("\n"),
        parse_mode: "MarkdownV2",
        disable_web_page_preview: false
      })
    });
    const data = await res.json();
    if (!data.ok) console.error("[FB Monitor] Telegram error:", data.description);
    else console.log("[FB Monitor] Notifikasi terkirim!");
  } catch (err) {
    console.error("[FB Monitor] Gagal kirim Telegram:", err);
  }
}

// ---- Simpan post ke storage ----
async function savePost(post) {
  const local = await chrome.storage.local.get(["sellers", "detectedGroups"]);
  const sellers = local.sellers || [];
  const groups  = local.detectedGroups || [];

  // Skip duplikat
  if (sellers.some(s => s.id === post.id)) return false;

  // Resolve nama grup dari ID
  const grp = groups.find(g => g.id === post.groupId);
  if (grp) {
    post.groupName = grp.name;
    grp.postCount = (grp.postCount || 0) + 1;
    grp.lastActivity = new Date().toISOString();
  }

  sellers.unshift({ ...post, contacted: false });
  if (sellers.length > 500) sellers.splice(500);

  await chrome.storage.local.set({ sellers, detectedGroups: groups });
  console.log("[FB Monitor] Post disimpan:", post.author);
  return true;
}

// ---- Daftarkan / update grup ----
async function registerGroup(groupInfo) {
  const local = await chrome.storage.local.get(["detectedGroups"]);
  const groups = local.detectedGroups || [];
  const idx = groups.findIndex(g => g.id === groupInfo.id);

  if (idx === -1) {
    groups.push({
      id:          groupInfo.id,
      name:        groupInfo.name || groupInfo.id,
      url:         groupInfo.url,
      active:      true,
      postCount:   0,
      detectedAt:  new Date().toISOString(),
      lastSeen:    new Date().toISOString()
    });
  } else {
    if (groupInfo.name && groupInfo.name !== groupInfo.id) {
      groups[idx].name = groupInfo.name;
    }
    groups[idx].url      = groupInfo.url || groups[idx].url;
    groups[idx].lastSeen = new Date().toISOString();
  }

  await chrome.storage.local.set({ detectedGroups: groups });
}

// ---- Listener pesan dari content.js ----
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  if (message.type === "NEW_SELLER_DETECTED") {
    savePost(message.data).then(saved => {
      if (saved) {
        sendToTelegram(message.data);
        chrome.notifications.create(`seller_${message.data.id}`, {
          type:     "basic",
          iconUrl:  "icon.png",
          title:    `🚨 ${message.data.author}`,
          message:  `${message.data.groupName}: ${message.data.message.slice(0, 90)}`,
          priority: 2
        });
      }
    });
    sendResponse({ status: "ok" });
  }

  if (message.type === "REGISTER_GROUP") {
    registerGroup(message.data).then(() => sendResponse({ status: "ok" }));
  }

  return true; // async response
});

console.log("[FB Monitor v2] Background service worker aktif.");
