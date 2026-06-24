document.addEventListener('DOMContentLoaded', () => {
  let currentStep = 1;
  const totalSteps = 4;
  
  // State
  let webhookURL = '';
  let discoveredGroups = [];
  
  // Elements
  const steps = document.querySelectorAll('.wizard-step');
  const dots = document.querySelectorAll('.step-dot');
  
  // Navigation
  const showStep = (step) => {
    steps.forEach((el, index) => {
      if (index + 1 === step) {
        el.classList.add('active');
      } else {
        el.classList.remove('active');
      }
    });
    
    dots.forEach((dot, index) => {
      dot.classList.remove('active', 'completed');
      if (index + 1 === step) {
        dot.classList.add('active');
      } else if (index + 1 < step) {
        dot.classList.add('completed');
      }
    });
    
    currentStep = step;
  };
  
  // Buttons setup
  document.getElementById('btn-start').addEventListener('click', () => showStep(2));
  
  document.querySelectorAll('.btn-back').forEach(btn => {
    btn.addEventListener('click', () => {
      if (currentStep > 1) showStep(currentStep - 1);
    });
  });
  
  // Step 2: Discord Setup
  document.getElementById('btn-next-2').addEventListener('click', () => {
    const input = document.getElementById('input-webhook').value.trim();
    if (input) webhookURL = input;
    showStep(3);
  });
  
  document.getElementById('btn-test-webhook').addEventListener('click', async () => {
    const input = document.getElementById('input-webhook').value.trim();
    const statusEl = document.getElementById('webhook-test-status');
    
    if (!input || !input.startsWith('https://discord.com/api/webhooks/')) {
      statusEl.textContent = '❌ Invalid URL format';
      statusEl.style.color = 'var(--danger)';
      return;
    }
    
    statusEl.textContent = '⏳ Testing...';
    statusEl.style.color = 'var(--text-secondary)';
    
    try {
      const response = await chrome.runtime.sendMessage({ type: 'WEBHOOK_TEST', url: input });
      if (response && response.success) {
        statusEl.textContent = '✅ Webhook works!';
        statusEl.style.color = 'var(--success)';
        webhookURL = input;
      } else {
        statusEl.textContent = '❌ Test failed. Check URL.';
        statusEl.style.color = 'var(--danger)';
      }
    } catch (e) {
      statusEl.textContent = '❌ Error connecting to extension.';
      statusEl.style.color = 'var(--danger)';
    }
  });
  
  document.getElementById('btn-oauth').addEventListener('click', () => {
    // OAuth flow would normally go here via background script
    // For now we'll simulate the flow completion or fallback if OAuth not configured
    const statusEl = document.getElementById('oauth-status');
    statusEl.textContent = '⚠️ OAuth requires a Discord App Client ID. Please use the manual webhook setup below for now.';
    statusEl.style.color = 'var(--warning)';
  });
  
  // Step 3: Discover
  document.getElementById('btn-next-3').addEventListener('click', () => showStep(4));
  
  document.getElementById('btn-discover').addEventListener('click', async () => {
    const btn = document.getElementById('btn-discover');
    btn.textContent = 'Scanning open tabs...';
    btn.disabled = true;
    
    try {
      const response = await chrome.runtime.sendMessage({ type: 'AUTO_DISCOVER_GROUPS' });
      
      if (response && response.success && response.groups && response.groups.length > 0) {
        discoveredGroups = response.groups.map(g => ({
          id: g.groupId,
          name: g.name,
          url: g.url
        }));
        
        document.getElementById('group-count').textContent = discoveredGroups.length;
        
        const listEl = document.getElementById('discovered-groups');
        listEl.innerHTML = '';
        
        discoveredGroups.forEach(g => {
          const div = document.createElement('div');
          div.className = 'feature-item';
          div.style.marginBottom = '10px';
          div.innerHTML = `
            <div class="feature-text" style="flex:1">
              <h3 style="font-size:14px">${g.name}</h3>
            </div>
            <label class="toggle-switch">
              <input type="checkbox" checked data-id="${g.id}" class="group-toggle">
              <span class="toggle-slider"></span>
            </label>
          `;
          listEl.appendChild(div);
        });
        
        document.getElementById('discovery-results').classList.remove('hidden');
        btn.style.display = 'none';
      } else {
        btn.textContent = 'No groups found. Try again.';
        btn.disabled = false;
      }
    } catch (e) {
      console.error(e);
      btn.textContent = 'Error scanning. Try again.';
      btn.disabled = false;
    }
  });
  
  // Step 4: Finish
  document.getElementById('btn-finish').addEventListener('click', async () => {
    const keywordsInput = document.getElementById('input-keywords').value;
    const keywords = keywordsInput.split(',')
      .map(k => k.trim())
      .filter(k => k.length > 0);
      
    const useRegex = document.getElementById('toggle-regex').checked;
    const wholeWord = document.getElementById('toggle-whole-word').checked;
    const monitorAll = document.getElementById('toggle-monitor-all')?.checked ?? true;
    
    // Save to storage
    const settings = {
      webhookURL: webhookURL,
      keywords: keywords,
      useRegex: useRegex,
      wholeWord: wholeWord,
      monitorAll: monitorAll,
      onboardingComplete: true
    };
    
    try {
      // Import the storage functions
      const storageModule = await import('../lib/storage.js');
      await storageModule.setSettings(settings);
      
      if (discoveredGroups.length > 0) {
        const groupsToSave = discoveredGroups.map(g => ({
          groupId: g.id,
          name: g.name,
          url: g.url,
          lastScan: 0
        }));
        await storageModule.updateGroups(groupsToSave);
      }
      
      // Update UI
      showStep(5); // Show success screen
      
      // Close tab after 2.5s
      setTimeout(() => {
        chrome.tabs.getCurrent(tab => {
          if (tab) chrome.tabs.remove(tab.id);
        });
      }, 2500);
      
    } catch(e) {
      console.error("Error saving settings", e);
      alert("There was an error saving your settings. Please try again.");
    }
  });
});
