// ============================================================
// FB Group Monitor v2.0 - Popup Script
// ============================================================

const DEFAULT_KEYWORDS = ["jual","wts","2016","sell","selling","wtb","dijual","fs","forsale"];

let allSellers  = [];
let allGroups   = [];
let currentKeywords = [...DEFAULT_KEYWORDS];
let sellerFilter = "all";     // all | pending | contacted
let groupFilterId = "";       // group ID or ""
let searchQuery   = "";

// ============================================================
// TAB NAVIGATION
// ============================================================
document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById(`tab-${tab.dataset.tab}`).classList.add("active");
  });
});

// ============================================================
// HELPERS
// ============================================================
function escHtml(t) {
  if (!t) return "";
  return String(t)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;")
    .replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

function timeAgo(iso) {
  const d = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (d < 60)   return `${d}d lalu`;
  if (d < 3600) return `${Math.floor(d/60)}m lalu`;
  if (d < 86400)return `${Math.floor(d/3600)}j lalu`;
  return `${Math.floor(d/86400)}hr lalu`;
}

function isToday(iso) {
  const d = new Date(iso), n = new Date();
  return d.getDate()===n.getDate() && d.getMonth()===n.getMonth() && d.getFullYear()===n.getFullYear();
}

function getMessengerLink(profileLink) {
  if (!profileLink) return null;
  try {
    const url = new URL(profileLink);
    const id = url.searchParams.get("id");
    if (id) return `https://www.facebook.com/messages/t/${id}`;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length && !["groups","pages","profile.php"].includes(parts[0])) {
      return `https://www.facebook.com/messages/t/${parts[0]}`;
    }
  } catch(e){}
  return null;
}

function getGroupName(groupId) {
  const g = allGroups.find(g => g.id === groupId);
  return g ? g.name : groupId;
}

// ============================================================
// LOAD DATA FROM STORAGE
// ============================================================
async function loadAll() {
  const local = await chrome.storage.local.get(["sellers","detectedGroups"]);
  allSellers = local.sellers || [];
  allGroups  = local.detectedGroups || [];
  renderDashboard();
  renderSellers();
  renderGroups();
  updateGroupFilter();
  updateHeaderBadge();
}

// Listen for real-time updates
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  if (changes.sellers)       allSellers = changes.sellers.newValue || [];
  if (changes.detectedGroups) allGroups  = changes.detectedGroups.newValue || [];
  renderDashboard();
  renderSellers();
  renderGroups();
  updateGroupFilter();
  updateHeaderBadge();
});

// ============================================================
// HEADER BADGE
// ============================================================
function updateHeaderBadge() {
  const pending = allSellers.filter(s => !s.contacted).length;
  const badge = document.getElementById("newBadge");
  if (pending > 0) {
    badge.textContent = `${pending} baru`;
    badge.style.display = "inline-block";
  } else {
    badge.style.display = "none";
  }
}

// ============================================================
// DASHBOARD
// ============================================================
function renderDashboard() {
  const today   = allSellers.filter(s => isToday(s.detectedAt)).length;
  const pending = allSellers.filter(s => !s.contacted).length;
  const active  = allGroups.filter(g => g.active !== false).length;

  document.getElementById("statTotal").textContent   = allSellers.length;
  document.getElementById("statToday").textContent   = today;
  document.getElementById("statGroups").textContent  = active;
  document.getElementById("statPending").textContent = pending;
  document.getElementById("monitorDesc").textContent =
    active > 0
      ? `Memantau ${active} dari ${allGroups.length} grup yang terdeteksi`
      : "Buka halaman grup FB untuk mulai memantau";

  const dot = document.getElementById("statusDot");
  dot.classList.toggle("off", active === 0);
}

document.getElementById("clearAllBtn").addEventListener("click", async () => {
  if (confirm("Hapus semua data penjual yang tersimpan? Aksi ini tidak bisa dibatalkan.")) {
    await chrome.storage.local.set({ sellers: [] });
    allSellers = [];
    renderDashboard();
    renderSellers();
    updateHeaderBadge();
  }
});

// ============================================================
// SELLERS
// ============================================================
function getFilteredSellers() {
  let list = [...allSellers];

  // Filter status
  if (sellerFilter === "pending")   list = list.filter(s => !s.contacted);
  if (sellerFilter === "contacted") list = list.filter(s => s.contacted);

  // Filter grup
  if (groupFilterId) list = list.filter(s => s.groupId === groupFilterId);

  // Search
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    list = list.filter(s =>
      s.author.toLowerCase().includes(q) ||
      (s.groupName||"").toLowerCase().includes(q) ||
      s.message.toLowerCase().includes(q)
    );
  }

  return list;
}

function renderSellers() {
  const list = getFilteredSellers();
  const el   = document.getElementById("sellersList");

  if (list.length === 0) {
    el.innerHTML = `
      <div class="empty">
        <div class="empty-icon">🔍</div>
        <p>${allSellers.length === 0
          ? "Belum ada penjual terdeteksi.<br/>Buka tab grup FB untuk mulai memantau."
          : "Tidak ada hasil untuk filter ini."
        }</p>
      </div>`;
    return;
  }

  el.innerHTML = list.map(s => {
    const messengerLink = getMessengerLink(s.profileLink);
    const groupName     = getGroupName(s.groupId) || s.groupName || s.groupId;
    const isDone        = s.contacted;

    return `
    <div class="seller-card ${isDone ? "contacted" : ""}" data-id="${escHtml(s.id)}">
      ${isDone ? '<span class="contacted-label">✓ Dihubungi</span>' : ""}
      <div class="s-row1">
        <div class="s-name">${escHtml(s.author)}</div>
        <div class="s-time">${timeAgo(s.detectedAt)}</div>
      </div>
      <div class="s-group">🏘️ ${escHtml(groupName)}</div>
      <div class="s-msg">${escHtml(s.message)}</div>
      <div class="s-keywords">
        ${(s.keywords||[]).map(k=>`<span class="kw-badge">${escHtml(k)}</span>`).join("")}
      </div>
      <div class="s-actions">
        ${messengerLink
          ? `<a class="btn-act btn-messenger" href="${escHtml(messengerLink)}" target="_blank">💬 Chat</a>`
          : ""}
        ${s.postLink
          ? `<a class="btn-act btn-post" href="${escHtml(s.postLink)}" target="_blank">📄 Post</a>`
          : ""}
        ${s.profileLink
          ? `<a class="btn-act btn-profile" href="${escHtml(s.profileLink)}" target="_blank">👤 Profil</a>`
          : ""}
        <button class="btn-act btn-done ${isDone ? "checked" : ""}" data-seller-id="${escHtml(s.id)}">
          ${isDone ? "✓ Sudah" : "○ Tandai"}
        </button>
      </div>
    </div>`;
  }).join("");

  // Mark as contacted
  el.querySelectorAll(".btn-done").forEach(btn => {
    btn.addEventListener("click", () => markContacted(btn.dataset.sellerId));
  });
}

async function markContacted(id) {
  const idx = allSellers.findIndex(s => s.id === id);
  if (idx === -1) return;
  allSellers[idx].contacted = !allSellers[idx].contacted;
  await chrome.storage.local.set({ sellers: allSellers });
  renderSellers();
  renderDashboard();
  updateHeaderBadge();
}

// Filter pills
document.querySelectorAll(".pill[data-filter]").forEach(pill => {
  pill.addEventListener("click", () => {
    document.querySelectorAll(".pill[data-filter]").forEach(p => p.classList.remove("active"));
    pill.classList.add("active");
    sellerFilter = pill.dataset.filter;
    renderSellers();
  });
});

// Search
document.getElementById("searchInput").addEventListener("input", e => {
  searchQuery = e.target.value.trim();
  renderSellers();
});

// Group filter select
document.getElementById("groupFilter").addEventListener("change", e => {
  groupFilterId = e.target.value;
  renderSellers();
});

function updateGroupFilter() {
  const sel = document.getElementById("groupFilter");
  const cur = sel.value;
  sel.innerHTML = `<option value="">Semua Grup</option>` +
    allGroups.map(g => `<option value="${escHtml(g.id)}">${escHtml(g.name)}</option>`).join("");
  sel.value = cur;
}

// ============================================================
// GROUPS
// ============================================================
function renderGroups() {
  const el = document.getElementById("groupsList");

  if (allGroups.length === 0) {
    el.innerHTML = `
      <div class="no-groups">
        <div style="font-size:32px;margin-bottom:10px;">🔍</div>
        <p>Belum ada grup terdeteksi.<br/>
        Buka halaman grup FB di tab Chrome,<br/>
        extension akan otomatis mendeteksinya.</p>
      </div>`;
    return;
  }

  el.innerHTML = allGroups.map(g => {
    const isActive = g.active !== false;
    const count    = g.postCount || 0;
    const last     = g.lastSeen ? timeAgo(g.lastSeen) : "—";
    return `
    <div class="group-card">
      <div style="font-size:18px; flex-shrink:0">${isActive ? "🟢" : "⚫"}</div>
      <div class="group-info">
        <div class="group-name" title="${escHtml(g.name)}">${escHtml(g.name)}</div>
        <div class="group-meta">${count} penjual terdeteksi · terakhir ${last}</div>
      </div>
      <div class="group-actions">
        <a class="btn-open-group" href="${escHtml(g.url)}" target="_blank">Buka</a>
        <label class="toggle-wrap" title="${isActive ? "Klik untuk nonaktifkan" : "Klik untuk aktifkan"}">
          <input type="checkbox" class="group-toggle" data-id="${escHtml(g.id)}" ${isActive ? "checked" : ""} />
          <div class="toggle-track"></div>
        </label>
      </div>
    </div>`;
  }).join("");

  el.querySelectorAll(".group-toggle").forEach(cb => {
    cb.addEventListener("change", () => toggleGroup(cb.dataset.id, cb.checked));
  });
}

async function toggleGroup(id, active) {
  const g = allGroups.find(g => g.id === id);
  if (!g) return;
  g.active = active;
  await chrome.storage.local.set({ detectedGroups: allGroups });
  renderGroups();
  renderDashboard();
}

// Manual add group by URL
document.getElementById("addGroupBtn").addEventListener("click", addGroupByUrl);
document.getElementById("groupUrlInput").addEventListener("keydown", e => {
  if (e.key === "Enter") addGroupByUrl();
});

async function addGroupByUrl() {
  const raw = document.getElementById("groupUrlInput").value.trim();
  if (!raw) return;

  const match = raw.match(/facebook\.com\/groups\/([^/?#]+)/);
  if (!match) {
    alert("URL tidak valid. Contoh: https://www.facebook.com/groups/namgrup");
    return;
  }
  const groupId = match[1];
  if (allGroups.find(g => g.id === groupId)) {
    alert("Grup sudah ada dalam daftar.");
    return;
  }

  allGroups.push({
    id:         groupId,
    name:       groupId,
    url:        `https://www.facebook.com/groups/${groupId}`,
    active:     true,
    postCount:  0,
    detectedAt: new Date().toISOString(),
    lastSeen:   null
  });

  await chrome.storage.local.set({ detectedGroups: allGroups });
  document.getElementById("groupUrlInput").value = "";
  renderGroups();
  renderDashboard();
}

// ============================================================
// SETTINGS — KEYWORD MANAGER
// ============================================================
function renderKeywords() {
  const cloud = document.getElementById("kwCloud");
  cloud.innerHTML = currentKeywords.length === 0
    ? `<span style="color:var(--text3);font-size:11px">Belum ada keyword...</span>`
    : currentKeywords.map(kw => `
        <div class="kw-chip">
          ${escHtml(kw)}
          <span class="remove" data-kw="${escHtml(kw)}" title="Hapus">×</span>
        </div>`).join("");

  cloud.querySelectorAll(".remove").forEach(btn => {
    btn.addEventListener("click", () => {
      currentKeywords = currentKeywords.filter(k => k !== btn.dataset.kw);
      renderKeywords();
    });
  });

  document.getElementById("kwCount").textContent = `${currentKeywords.length} keyword aktif`;
}

function addKeyword(raw) {
  const kw = raw.trim().toLowerCase();
  if (!kw) return;
  if (currentKeywords.includes(kw)) {
    showAlert("Keyword sudah ada!", "err");
    return;
  }
  currentKeywords.push(kw);
  renderKeywords();
  document.getElementById("kwInput").value = "";
}

document.getElementById("addKwBtn").addEventListener("click", () =>
  addKeyword(document.getElementById("kwInput").value));
document.getElementById("kwInput").addEventListener("keydown", e => {
  if (e.key === "Enter") addKeyword(e.target.value);
});
document.getElementById("resetKwBtn").addEventListener("click", () => {
  if (confirm("Reset keyword ke bawaan?")) {
    currentKeywords = [...DEFAULT_KEYWORDS];
    renderKeywords();
  }
});

// ============================================================
// SETTINGS — LOAD & SAVE
// ============================================================
async function loadSettings() {
  const cfg = await chrome.storage.sync.get(["telegramToken","telegramChatId","keywords"]);
  document.getElementById("telegramToken").value  = cfg.telegramToken  || "";
  document.getElementById("telegramChatId").value = cfg.telegramChatId || "";
  currentKeywords = cfg.keywords?.length ? cfg.keywords : [...DEFAULT_KEYWORDS];
  renderKeywords();
}

document.getElementById("saveBtn").addEventListener("click", async () => {
  const token  = document.getElementById("telegramToken").value.trim();
  const chatId = document.getElementById("telegramChatId").value.trim();

  if (!token || !chatId) {
    showAlert("Token dan Chat ID Telegram wajib diisi!", "err");
    return;
  }
  if (currentKeywords.length === 0) {
    showAlert("Minimal 1 keyword harus ada!", "err");
    return;
  }

  await chrome.storage.sync.set({ telegramToken: token, telegramChatId: chatId, keywords: currentKeywords });
  showAlert("Pengaturan berhasil disimpan! ✓", "ok");
});

function showAlert(msg, type) {
  const el = document.getElementById("saveAlert");
  el.textContent = msg;
  el.className = `alert ${type}`;
  setTimeout(() => { el.className = "alert"; }, 3000);
}

// ============================================================
// TEST / DEBUG BUTTON
// ============================================================
document.getElementById("testScanBtn").addEventListener("click", async () => {
  const btn = document.getElementById("testScanBtn");
  const result = document.getElementById("testResult");

  btn.disabled = true;
  btn.textContent = "⏳ Scanning...";
  result.style.display = "block";
  result.innerHTML = `<span style="color:var(--text3)">Menghubungi tab Facebook...</span>`;

  try {
    // Ambil tab aktif
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab) {
      result.innerHTML = `<span class="err">❌ Tidak ada tab aktif ditemukan.</span>`;
      return;
    }
    if (!tab.url?.includes("facebook.com/groups")) {
      result.innerHTML = `
        <span class="err">❌ Tab aktif bukan halaman grup FB.</span><br>
        <span>URL aktif: <code style="color:#aaa">${escHtml(tab.url?.slice(0,60) || "—")}</code></span><br><br>
        <span class="warn">Cara test:</span><br>
        1. Buka tab Facebook grup yang ingin dipantau<br>
        2. Pastikan URL-nya: <code>facebook.com/groups/...</code><br>
        3. Klik tombol ini lagi`;
      return;
    }

    // Kirim pesan ke content script
    chrome.tabs.sendMessage(tab.id, { type: "FORCE_SCAN" }, (response) => {
      if (chrome.runtime.lastError) {
        result.innerHTML = `
          <span class="err">❌ Content script tidak merespons.</span><br><br>
          Kemungkinan penyebab:<br>
          • Extension belum di-reload setelah update<br>
          • Di Brave: klik <strong>Refresh</strong> di <code>brave://extensions</code><br>
          • Halaman FB perlu di-refresh (Ctrl+R)<br>
          • Brave memblokir script — pastikan extension diizinkan`;
        return;
      }
      if (!response) {
        result.innerHTML = `<span class="err">❌ Tidak ada respons dari halaman.</span><br>Coba refresh halaman FB dulu (Ctrl+R), lalu klik tombol ini lagi.`;
        return;
      }

      const { articles, autoDivs, groupId, isActive, keywords, matched } = response;
      const statusClass = isActive ? "ok" : "warn";

      result.innerHTML = `
        <span class="${statusClass}">${isActive ? "✅ Extension berjalan di grup ini" : "⚠️ Grup ini sedang NONAKTIF"}</span><br>
        <strong>Grup:</strong> ${escHtml(groupId)}<br>
        <strong>Artikel [role=article] ditemukan:</strong> ${articles}<br>
        <strong>Div teks ditemukan:</strong> ${autoDivs}<br>
        <strong>Post cocok keyword:</strong> ${matched > 0 ? `<span class="ok">${matched} post baru terdeteksi!</span>` : "0 (tidak ada yang cocok)"}<br>
        <strong>Keyword aktif:</strong> ${keywords.map(k=>`<code style="color:var(--green)">${escHtml(k)}</code>`).join(" ")}<br><br>
        ${articles === 0 ? `<span class="warn">⚠️ Tidak ada artikel terdeteksi — kemungkinan FB belum load atau selektor tidak cocok. Scroll sedikit di halaman FB lalu coba lagi.</span>` : ""}
        ${articles > 0 && matched === 0 ? `<span class="warn">⚠️ Post ditemukan tapi tidak ada yang cocok keyword. Pastikan postingan mengandung salah satu keyword di atas.</span>` : ""}
        ${matched > 0 ? `<span class="ok">Cek tab Penjual untuk melihat hasilnya!</span>` : ""}`;

      // Refresh data
      loadAll();
    });

  } catch(err) {
    result.innerHTML = `<span class="err">❌ Error: ${escHtml(err.message)}</span>`;
  } finally {
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = "🔍 Uji Sekarang — Test Deteksi di Tab Aktif";
    }, 3000);
  }
});

// ============================================================
// INIT
// ============================================================
loadAll();
loadSettings();
