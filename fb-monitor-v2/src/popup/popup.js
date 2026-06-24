// Utilities
function timeAgo(timestamp) {
  if (!timestamp) return 'Never';
  const seconds = Math.floor((new Date() - new Date(timestamp)) / 1000);
  let interval = seconds / 31536000;
  if (interval > 1) return Math.floor(interval) + "y ago";
  interval = seconds / 2592000;
  if (interval > 1) return Math.floor(interval) + "mo ago";
  interval = seconds / 86400;
  if (interval > 1) return Math.floor(interval) + "d ago";
  interval = seconds / 3600;
  if (interval > 1) return Math.floor(interval) + "h ago";
  interval = seconds / 60;
  if (interval > 1) return Math.floor(interval) + "m ago";
  return "just now";
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function truncate(str, max) {
  if (!str) return '';
  return str.length > max ? str.substring(0, max - 3) + '...' : str;
}

function showAlert(containerId, type, message) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const alert = document.createElement('div');
  alert.className = `alert alert-${type}`;
  alert.innerHTML = escapeHtml(message);
  container.prepend(alert);
  setTimeout(() => alert.remove(), 3000);
}

// Global state
let logsData = [];

document.addEventListener('DOMContentLoaded', () => {
  // Init tabs
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      tabPanels.forEach(p => p.classList.remove('active'));
      
      btn.classList.add('active');
      const tabId = btn.getAttribute('data-tab');
      document.getElementById(`panel-${tabId}`).classList.add('active');
    });
  });

  // Init components
  if (typeof KeywordInput !== 'undefined') {
    const keywordContainer = document.getElementById('keyword-input-container');
    const keywordInput = new KeywordInput(keywordContainer);
    keywordInput.render();
  }

  if (typeof GroupPicker !== 'undefined') {
    const groupContainer = document.getElementById('group-picker-container');
    const groupPicker = new GroupPicker(groupContainer);
    groupPicker.render();
  }

  if (typeof OAuthButton !== 'undefined') {
    const oauthContainer = document.getElementById('oauth-button-container');
    const oauthButton = new OAuthButton(oauthContainer);
    oauthButton.render();
  }

  // Load basic stats & state
  loadStats();
  loadSettings();
  loadLogs();
  updateStatus();

  // Storage listener for live updates
  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'local') {
      if (changes.isScanning || changes.isPaused) updateStatus();
      if (changes.stats || changes.groups) loadStats();
      if (changes.logs) loadLogs();
    }
  });

  // Dashboard actions
  document.getElementById('btn-test-scan').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SCAN_REQUEST' });
    showAlert('dashboard-alerts', 'success', 'Scan initiated on open FB tabs');
  });

  document.getElementById('btn-quick-toggle').addEventListener('click', (e) => {
    chrome.storage.local.get(['isPaused'], (data) => {
      const isPaused = !data.isPaused;
      chrome.storage.local.set({ isPaused }, () => {
        const btn = e.target;
        btn.textContent = isPaused ? '▶ Resume' : '⏸ Pause';
        btn.className = isPaused ? 'btn btn-primary' : 'btn btn-secondary';
      });
    });
  });

  // Settings actions
  setupThrottleMode();
  setupBatterySaver();
  setupAuthorFilters();
  setupDataManagement();

  // Logs actions
  document.getElementById('log-search').addEventListener('input', (e) => {
    renderLogs(e.target.value);
  });
  
  document.getElementById('btn-clear-logs').addEventListener('click', () => {
    chrome.storage.local.set({ logs: [] }, () => {
      logsData = [];
      renderLogs();
    });
  });
});

// Implementation functions
function updateStatus() {
  chrome.storage.local.get(['isScanning', 'isPaused'], (data) => {
    const indicator = document.getElementById('scanning-status');
    const text = indicator.querySelector('.status-text');
    
    indicator.className = 'status-indicator';
    if (data.isPaused) {
      indicator.classList.add('status-idle');
      text.textContent = 'Paused';
    } else if (data.isScanning) {
      indicator.classList.add('status-active');
      text.textContent = 'Scanning';
    } else {
      indicator.classList.add('status-idle');
      text.textContent = 'Idle';
    }
  });
}

function loadStats() {
  chrome.storage.local.get(['stats', 'groups'], (data) => {
    const stats = data.stats || { totalMatches: 0, todayMatches: 0 };
    const groups = data.groups || [];
    const activeGroups = groups.filter(g => g.active).length;
    
    document.getElementById('stat-total').textContent = stats.totalMatches || 0;
    document.getElementById('stat-today').textContent = stats.todayMatches || 0;
    document.getElementById('stat-groups').textContent = activeGroups;
    document.getElementById('stat-queue').textContent = stats.queueSize || 0;
  });
}

function loadLogs() {
  chrome.storage.local.get(['logs'], (data) => {
    logsData = data.logs || [];
    renderLogs(document.getElementById('log-search').value);
  });
}

function renderLogs(filter = '') {
  const list = document.getElementById('log-list');
  const emptyState = document.getElementById('log-empty');
  list.innerHTML = '';
  
  let filtered = logsData;
  if (filter) {
    const lowerFilter = filter.toLowerCase();
    filtered = logsData.filter(log => 
      (log.groupName && log.groupName.toLowerCase().includes(lowerFilter)) ||
      (log.text && log.text.toLowerCase().includes(lowerFilter))
    );
  }

  if (filtered.length === 0) {
    list.style.display = 'none';
    emptyState.style.display = 'flex';
    return;
  }

  list.style.display = 'flex';
  emptyState.style.display = 'none';

  filtered.forEach(log => {
    const el = document.createElement('div');
    el.className = 'log-entry';
    
    let icon = 'ℹ️';
    if (log.status === 'success') icon = '✅';
    if (log.status === 'error') icon = '❌';
    if (log.status === 'pending') icon = '⏳';
    if (log.status === 'match') icon = '🎯';

    el.innerHTML = `
      <div class="log-icon">${icon}</div>
      <div class="log-content">
        <div class="log-header">
          <span class="log-group" title="${escapeHtml(log.groupName || 'System')}">${escapeHtml(log.groupName || 'System')}</span>
          <span class="log-time">${timeAgo(log.timestamp)}</span>
        </div>
        <div class="log-text">${escapeHtml(truncate(log.text, 60))}</div>
      </div>
    `;
    list.appendChild(el);
  });
}

function loadSettings() {
  chrome.storage.local.get(['batchMode', 'batchMinutes', 'batterySaver', 'authorWhitelist', 'authorBlacklist', 'isPaused'], (data) => {
    // Throttle
    const mode = data.batchMode || 'realtime';
    const radio = document.querySelector(`input[name="batchMode"][value="${mode}"]`);
    if (radio) radio.checked = true;
    document.getElementById('throttle-interval').value = data.batchMinutes || 3;
    document.getElementById('throttle-config').style.display = (mode !== 'realtime') ? 'block' : 'none';

    // Battery
    document.getElementById('toggle-battery').checked = !!data.batterySaver;

    // Authors
    document.getElementById('author-whitelist').value = (data.authorWhitelist || []).join('\n');
    document.getElementById('author-blacklist').value = (data.authorBlacklist || []).join('\n');

    // Quick Toggle init
    const btn = document.getElementById('btn-quick-toggle');
    if (data.isPaused) {
      btn.textContent = '▶ Resume';
      btn.className = 'btn btn-primary';
    }
  });
}

function setupThrottleMode() {
  const radios = document.querySelectorAll('input[name="batchMode"]');
  const config = document.getElementById('throttle-config');
  const intervalInput = document.getElementById('throttle-interval');

  radios.forEach(radio => {
    radio.addEventListener('change', (e) => {
      const mode = e.target.value;
      config.style.display = (mode !== 'realtime') ? 'block' : 'none';
      chrome.storage.local.set({ batchMode: mode });
    });
  });

  intervalInput.addEventListener('change', (e) => {
    chrome.storage.local.set({ batchMinutes: parseInt(e.target.value, 10) || 3 });
  });
}

function setupBatterySaver() {
  document.getElementById('toggle-battery').addEventListener('change', (e) => {
    chrome.storage.local.set({ batterySaver: e.target.checked });
  });
}

function setupAuthorFilters() {
  let debounceTimer;
  const whitelist = document.getElementById('author-whitelist');
  const blacklist = document.getElementById('author-blacklist');

  const saveAuthors = () => {
    const wl = whitelist.value.split('\n').map(s => s.trim()).filter(Boolean);
    const bl = blacklist.value.split('\n').map(s => s.trim()).filter(Boolean);
    chrome.storage.local.set({ authorWhitelist: wl, authorBlacklist: bl });
  };

  whitelist.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(saveAuthors, 500);
  });

  blacklist.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(saveAuthors, 500);
  });
}

function setupDataManagement() {
  document.getElementById('btn-export-settings').addEventListener('click', () => {
    chrome.storage.local.get(null, (items) => {
      // exclude logs from export
      const exportData = { ...items };
      delete exportData.logs;
      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(exportData, null, 2));
      const downloadAnchorNode = document.createElement('a');
      downloadAnchorNode.setAttribute("href", dataStr);
      downloadAnchorNode.setAttribute("download", "groups_watcher_settings.json");
      document.body.appendChild(downloadAnchorNode);
      downloadAnchorNode.click();
      downloadAnchorNode.remove();
    });
  });

  const fileInput = document.getElementById('file-import');
  document.getElementById('btn-import-settings').addEventListener('click', () => {
    fileInput.click();
  });

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const obj = JSON.parse(event.target.result);
        chrome.storage.local.set(obj, () => {
          showAlert('panel-settings', 'success', 'Settings imported successfully!');
          setTimeout(() => location.reload(), 1000);
        });
      } catch (err) {
        showAlert('panel-settings', 'error', 'Invalid JSON file');
      }
    };
    reader.readAsText(file);
  });

  document.getElementById('btn-clear-cache').addEventListener('click', () => {
    if (confirm('Clear cache and reset state? (Settings will be kept)')) {
      chrome.storage.local.get(['webhookURL', 'keywordsConfig', 'groups'], (keep) => {
        chrome.storage.local.clear(() => {
          chrome.storage.local.set(keep, () => {
            showAlert('panel-settings', 'success', 'Cache cleared');
            setTimeout(() => location.reload(), 1000);
          });
        });
      });
    }
  });
}
