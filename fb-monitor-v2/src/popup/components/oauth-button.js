class OAuthButton {
  constructor(container) {
    this.container = container;
    this.webhookURL = '';
    this.channelName = '';
  }

  render() {
    this.container.innerHTML = `
      <div class="glass-panel discord-panel">
        <h3 class="section-header" style="color:var(--accent-secondary)">
          <span style="font-size:1.1rem; margin-right:6px;">🔗</span> Discord Connection
        </h3>
        
        <div id="discord-status-area" class="mb-3">
          <!-- Status injected here -->
        </div>

        <button id="btn-discord-connect" class="btn btn-primary btn-full mb-3">
          Connect Discord
        </button>

        <details class="manual-setup-details">
          <summary class="text-muted" style="font-size:0.8rem; cursor:pointer; outline:none;">Manual Webhook Setup</summary>
          <div class="mt-3">
            <div class="flex-row gap-2 mb-2">
              <input type="password" id="webhook-url-input" class="input-field input-sm" placeholder="https://discord.com/api/webhooks/...">
              <button id="btn-webhook-toggle" class="btn btn-secondary btn-sm" title="Show/Hide">👁️</button>
            </div>
            <div class="btn-group" style="margin:0;">
              <button id="btn-webhook-test" class="btn btn-secondary btn-sm">Test</button>
              <button id="btn-webhook-save" class="btn btn-secondary btn-sm" style="color:var(--success)">Save</button>
            </div>
          </div>
        </details>
        
        <div id="discord-alerts" class="mt-2"></div>
      </div>
    `;

    this.attachListeners();
    this.loadFromStorage();
  }

  attachListeners() {
    document.getElementById('btn-discord-connect').addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'DISCORD_OAUTH_INIT' }, (response) => {
        if (response && response.success) {
          showAlert('discord-alerts', 'success', 'Connected successfully!');
          this.loadFromStorage();
        } else {
          showAlert('discord-alerts', 'error', 'OAuth failed or cancelled');
        }
      });
    });

    const urlInput = document.getElementById('webhook-url-input');
    document.getElementById('btn-webhook-toggle').addEventListener('click', () => {
      urlInput.type = urlInput.type === 'password' ? 'text' : 'password';
    });

    document.getElementById('btn-webhook-save').addEventListener('click', () => {
      const url = urlInput.value.trim();
      chrome.storage.local.set({ webhookURL: url }, () => {
        showAlert('discord-alerts', 'success', 'Webhook saved');
        this.loadFromStorage();
      });
    });

    document.getElementById('btn-webhook-test').addEventListener('click', () => {
      const url = urlInput.value.trim() || this.webhookURL;
      if (!url) {
        showAlert('discord-alerts', 'warning', 'No webhook URL provided');
        return;
      }
      chrome.runtime.sendMessage({ type: 'WEBHOOK_TEST', url }, (response) => {
        if (response && response.success) {
          showAlert('discord-alerts', 'success', 'Test message sent!');
        } else {
          showAlert('discord-alerts', 'error', 'Test failed: ' + (response?.error || 'Unknown error'));
        }
      });
    });
  }

  loadFromStorage() {
    chrome.storage.local.get(['webhookURL', 'discordChannel'], (data) => {
      this.webhookURL = data.webhookURL || '';
      this.channelName = data.discordChannel || '';
      
      document.getElementById('webhook-url-input').value = this.webhookURL;
      this.updateStatusUI();
    });
  }

  updateStatusUI() {
    const statusArea = document.getElementById('discord-status-area');
    const connectBtn = document.getElementById('btn-discord-connect');

    if (this.webhookURL) {
      statusArea.innerHTML = `
        <div class="alert alert-success" style="margin:0;">
          <span style="font-size:1.2rem;">✅</span>
          <div style="flex:1;">
            <div style="font-weight:600; color:#fff;">Connected</div>
            <div style="font-size:0.7rem; color:var(--text-secondary);">${escapeHtml(this.channelName) || 'Webhook configured'}</div>
          </div>
          <button id="btn-discord-disconnect" class="btn btn-danger btn-sm" style="padding:4px 8px;">Disconnect</button>
        </div>
      `;
      connectBtn.style.display = 'none';

      document.getElementById('btn-discord-disconnect').addEventListener('click', () => {
        chrome.storage.local.remove(['webhookURL', 'discordChannel'], () => {
          this.webhookURL = '';
          this.channelName = '';
          document.getElementById('webhook-url-input').value = '';
          this.updateStatusUI();
        });
      });
    } else {
      statusArea.innerHTML = `
        <div class="alert" style="background:rgba(255,255,255,0.05); border:1px dashed var(--border); margin:0;">
          <span style="font-size:1.2rem;">❌</span>
          <div style="font-weight:600;">Not connected</div>
        </div>
      `;
      connectBtn.style.display = 'inline-flex';
    }
  }
}
