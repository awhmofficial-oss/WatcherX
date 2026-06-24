// ============================================================
// Groups Watcher v2 — MutationObserver Content Script
// ============================================================
// IMPORTANT: This is a content script. NO ES module imports.
// Depends on fb-scraper.js being loaded FIRST (shares window.GroupsWatcher).
// Communicates with background service worker via chrome.runtime.sendMessage().
// ============================================================

/**
 * @file observer.js
 * @description MutationObserver-based content script that watches for new
 *   Facebook group posts, extracts their data via GroupsWatcher scraper
 *   functions, and forwards matches to the background service worker.
 *
 * @requires fb-scraper.js (must be loaded before this script)
 */

(function () {
  'use strict';

  /** @type {typeof window.GroupsWatcher} */
  var GW = window.GroupsWatcher;

  if (!GW || typeof GW.extractPostData !== 'function') {
    console.error('[Groups Watcher] observer.js: fb-scraper.js not loaded! Aborting.');
    return;
  }

  // ============================================================
  // State
  // ============================================================

  /** @type {Set<string>} IDs of posts already processed — prevents re-scanning same DOM node. */
  var processedIds = new Set();

  /** @type {boolean} Whether scanning is currently active. */
  var isScanning = true;

  /** @type {MutationObserver|null} The main feed observer instance. */
  var feedObserver = null;

  /** @type {IntersectionObserver|null} Observer for scroll-triggered lazy content. */
  var scrollObserver = null;

  /** @type {number|null} Debounce timer handle for mutation callbacks. */
  var debounceTimer = null;

  /** @const {number} Debounce delay in milliseconds for mutation callbacks. */
  var DEBOUNCE_MS = 150;

  /** @const {number} Maximum number of retries when looking for the feed container. */
  var MAX_FEED_RETRIES = 10;

  /** @const {number} Delay between feed container search retries (ms). */
  var RETRY_INTERVAL_MS = 1000;

  /** @const {number} Initial scan delay to let Facebook fully render (ms). */
  var INITIAL_SCAN_DELAY_MS = 2000;

  /** @type {number} Count of successful post extractions for stats. */
  var extractionCount = 0;

  /** @type {number} Count of posts sent to background. */
  var sentCount = 0;

  /** @type {string} Current group ID. */
  var currentGroupId = '';

  /** @type {string} Current group name. */
  var currentGroupName = '';

  /** @type {string[]} Active keyword list (synced from storage). */
  var activeKeywords = [];

  // ============================================================
  // Messaging Utilities
  // ============================================================

  /**
   * Safely send a message to the background service worker.
   * Logs a warning if the service worker is inactive (context invalidated).
   *
   * @param {Object} message — The message payload to send.
   * @param {function} [callback] — Optional response callback.
   */
  function sendToBackground(message, callback) {
    try {
      if (callback) {
        chrome.runtime.sendMessage(message, function (response) {
          if (chrome.runtime.lastError) {
            console.warn(
              '[Groups Watcher] Background messaging error:',
              chrome.runtime.lastError.message
            );
            return;
          }
          callback(response);
        });
      } else {
        chrome.runtime.sendMessage(message, function () {
          if (chrome.runtime.lastError) {
            console.warn(
              '[Groups Watcher] Background messaging error:',
              chrome.runtime.lastError.message
            );
          }
        });
      }
    } catch (e) {
      console.warn('[Groups Watcher] Failed to send message to background:', e.message);
    }
  }

  // ============================================================
  // Group Discovery
  // ============================================================

  /**
   * Extract group info from the current page and notify the background
   * service worker via a GROUPS_DISCOVERED message.
   */
  function discoverGroup() {
    var info = GW.getGroupInfo();
    currentGroupId = info.groupId;
    currentGroupName = info.groupName;

    if (!currentGroupId) {
      console.warn('[Groups Watcher] No group ID found in URL. Not a group page?');
      return;
    }

    sendToBackground({
      type: 'GROUPS_DISCOVERED',
      data: {
        id: currentGroupId,
        name: currentGroupName,
        url: window.location.href,
        discoveredAt: new Date().toISOString(),
      },
    });

    console.log(
      '[Groups Watcher] Group discovered: "' + currentGroupName + '" (' + currentGroupId + ')'
    );
  }

  // ============================================================
  // Feed Container Discovery
  // ============================================================

  /**
   * Attempt to locate the Facebook feed container element.
   *
   * Tries multiple selectors in order of specificity:
   *   1. `[role="feed"]`
   *   2. `[data-pagelet="GroupFeed"]`
   *   3. `[data-pagelet*="Feed"]`
   *
   * @returns {Element|null} The feed container, or null if not found.
   */
  function findFeedContainer() {
    /** @type {string[]} */
    var selectors = [
      '[role="feed"]',
      '[data-pagelet="GroupFeed"]',
      '[data-pagelet*="Feed"]',
    ];

    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el) return el;
    }
    return null;
  }

  /**
   * Retry finding the feed container with exponential back-off.
   * Calls {@link setupObserver} once the container is found.
   *
   * @param {number} attempt — Current retry attempt (0-indexed).
   */
  function retryFindFeed(attempt) {
    if (attempt >= MAX_FEED_RETRIES) {
      console.warn(
        '[Groups Watcher] Feed container not found after ' +
          MAX_FEED_RETRIES +
          ' attempts. Falling back to document.body.'
      );
      setupObserver(document.body);
      return;
    }

    var container = findFeedContainer();
    if (container) {
      console.log('[Groups Watcher] Feed container found on attempt ' + (attempt + 1) + '.');
      setupObserver(container);
      return;
    }

    console.log(
      '[Groups Watcher] Feed container not found, retrying (' +
        (attempt + 1) +
        '/' +
        MAX_FEED_RETRIES +
        ')...'
    );
    setTimeout(function () {
      retryFindFeed(attempt + 1);
    }, RETRY_INTERVAL_MS);
  }

  // ============================================================
  // MutationObserver Setup
  // ============================================================

  /**
   * Set up the MutationObserver on the given feed container element.
   * Uses a debounced callback to avoid excessive processing during
   * rapid DOM changes (e.g. Facebook's dynamic rendering).
   *
   * @param {Element} container — The feed container to observe.
   */
  function setupObserver(container) {
    if (feedObserver) {
      feedObserver.disconnect();
    }

    feedObserver = new MutationObserver(function (mutations) {
      if (!isScanning) return;

      // Debounce: reset timer on each mutation batch
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(function () {
        debounceTimer = null;
        scanNewPosts(mutations);
      }, DEBOUNCE_MS);
    });

    feedObserver.observe(container, {
      childList: true,
      subtree: true,
    });

    console.log('[Groups Watcher] MutationObserver active on feed container.');

    // Also set up intersection observer for lazy-loaded content
    setupIntersectionObserver();
  }

  // ============================================================
  // Intersection Observer (Scroll-Triggered)
  // ============================================================

  /**
   * Set up an IntersectionObserver to detect when new article nodes
   * scroll into view (for lazy-loaded content that may not trigger
   * mutation events).
   */
  function setupIntersectionObserver() {
    if (scrollObserver) {
      scrollObserver.disconnect();
    }

    try {
      scrollObserver = new IntersectionObserver(
        function (entries) {
          if (!isScanning) return;

          var newArticles = [];
          entries.forEach(function (entry) {
            if (entry.isIntersecting && entry.target.getAttribute('role') === 'article') {
              newArticles.push(entry.target);
            }
          });

          if (newArticles.length > 0) {
            processArticles(newArticles);
          }
        },
        {
          rootMargin: '200px',
          threshold: 0.1,
        }
      );

      // Observe existing articles
      var articles = document.querySelectorAll('[role="article"]');
      articles.forEach(function (article) {
        scrollObserver.observe(article);
      });
    } catch (e) {
      console.warn('[Groups Watcher] IntersectionObserver setup failed:', e.message);
    }
  }

  // ============================================================
  // Post Scanning
  // ============================================================

  /**
   * Process mutation records to find newly added article nodes.
   * Extracts post data from each new article and sends it to the
   * background service worker.
   *
   * @param {MutationRecord[]} mutations — The mutation records from the observer.
   */
  function scanNewPosts(mutations) {
    if (!isScanning) return;

    /** @type {Element[]} */
    var newArticles = [];

    for (var i = 0; i < mutations.length; i++) {
      var mutation = mutations[i];
      if (mutation.type !== 'childList') continue;

      for (var j = 0; j < mutation.addedNodes.length; j++) {
        var node = mutation.addedNodes[j];
        if (node.nodeType !== Node.ELEMENT_NODE) continue;

        // Check if the added node itself is an article
        if (node.getAttribute && node.getAttribute('role') === 'article') {
          newArticles.push(node);
        }

        // Check for article descendants within the added node
        if (node.querySelectorAll) {
          var articles = node.querySelectorAll('[role="article"]');
          for (var k = 0; k < articles.length; k++) {
            newArticles.push(articles[k]);
          }
        }
      }
    }

    if (newArticles.length > 0) {
      processArticles(newArticles);
    }
  }

  /**
   * Process an array of article DOM nodes: extract data, deduplicate,
   * and send NEW_POST messages to the background.
   *
   * @param {Element[]} articles — Array of article DOM elements to process.
   */
  function processArticles(articles) {
    for (var i = 0; i < articles.length; i++) {
      try {
        var data = GW.extractPostData(articles[i]);
        if (!data || !data.id) continue;

        // Skip already-processed posts
        if (processedIds.has(data.id)) continue;
        processedIds.add(data.id);
        extractionCount++;

        // Skip posts with no meaningful text
        if (!data.text || data.text.length < 5) continue;

        // Register with intersection observer for future visibility tracking
        if (scrollObserver) {
          try {
            scrollObserver.observe(articles[i]);
          } catch (_e) {
            // Article may already be observed
          }
        }

        // Send to background for keyword matching and deduplication
        sendToBackground({
          type: 'NEW_POST',
          data: data,
        });

        sentCount++;

        console.log(
          '[Groups Watcher] New post extracted: "' +
            data.author +
            '" (ID: ' +
            data.id.slice(0, 8) +
            '...)'
        );
      } catch (e) {
        console.warn('[Groups Watcher] Error processing article node:', e.message);
      }
    }
  }

  /**
   * Run a full scan of all currently visible articles in the feed.
   * Used for initial scan and force-scan requests.
   *
   * @returns {{ totalArticles: number, newArticles: number, sentToBackground: number }}
   *   Statistics about the scan results.
   */
  function fullScan() {
    var articles = document.querySelectorAll('[role="article"]');
    var totalArticles = articles.length;
    var preSentCount = sentCount;
    var preExtractionCount = extractionCount;

    /** @type {Element[]} */
    var articleArray = [];
    for (var i = 0; i < articles.length; i++) {
      articleArray.push(articles[i]);
    }

    processArticles(articleArray);

    return {
      totalArticles: totalArticles,
      newArticles: extractionCount - preExtractionCount,
      sentToBackground: sentCount - preSentCount,
    };
  }

  // ============================================================
  // Status Badge
  // ============================================================

  /**
   * Inject a fixed-position status badge in the bottom-right corner
   * of the page. Green indicates active scanning, gray indicates paused.
   */
  function injectStatusBadge() {
    if (document.getElementById('gw-status-badge')) return;

    var badge = document.createElement('div');
    badge.id = 'gw-status-badge';
    badge.title = 'Groups Watcher: ' + (isScanning ? 'Active ✅' : 'Paused ⏸');
    badge.style.cssText = [
      'position: fixed',
      'bottom: 20px',
      'right: 20px',
      'width: 14px',
      'height: 14px',
      'border-radius: 50%',
      'background: ' + (isScanning ? '#22c55e' : '#9ca3af'),
      'z-index: 99999',
      'box-shadow: 0 0 0 3px rgba(0,0,0,0.3), 0 0 10px ' +
        (isScanning ? 'rgba(34,197,94,0.5)' : 'transparent'),
      'cursor: pointer',
      'transition: all 0.3s ease',
      'pointer-events: auto',
    ].join('; ');

    badge.addEventListener('click', function () {
      isScanning = !isScanning;
      updateBadge();
      if (isScanning && feedObserver) {
        console.log('[Groups Watcher] Scanning resumed via badge click.');
      } else {
        console.log('[Groups Watcher] Scanning paused via badge click.');
      }
    });

    document.body.appendChild(badge);
  }

  /**
   * Update the status badge appearance based on current scanning state.
   */
  function updateBadge() {
    var badge = document.getElementById('gw-status-badge');
    if (!badge) return;

    badge.style.background = isScanning ? '#22c55e' : '#9ca3af';
    badge.style.boxShadow =
      '0 0 0 3px rgba(0,0,0,0.3), 0 0 10px ' +
      (isScanning ? 'rgba(34,197,94,0.5)' : 'transparent');
    badge.title = 'Groups Watcher: ' + (isScanning ? 'Active ✅' : 'Paused ⏸');
  }

  // ============================================================
  // Message Listeners (from popup / background)
  // ============================================================

  /**
   * Handle incoming messages from the popup UI or background worker.
   *
   * Supported message types:
   *   - `FORCE_SCAN`:       Run a full scan and return statistics.
   *   - `GET_STATUS`:       Return current observer state.
   *   - `TOGGLE_SCANNING`:  Pause or resume the MutationObserver.
   */
  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    if (message.type === 'FORCE_SCAN') {
      console.log('[Groups Watcher] Force scan triggered.');
      var stats = fullScan();
      sendResponse({
        success: true,
        groupId: currentGroupId,
        groupName: currentGroupName,
        isScanning: isScanning,
        totalArticles: stats.totalArticles,
        newArticles: stats.newArticles,
        sentToBackground: stats.sentToBackground,
        processedTotal: processedIds.size,
      });
      return true; // Keep message channel open for async response
    }

    if (message.type === 'GET_STATUS') {
      sendResponse({
        isScanning: isScanning,
        groupId: currentGroupId,
        groupName: currentGroupName,
        processedCount: processedIds.size,
        extractionCount: extractionCount,
        sentCount: sentCount,
        feedObserverActive: feedObserver !== null,
      });
      return true;
    }

    if (message.type === 'TOGGLE_SCANNING') {
      isScanning = !isScanning;
      updateBadge();
      console.log(
        '[Groups Watcher] Scanning ' + (isScanning ? 'resumed' : 'paused') + ' via message.'
      );
      sendResponse({ isScanning: isScanning });
      return true;
    }

    if (message.type === 'SILENT_DISCOVER') {
      console.log('[Groups Watcher] Executing silent discovery via mbasic fetch...');
      fetch('https://mbasic.facebook.com/groups/?se=1')
        .then(function(res) { return res.text(); })
        .then(function(html) {
           var parser = new DOMParser();
           var doc = parser.parseFromString(html, 'text/html');
           var links = doc.querySelectorAll('a[href^="/groups/"]');
           var map = {};
           for (var i = 0; i < links.length; i++) {
              var a = links[i];
              var url = new URL(a.href, 'https://www.facebook.com');
              var parts = url.pathname.split('/');
              var idIndex = parts.indexOf('groups') + 1;
              if (idIndex > 0 && idIndex < parts.length && parts[idIndex]) {
                 var id = parts[idIndex];
                 var name = a.textContent.replace(/&#\d+;/g, '').trim();
                 if (id && id !== 'create' && id !== 'category' && name && name !== 'Lihat Grup' && name !== 'View Group') {
                    map[id] = { id: id, name: name, url: 'https://www.facebook.com/groups/' + id + '/' };
                 }
              }
           }
           var groups = Object.values(map);
           sendResponse({ success: true, count: groups.length, groups: groups });
        })
        .catch(function(err) {
           console.error('[Groups Watcher] Discovery fetch failed', err);
           sendResponse({ success: false, error: err.message });
        });
      return true;
    }

    if (message.type === 'SILENT_SCAN') {
       console.log('[Groups Watcher] Executing silent scan on ' + message.groups.length + ' groups...');
       var groups = message.groups;
       var delay = 0;
       groups.forEach(function(g) {
          setTimeout(function() {
             fetch('https://mbasic.facebook.com/groups/' + g.groupId + '/')
               .then(function(res) { return res.text(); })
               .then(function(html) {
                  var parser = new DOMParser();
                  var doc = parser.parseFromString(html, 'text/html');
                  
                  // Mobile Basic DOM extraction
                  var articles = doc.querySelectorAll('div[data-ft], article');
                  if (articles.length === 0) {
                      // Fallback to table structure
                      articles = doc.querySelectorAll('table[role="presentation"]');
                  }
                  
                  articles.forEach(function(node) {
                     var ps = Array.from(node.querySelectorAll('p'));
                     var text = ps.map(function(p) { return p.textContent.trim(); }).join('\n');
                     if (!text) {
                         text = node.textContent.trim();
                     }
                     if (!text || text.length < 5) return;
                     
                     var authorEl = node.querySelector('h3 a, strong a, table a');
                     var author = authorEl ? authorEl.textContent.trim() : 'Unknown';
                     
                     var id = window.GroupsWatcher.generatePostId(author, text);
                     if (processedIds.has(id)) return;
                     processedIds.add(id);
                     
                     var urlEl = node.querySelector('a[href*="story_fbid"], a[href*="permalink"]');
                     var postUrl = urlEl ? new URL(urlEl.href, 'https://www.facebook.com').href : g.url;
                     
                     sendToBackground({
                        type: 'NEW_POST',
                        data: {
                           id: id,
                           text: text,
                           author: author,
                           groupName: g.name,
                           groupId: g.groupId,
                           postUrl: postUrl,
                           timestamp: new Date().toISOString()
                        }
                     });
                  });
               })
               .catch(function(err) { console.error('[Groups Watcher] Silent scan failed for ' + g.groupId, err); });
          }, delay);
          delay += 2000;
       });
       sendResponse({ success: true, msg: 'Silent scan started' });
       return true;
    }

    return false;
  });

  // ============================================================
  // Storage Change Listener
  // ============================================================

  /**
   * Listen for changes to chrome.storage to update keywords and
   * scanning state in real-time without requiring a page refresh.
   */
  chrome.storage.onChanged.addListener(function (changes, areaName) {
    // Update keywords from sync storage
    if (areaName === 'sync' && changes.keywords && changes.keywords.newValue) {
      activeKeywords = changes.keywords.newValue;
      console.log(
        '[Groups Watcher] Keywords updated: ' + activeKeywords.length + ' keywords loaded.'
      );
    }

    // Update scanning state from local storage
    if (areaName === 'local' && changes.scanningEnabled !== undefined) {
      var newVal = changes.scanningEnabled.newValue;
      if (typeof newVal === 'boolean') {
        isScanning = newVal;
        updateBadge();
        console.log(
          '[Groups Watcher] Scanning state changed to: ' + (isScanning ? 'active' : 'paused')
        );
      }
    }

    // Update group-specific state
    if (areaName === 'local' && changes.detectedGroups && changes.detectedGroups.newValue) {
      var groups = changes.detectedGroups.newValue;
      if (Array.isArray(groups) && currentGroupId) {
        var currentGroup = groups.find(function (g) {
          return g.id === currentGroupId;
        });
        if (currentGroup && typeof currentGroup.active === 'boolean') {
          isScanning = currentGroup.active;
          updateBadge();
        }
      }
    }
  });

  // ============================================================
  // Initialization
  // ============================================================

  /**
   * Main initialization routine.
   * 1. Discovers the current group.
   * 2. Loads keywords from storage.
   * 3. Finds the feed container (with retries).
   * 4. Injects the status badge.
   * 5. Runs an initial full scan after a delay.
   */
  function initialize() {
    // Step 1: Discover group info
    discoverGroup();

    // Step 2: Load keywords from storage
    try {
      chrome.storage.sync.get(['keywords'], function (cfg) {
        if (chrome.runtime.lastError) {
          console.warn('[Groups Watcher] Error loading keywords:', chrome.runtime.lastError.message);
          return;
        }
        if (cfg.keywords && Array.isArray(cfg.keywords)) {
          activeKeywords = cfg.keywords;
          console.log('[Groups Watcher] Loaded ' + activeKeywords.length + ' keywords from storage.');
        }
      });
    } catch (e) {
      console.warn('[Groups Watcher] Could not load keywords from storage:', e.message);
    }

    // Step 3: Find feed container (with retries)
    retryFindFeed(0);

    // Step 4: Inject status badge (slight delay for DOM readiness)
    setTimeout(injectStatusBadge, 1500);

    // Step 5: Initial full scan after letting FB fully render
    setTimeout(function () {
      console.log('[Groups Watcher] Running initial full scan...');
      var stats = fullScan();
      console.log(
        '[Groups Watcher] Initial scan complete: ' +
          stats.totalArticles +
          ' articles found, ' +
          stats.newArticles +
          ' new, ' +
          stats.sentToBackground +
          ' sent to background.'
      );
    }, INITIAL_SCAN_DELAY_MS);
  }

  // Run initialization
  initialize();

  console.log('[Groups Watcher] observer.js loaded.');
})();
