class KeywordInput {
  constructor(container) {
    this.container = container;
    this.config = {
      keywords: [],
      excludeKeywords: [],
      keywordMode: 'OR',
      useRegex: false,
      wholeWord: true
    };
    this.suggestions = ['sale', 'discount', 'free', 'hiring', 'looking for'];
  }

  render() {
    this.container.innerHTML = `
      <div class="settings-section">
        <h3 class="section-header">🔍 Target Keywords</h3>
        
        <div class="mb-3">
          <label class="input-label">Keywords (comma separated)</label>
          <textarea id="kw-include" class="input-field" placeholder="e.g. apple, banana, orange"></textarea>
        </div>

        <div class="flex-row gap-3 mb-3" style="justify-content: space-between;">
          <div style="flex:1">
            <label class="input-label">Match Mode</label>
            <div class="radio-toggle-group">
              <label class="radio-toggle"><input type="radio" name="kwMode" value="AND"><span>AND</span></label>
              <label class="radio-toggle"><input type="radio" name="kwMode" value="OR" checked><span>OR</span></label>
            </div>
          </div>
        </div>

        <div class="flex-row gap-3 mb-3" style="justify-content: space-between;">
          <div class="setting-row" style="margin:0;">
            <span class="input-label" style="margin:0; margin-right:12px;">Whole Word</span>
            <label class="toggle-switch">
              <input type="checkbox" id="kw-whole">
              <span class="toggle-slider"></span>
            </label>
          </div>
          
          <div class="setting-row" style="margin:0;">
            <span class="input-label" style="margin:0; margin-right:12px;">Regex</span>
            <label class="toggle-switch">
              <input type="checkbox" id="kw-regex">
              <span class="toggle-slider"></span>
            </label>
          </div>
        </div>

        <div class="mb-3">
          <label class="input-label">Exclude Keywords (comma separated)</label>
          <textarea id="kw-exclude" class="input-field" placeholder="Skip posts containing these..."></textarea>
        </div>
      </div>

      <div class="settings-section">
        <h3 class="section-header">💡 Suggestions</h3>
        <div class="keyword-chips" id="kw-suggestions"></div>
      </div>

      <div class="btn-group">
        <button id="btn-kw-export" class="btn btn-secondary btn-sm">Export CSV</button>
        <button id="btn-kw-import" class="btn btn-secondary btn-sm">Import CSV</button>
      </div>
      <button id="btn-kw-save" class="btn btn-primary btn-full mt-2">💾 Save Keywords</button>
      <div id="kw-alerts" class="mt-2"></div>
      <input type="file" id="file-kw-import" accept=".csv" hidden>
    `;

    this.attachListeners();
    this.loadFromStorage();
  }

  attachListeners() {
    const saveBtn = document.getElementById('btn-kw-save');
    saveBtn.addEventListener('click', () => {
      this.updateConfigFromUI();
      this.saveToStorage();
    });

    const regexToggle = document.getElementById('kw-regex');
    regexToggle.addEventListener('change', (e) => {
      const isRegex = e.target.checked;
      const wholeToggle = document.getElementById('kw-whole');
      wholeToggle.disabled = isRegex;
      if (isRegex) wholeToggle.checked = false;
    });

    document.getElementById('btn-kw-export').addEventListener('click', () => this.exportCsv());
    
    const fileImport = document.getElementById('file-kw-import');
    document.getElementById('btn-kw-import').addEventListener('click', () => fileImport.click());
    fileImport.addEventListener('change', (e) => this.importCsv(e));
  }

  renderSuggestions() {
    const container = document.getElementById('kw-suggestions');
    container.innerHTML = '';
    this.suggestions.forEach(s => {
      const chip = document.createElement('div');
      chip.className = 'chip suggestion-chip';
      chip.textContent = s;
      chip.addEventListener('click', () => {
        const ta = document.getElementById('kw-include');
        const current = ta.value.trim();
        ta.value = current ? current + ', ' + s : s;
      });
      container.appendChild(chip);
    });
  }

  updateConfigFromUI() {
    const incStr = document.getElementById('kw-include').value;
    const excStr = document.getElementById('kw-exclude').value;
    
    this.config.keywords = incStr.split(',').map(s => s.trim()).filter(Boolean);
    this.config.excludeKeywords = excStr.split(',').map(s => s.trim()).filter(Boolean);
    
    const modeRadio = document.querySelector('input[name="kwMode"]:checked');
    if (modeRadio) this.config.keywordMode = modeRadio.value;
    
    this.config.useRegex = document.getElementById('kw-regex').checked;
    this.config.wholeWord = document.getElementById('kw-whole').checked;
  }

  loadFromStorage() {
    chrome.storage.local.get(['keywords', 'excludeKeywords', 'keywordMode', 'useRegex', 'wholeWord'], (data) => {
      if (data.keywords) this.config.keywords = data.keywords;
      if (data.excludeKeywords) this.config.excludeKeywords = data.excludeKeywords;
      if (data.keywordMode) this.config.keywordMode = data.keywordMode;
      if (data.useRegex !== undefined) this.config.useRegex = data.useRegex;
      if (data.wholeWord !== undefined) this.config.wholeWord = data.wholeWord;
      
      document.getElementById('kw-include').value = this.config.keywords.join(', ');
      document.getElementById('kw-exclude').value = this.config.excludeKeywords.join(', ');
      
      const radio = document.querySelector(`input[name="kwMode"][value="${this.config.keywordMode}"]`);
      if (radio) radio.checked = true;
      
      document.getElementById('kw-regex').checked = this.config.useRegex;
      document.getElementById('kw-whole').checked = this.config.wholeWord;
      document.getElementById('kw-whole').disabled = this.config.useRegex;

      this.renderSuggestions();
    });

    // Optionally fetch suggestions from background
    chrome.runtime.sendMessage({ type: 'GET_SUGGESTIONS' }, response => {
      if (response && response.suggestions) {
        this.suggestions = response.suggestions;
        this.renderSuggestions();
      }
    });
  }

  saveToStorage() {
    chrome.storage.local.set({
      keywords: this.config.keywords,
      excludeKeywords: this.config.excludeKeywords,
      keywordMode: this.config.keywordMode,
      useRegex: this.config.useRegex,
      wholeWord: this.config.wholeWord
    }, () => {
      showAlert('kw-alerts', 'success', 'Keywords saved successfully!');
    });
  }

  exportCsv() {
    this.updateConfigFromUI();
    const csvContent = "data:text/csv;charset=utf-8," 
      + "Type,Keyword\n"
      + this.config.keywords.map(k => `Include,"${k}"`).join("\n") + "\n"
      + this.config.excludeKeywords.map(k => `Exclude,"${k}"`).join("\n");
      
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", "keywords.csv");
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  importCsv(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result;
      const lines = text.split('\n');
      const inc = [];
      const exc = [];
      
      lines.forEach(line => {
        const parts = line.split(',');
        if (parts.length >= 2) {
          const type = parts[0].trim();
          let kw = parts.slice(1).join(',').trim();
          if (kw.startsWith('"') && kw.endsWith('"')) kw = kw.slice(1, -1);
          if (type.toLowerCase() === 'include') inc.push(kw);
          if (type.toLowerCase() === 'exclude') exc.push(kw);
        }
      });
      
      this.config.keywords = [...new Set([...this.config.keywords, ...inc])];
      this.config.excludeKeywords = [...new Set([...this.config.excludeKeywords, ...exc])];
      
      document.getElementById('kw-include').value = this.config.keywords.join(', ');
      document.getElementById('kw-exclude').value = this.config.excludeKeywords.join(', ');
      showAlert('kw-alerts', 'success', 'CSV imported! Click save to apply.');
    };
    reader.readAsText(file);
  }
}
