// ============================================================
// FB Group Monitor v2.1 - Content Script (FIXED)
// Selektor lebih robust, pakai innerText sebagai fallback utama
// ============================================================

const DEFAULT_KEYWORDS = ["jual","wts","2016","sell","selling","wtb","dijual","fs","forsale"];
let KEYWORDS    = [...DEFAULT_KEYWORDS];
let groupStatus = {};
let currentGroupId  = null;
let isActive    = true;

const detectedIds = new Set();

// ============================================================
// INIT
// ============================================================
async function init() {
  const match = window.location.pathname.match(/\/groups\/([^/]+)/);
  if (!match) return;
  currentGroupId = match[1];

  const cfg = await chrome.storage.sync.get(["keywords"]);
  if (cfg.keywords?.length) KEYWORDS = cfg.keywords;

  const local = await chrome.storage.local.get(["detectedGroups"]);
  (local.detectedGroups || []).forEach(g => { groupStatus[g.id] = g.active !== false; });
  isActive = groupStatus[currentGroupId] !== false;

  setTimeout(registerCurrentGroup, 3000);
  startMonitoring();
  setTimeout(injectStatusBadge, 4000);

  console.log(`[FB Monitor v2] Init di grup: ${currentGroupId}, aktif: ${isActive}`);
}

// ============================================================
// REGISTER GRUP
// ============================================================
async function registerCurrentGroup() {
  const name =
    document.querySelector('[data-pagelet="GroupsTopChrome"] h1')?.innerText?.trim() ||
    document.querySelector("h1")?.innerText?.trim() ||
    document.title.replace(/\s*[|\-—]\s*Facebook\s*$/, "").trim() ||
    currentGroupId;

  chrome.runtime.sendMessage({
    type: "REGISTER_GROUP",
    data: {
      id:   currentGroupId,
      name: name,
      url:  `https://www.facebook.com/groups/${currentGroupId}`
    }
  });
  console.log(`[FB Monitor v2] Grup terdaftar: "${name}" (${currentGroupId})`);
}

// ============================================================
// MONITORING
// ============================================================
function startMonitoring() {
  setTimeout(scanPosts, 3500);

  const observer = new MutationObserver(() => {
    if (isActive) scanPosts();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

// ============================================================
// SCAN — SELEKTOR ROBUST
// ============================================================
function scanPosts() {
  if (!isActive) return;

  // Coba berbagai selektor untuk menemukan artikel/post
  const articles = [
    ...document.querySelectorAll('[role="article"]'),
    ...document.querySelectorAll('[data-pagelet*="FeedUnit"]'),
  ];

  // Deduplicate berdasarkan elemen
  const unique = [...new Set(articles)];

  let totalFound = 0;
  let totalMatched = 0;

  unique.forEach(post => {
    // ---- Ambil teks post ----
    const text = extractText(post);
    if (!text || text.length < 5) return;
    totalFound++;

    // ---- Cek keyword ----
    const matched = getMatchedKeywords(text);
    if (!matched.length) return;
    totalMatched++;

    // ---- Ambil data penulis ----
    const author      = extractAuthor(post);
    const postId      = generateId(author, text);

    if (detectedIds.has(postId)) return;
    detectedIds.add(postId);

    const profileLink = extractProfileLink(post);
    const postLink    = extractPostLink(post);
    const fullText    = extractFullText(post) || text;

    console.log(`[FB Monitor v2] ✅ TERDETEKSI: "${author}" — keywords: ${matched.join(", ")}`);

    chrome.runtime.sendMessage({
      type: "NEW_SELLER_DETECTED",
      data: {
        id:          postId,
        author,
        profileLink,
        postLink,
        groupId:     currentGroupId,
        groupName:   currentGroupId,
        message:     fullText.slice(0, 600),
        detectedAt:  new Date().toISOString(),
        keywords:    matched,
        contacted:   false
      }
    });
  });

  if (unique.length > 0) {
    console.log(`[FB Monitor v2] Scan: ${unique.length} artikel ditemukan, ${totalFound} ada teks, ${totalMatched} cocok keyword`);
  }

  return { articles: unique.length, withText: totalFound, matched: totalMatched };
}

// ============================================================
// EXTRACT HELPERS — MULTI-FALLBACK
// ============================================================

/**
 * Ambil teks utama post.
 * Urutan prioritas: data-attribute khusus → semua div[dir="auto"] → innerText penuh
 */
function extractText(post) {
  // Coba selektor spesifik Facebook dulu
  const specific =
    post.querySelector('[data-ad-comet-preview="message"]') ||
    post.querySelector('[data-ad-preview="message"]');
  if (specific) return specific.innerText.toLowerCase();

  // Kumpulkan semua div[dir="auto"] — cara paling reliable di FB saat ini
  const autoDivs = post.querySelectorAll('div[dir="auto"]');
  if (autoDivs.length) {
    return Array.from(autoDivs)
      .map(d => d.innerText)
      .join(" ")
      .toLowerCase();
  }

  // Fallback: teks penuh artikel (termasuk nama, tombol, dll — tapi masih berguna)
  return post.innerText.toLowerCase();
}

/**
 * Ambil teks asli (tidak di-lowercase) untuk disimpan ke storage
 */
function extractFullText(post) {
  const specific =
    post.querySelector('[data-ad-comet-preview="message"]') ||
    post.querySelector('[data-ad-preview="message"]');
  if (specific) return specific.innerText.trim();

  const autoDivs = post.querySelectorAll('div[dir="auto"]');
  if (autoDivs.length) {
    return Array.from(autoDivs)
      .map(d => d.innerText.trim())
      .filter(t => t.length > 10)
      .join("\n");
  }
  return post.innerText.slice(0, 600);
}

function extractAuthor(post) {
  // Coba berbagai struktur heading FB
  const candidates = [
    post.querySelector('h2 a span'),
    post.querySelector('h3 a span'),
    post.querySelector('strong a'),
    post.querySelector('h2 a'),
    post.querySelector('h3 a'),
    post.querySelector('a[role="link"] span[dir="auto"]'),
  ];
  for (const el of candidates) {
    const name = el?.innerText?.trim();
    if (name && name.length > 1 && name.length < 80) return name;
  }
  return "Unknown";
}

function extractProfileLink(post) {
  const el =
    post.querySelector('h2 a[href]') ||
    post.querySelector('h3 a[href]') ||
    post.querySelector('strong a[href]');
  if (!el) return "";
  try {
    const url = new URL(el.href);
    if (url.pathname.includes("profile.php")) {
      return `${url.origin}${url.pathname}?id=${url.searchParams.get("id")}`;
    }
    return `${url.origin}${url.pathname}`;
  } catch {
    return el.href;
  }
}

function extractPostLink(post) {
  const el = post.querySelector(
    'a[href*="/posts/"], a[href*="story_fbid"], a[href*="permalink"]'
  );
  if (!el) return window.location.href;
  try {
    const url = new URL(el.href);
    return `${url.origin}${url.pathname}`;
  } catch {
    return el.href;
  }
}

function getMatchedKeywords(text) {
  return KEYWORDS.filter(kw => text.includes(kw.toLowerCase()));
}

function generateId(author, text) {
  const raw = (author + text.slice(0, 60)).slice(0, 120);
  try { return btoa(encodeURIComponent(raw)).slice(0, 24); }
  catch { return Math.random().toString(36).slice(2, 14); }
}

// ============================================================
// STATUS BADGE
// ============================================================
function injectStatusBadge() {
  if (document.getElementById("fbm-badge")) return;
  const badge = document.createElement("div");
  badge.id = "fbm-badge";
  badge.title = `FB Monitor: ${isActive ? "Aktif ✅" : "Nonaktif ⚫"}`;
  badge.style.cssText = `
    position:fixed; bottom:80px; right:16px;
    width:12px; height:12px; border-radius:50%;
    background:${isActive ? "#22c55e" : "#6b7280"};
    z-index:99999; box-shadow:0 0 0 2px rgba(0,0,0,.5),0 0 8px ${isActive ? "#22c55e88" : "transparent"};
    cursor:default; transition:background .3s;
  `;
  document.body.appendChild(badge);
}

// ============================================================
// LISTEN FROM POPUP (Tombol "Uji Sekarang")
// ============================================================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "FORCE_SCAN") {
    console.log("[FB Monitor v2] Force scan dipicu dari popup...");
    const result = scanPosts();
    // Hitung manual karena scan() mungkin undefined
    const articles = document.querySelectorAll('[role="article"]').length;
    const autoDivs = document.querySelectorAll('[role="article"] div[dir="auto"]').length;
    sendResponse({
      success:   true,
      articles,
      autoDivs,
      groupId:   currentGroupId,
      isActive,
      keywords:  KEYWORDS,
      matched:   result?.matched || 0,
    });
    return true;
  }

  if (msg.type === "GET_STATUS") {
    sendResponse({ isActive, groupId: currentGroupId, keywords: KEYWORDS });
    return true;
  }
});

// ============================================================
// STORAGE CHANGES (real-time toggle)
// ============================================================
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.keywords?.newValue) {
    KEYWORDS = changes.keywords.newValue;
  }
  if (area === "local" && changes.detectedGroups?.newValue) {
    const groups = changes.detectedGroups.newValue;
    groups.forEach(g => { groupStatus[g.id] = g.active !== false; });
    isActive = groupStatus[currentGroupId] !== false;
    const badge = document.getElementById("fbm-badge");
    if (badge) {
      badge.style.background = isActive ? "#22c55e" : "#6b7280";
      badge.title = `FB Monitor: ${isActive ? "Aktif ✅" : "Nonaktif ⚫"}`;
    }
  }
});

// ============================================================
// START
// ============================================================
init();
