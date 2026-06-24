class GroupPicker {
  constructor(container) {
    this.container = container;
    this.groups = [];
    this.monitorAll = false;
  }

  render() {
    this.container.innerHTML = `
      <div class="panel-section" style="margin-bottom:12px;">
        <div class="glass-panel" style="flex:1; margin:0; display:flex; justify-content:space-between; align-items:center; padding:12px 16px;">
          <span style="font-weight:600;">Monitor All Discovered Groups</span>
          <label class="toggle-switch">
            <input type="checkbox" id="toggle-monitor-all">
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="panel-toolbar">
        <input type="text" id="group-search" placeholder="Filter groups..." class="input-field input-sm">
        <button id="btn-refresh-groups" class="btn btn-secondary btn-sm" title="Refresh list">🔄</button>
      </div>

      <div id="group-list" class="group-list scrollable-list" style="max-height: 250px;"></div>
      
      <div id="group-empty" class="empty-state" style="display:none; padding:20px;">
        <span class="empty-icon">👥</span>
        <p>No groups discovered yet</p>
        <p style="font-size:0.75rem; margin-top:8px;">Visit FB groups to auto-discover them.</p>
      </div>

      <div class="settings-section mt-3">
        <h3 class="section-header">➕ Add Group Manually</h3>
        <div class="flex-row gap-2">
          <input type="text" id="add-group-url" class="input-field input-sm" placeholder="https://facebook.com/groups/...">
          <button id="btn-add-group" class="btn btn-primary btn-sm">Add</button>
        </div>
      </div>
    `;

    this.attachListeners();
    this.loadFromStorage();
  }

  attachListeners() {
    document.getElementById('toggle-monitor-all').addEventListener('change', (e) => {
      this.monitorAll = e.target.checked;
      chrome.storage.local.set({ monitorAll: this.monitorAll });
      this.renderList(document.getElementById('group-search').value);
    });

    document.getElementById('group-search').addEventListener('input', (e) => {
      this.renderList(e.target.value);
    });

    document.getElementById('btn-refresh-groups').addEventListener('click', () => {
      const btn = document.getElementById('btn-refresh-groups');
      btn.style.animation = 'spin 1s linear infinite';
      chrome.runtime.sendMessage({ type: 'AUTO_DISCOVER_GROUPS' }, (response) => {
        btn.style.animation = '';
        if (response && response.success) {
          // The storage.onChanged listener will trigger renderList automatically
        }
      });
    });

    document.getElementById('btn-add-group').addEventListener('click', () => {
      const input = document.getElementById('add-group-url');
      const url = input.value.trim();
      if (!url) return;

      // Basic extraction logic
      let groupId = url;
      const match = url.match(/groups\/([^/?]+)/);
      if (match) groupId = match[1];

      const newGroup = {
        groupId: groupId,
        name: `Group ${groupId}`,
        url: url.startsWith('http') ? url : `https://facebook.com/groups/${groupId}`,
        active: true,
        lastScan: null,
        postCount: 0
      };

      this.groups.unshift(newGroup);
      chrome.storage.local.set({ groups: this.groups }, () => {
        input.value = '';
        this.renderList();
      });
    });

    // Listen for storage changes specifically for groups
    chrome.storage.onChanged.addListener((changes, namespace) => {
      if (namespace === 'local' && changes.groups) {
        this.groups = changes.groups.newValue || [];
        this.renderList(document.getElementById('group-search').value);
      }
    });
  }

  loadFromStorage() {
    chrome.storage.local.get(['groups', 'monitorAll'], (data) => {
      this.groups = data.groups || [];
      this.monitorAll = !!data.monitorAll;
      
      document.getElementById('toggle-monitor-all').checked = this.monitorAll;
      this.renderList();
    });
  }

  renderList(filter = '') {
    const list = document.getElementById('group-list');
    const empty = document.getElementById('group-empty');
    list.innerHTML = '';

    let filtered = this.groups;
    if (filter) {
      const lower = filter.toLowerCase();
      filtered = this.groups.filter(g => (g.name || '').toLowerCase().includes(lower) || (g.groupId || '').toLowerCase().includes(lower));
    }

    if (filtered.length === 0) {
      list.style.display = 'none';
      empty.style.display = 'flex';
      return;
    }

    list.style.display = 'flex';
    empty.style.display = 'none';

    filtered.forEach(group => {
      const item = document.createElement('div');
      item.className = 'group-item';
      
      const lastScan = group.lastScan ? timeAgo(group.lastScan) : 'Never';
      // If monitorAll is true, individual toggles might be visually overridden, but let's keep them functional
      const isChecked = this.monitorAll ? true : group.active;
      const disabledAttr = this.monitorAll ? 'disabled' : '';

      item.innerHTML = `
        <div class="group-info">
          <div class="group-name" title="${escapeHtml(group.name)}">${escapeHtml(group.name)}</div>
          <div class="group-meta">
            <span>🕒 ${lastScan}</span>
            <span class="badge">${group.postCount || 0} posts</span>
          </div>
        </div>
        <div style="display: flex; gap: 8px; align-items: center;">
          <label class="toggle-switch" style="${this.monitorAll ? 'opacity:0.5;' : ''}">
            <input type="checkbox" class="group-toggle" data-id="${escapeHtml(group.groupId)}" ${isChecked ? 'checked' : ''} ${disabledAttr}>
            <span class="toggle-slider"></span>
          </label>
          <button class="btn btn-danger btn-sm btn-delete-group" data-id="${escapeHtml(group.groupId)}" title="Delete Group" style="padding: 4px 8px; font-size: 12px;">🗑️</button>
        </div>
      `;

      list.appendChild(item);
    });

    // Attach toggle listeners
    list.querySelectorAll('.group-toggle').forEach(toggle => {
      toggle.addEventListener('change', (e) => {
        const id = e.target.getAttribute('data-id');
        const isActive = e.target.checked;
        const groupIndex = this.groups.findIndex(g => g.groupId === id);
        if (groupIndex > -1) {
          this.groups[groupIndex].active = isActive;
          chrome.storage.local.set({ groups: this.groups });
        }
      });
    });

    // Attach delete listeners
    list.querySelectorAll('.btn-delete-group').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        this.groups = this.groups.filter(g => g.groupId !== id);
        chrome.storage.local.set({ groups: this.groups });
      });
    });
  }
}
