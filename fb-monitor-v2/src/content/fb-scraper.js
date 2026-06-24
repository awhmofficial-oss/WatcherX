// ============================================================
// Groups Watcher v2 — Facebook DOM Scraper (Content Script)
// ============================================================
// IMPORTANT: This is a content script. NO ES module imports.
// Shares execution context with observer.js via window.GroupsWatcher.
// ============================================================

/**
 * @file fb-scraper.js
 * @description DOM extraction module for Facebook group posts.
 *   Attaches all scraping functions to the global `window.GroupsWatcher`
 *   namespace so that observer.js (loaded in the same content_scripts array)
 *   can call them directly.
 *
 * @requires Must be listed BEFORE observer.js in manifest content_scripts.
 */

/** @namespace GroupsWatcher */
window.GroupsWatcher = window.GroupsWatcher || {};

(function (GW) {
  'use strict';

  // ============================================================
  // Constants
  // ============================================================

  /**
   * Facebook tracking query parameters that should be stripped from URLs.
   * @const {string[]}
   */
  const FB_TRACKING_PARAMS = [
    '__cft__', '__tn__', '__cft__[0]', 'ref', 'fref',
    'notif_id', 'notif_t', 'hc_ref', 'hc_location',
    'comment_tracking', 'acontext', 'eav', 'paipv',
    'multi_permalinks', 'mibextid', 'rdid', 'share_url',
  ];

  /**
   * Minimum image width (px) to consider a post image relevant.
   * Filters out tiny avatars and UI icons.
   * @const {number}
   */
  const MIN_IMAGE_WIDTH = 100;

  /** @const {number} Maximum length for generated post IDs. */
  const MAX_ID_LENGTH = 32;

  // ============================================================
  // URL Utilities
  // ============================================================

  /**
   * Remove Facebook tracking query parameters from a URL string.
   *
   * @param {string} url — The raw URL to clean.
   * @returns {string} The URL with tracking params removed.
   *   Returns the original string if parsing fails.
   */
  function cleanUrl(url) {
    if (!url) return '';
    try {
      const parsed = new URL(url, 'https://www.facebook.com');
      FB_TRACKING_PARAMS.forEach(function (param) {
        parsed.searchParams.delete(param);
      });
      // Also remove any params starting with double underscore
      const keysToDelete = [];
      parsed.searchParams.forEach(function (_value, key) {
        if (key.startsWith('__')) {
          keysToDelete.push(key);
        }
      });
      keysToDelete.forEach(function (key) {
        parsed.searchParams.delete(key);
      });
      return parsed.toString();
    } catch (_e) {
      return url;
    }
  }

  /**
   * Build a canonical permalink for a Facebook group post.
   *
   * @param {string} groupId — The numeric or vanity group identifier.
   * @param {string} postId  — The post or story identifier.
   * @returns {string} A full permalink URL.
   */
  function buildPermalink(groupId, postId) {
    if (!groupId || !postId) return '';
    return 'https://www.facebook.com/groups/' + groupId + '/permalink/' + postId;
  }

  // ============================================================
  // ID Generation
  // ============================================================

  /**
   * Generate a quick local post ID from author + text content.
   *
   * Uses btoa(encodeURIComponent(...)) for a fast, deterministic hash.
   * This is NOT cryptographically strong — full SHA-256 deduplication
   * happens in the background service worker.
   *
   * @param {string} author — The post author's display name.
   * @param {string} text   — The post body text.
   * @returns {string} A base-64 encoded ID, max 32 characters.
   */
  function generatePostId(author, text) {
    var raw = ((author || '') + (text || '').slice(0, 80)).slice(0, 150);
    try {
      return btoa(encodeURIComponent(raw)).replace(/[/+=]/g, '').slice(0, MAX_ID_LENGTH);
    } catch (_e) {
      // btoa can throw on certain chars — fall back to timestamp + random
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    }
  }

  // ============================================================
  // DOM Extraction Helpers
  // ============================================================

  /**
   * Extract the post author's display name from an article node.
   *
   * Uses a multi-fallback approach across several Facebook DOM patterns:
   *   1. `h2 a > span`
   *   2. `h3 a > span`
   *   3. `strong a`
   *   4. `a[role="link"] span[dir="auto"]`
   *
   * @param {Element} post — The article DOM element.
   * @returns {string} The author name, or `'Unknown'` if extraction fails.
   */
  function extractAuthor(post) {
    /** @type {string[]} */
    var selectors = [
      'h2 a > span',
      'h3 a > span',
      'strong a',
      'a[role="link"] span[dir="auto"]',
    ];

    try {
      for (var i = 0; i < selectors.length; i++) {
        var els = post.querySelectorAll(selectors[i]);
        for (var j = 0; j < els.length; j++) {
          var name = (els[j].innerText || els[j].textContent || '').trim();
          if (name && name.length > 1 && name.length < 100) {
            return name;
          }
        }
      }
    } catch (_e) {
      // DOM access can throw in rare edge-cases
    }
    return 'Unknown';
  }

  /**
   * Extract the full text content of a post.
   *
   * Multi-fallback strategy:
   *   1. `[data-ad-comet-preview="message"]` (Facebook's primary message container)
   *   2. `div[dir="auto"]` — filter blocks longer than 10 characters
   *   3. `[data-ad-preview="message"]` (legacy selector)
   *
   * Multiple matching blocks are joined with newlines.
   *
   * @param {Element} post — The article DOM element.
   * @returns {string} The combined post text, or `''` on failure.
   */
  function extractText(post) {
    try {
      // Strategy 1: Primary Facebook message container
      var primary = post.querySelector('[data-ad-comet-preview="message"]');
      if (primary) {
        var txt = (primary.innerText || primary.textContent || '').trim();
        if (txt.length > 0) return txt;
      }

      // Strategy 2: dir="auto" divs (most reliable on modern FB)
      var autoDivs = post.querySelectorAll('div[dir="auto"]');
      if (autoDivs.length > 0) {
        var blocks = [];
        for (var i = 0; i < autoDivs.length; i++) {
          var content = (autoDivs[i].innerText || autoDivs[i].textContent || '').trim();
          if (content.length > 10) {
            blocks.push(content);
          }
        }
        if (blocks.length > 0) return blocks.join('\n');
      }

      // Strategy 3: Legacy ad preview selector
      var legacy = post.querySelector('[data-ad-preview="message"]');
      if (legacy) {
        var legacyTxt = (legacy.innerText || legacy.textContent || '').trim();
        if (legacyTxt.length > 0) return legacyTxt;
      }
    } catch (_e) {
      // Silently handle DOM errors
    }
    return '';
  }

  /**
   * Extract the author's profile URL from a post.
   *
   * Looks for anchors inside h2, h3, or strong elements (where FB
   * typically places the author link). Cleans tracking params from
   * the resulting URL.
   *
   * @param {Element} post — The article DOM element.
   * @returns {string} The cleaned profile URL, or `''` on failure.
   */
  function extractAuthorUrl(post) {
    /** @type {string[]} */
    var selectors = [
      'h2 a[href]',
      'h3 a[href]',
      'strong a[href]',
    ];

    try {
      for (var i = 0; i < selectors.length; i++) {
        var el = post.querySelector(selectors[i]);
        if (el && el.href) {
          var url = new URL(el.href);
          // For profile.php URLs, keep the id param and strip the rest
          if (url.pathname.includes('profile.php')) {
            var id = url.searchParams.get('id');
            return url.origin + url.pathname + (id ? '?id=' + id : '');
          }
          // For vanity URLs, strip everything after the path
          return url.origin + url.pathname.replace(/\/$/, '');
        }
      }
    } catch (_e) {
      // URL parsing failure
    }
    return '';
  }

  /**
   * Extract the first relevant image URL from a post.
   *
   * Looks for `img[src*="scontent"]` elements with a rendered width
   * greater than {@link MIN_IMAGE_WIDTH} to skip avatars and icons.
   *
   * @param {Element} post — The article DOM element.
   * @returns {string} The image `src` URL, or `''` if none found.
   */
  function extractImages(post) {
    try {
      var imgs = post.querySelectorAll('img[src*="scontent"]');
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i];
        // Check rendered width OR the width attribute
        var width = img.naturalWidth || img.width || parseInt(img.getAttribute('width') || '0', 10);
        if (width > MIN_IMAGE_WIDTH) {
          return img.src;
        }
        // Also check via getBoundingClientRect as a fallback
        if (img.getBoundingClientRect) {
          var rect = img.getBoundingClientRect();
          if (rect.width > MIN_IMAGE_WIDTH) {
            return img.src;
          }
        }
      }
    } catch (_e) {
      // Silently fail
    }
    return '';
  }

  /**
   * Extract the permalink / deep-link URL for a post.
   *
   * Multi-strategy approach:
   *   1. Look for `a[href*="/permalink/"]`
   *   2. Look for `a[href*="story_fbid"]`
   *   3. Look for `a[href*="/posts/"]`
   *   4. Build from groupId + extracted post ID segments
   *
   * All tracking params are stripped from the result.
   *
   * @param {Element} post — The article DOM element.
   * @returns {string} The cleaned post permalink, or `''` on failure.
   */
  function extractPostLink(post) {
    try {
      // Strategy 1: Permalink-style URLs
      var permalink = post.querySelector('a[href*="/permalink/"]');
      if (permalink && permalink.href) {
        return cleanUrl(permalink.href);
      }

      // Strategy 2: story_fbid-style URLs
      var storyLink = post.querySelector('a[href*="story_fbid"]');
      if (storyLink && storyLink.href) {
        return cleanUrl(storyLink.href);
      }

      // Strategy 3: /posts/-style URLs
      var postsLink = post.querySelector('a[href*="/posts/"]');
      if (postsLink && postsLink.href) {
        return cleanUrl(postsLink.href);
      }

      // Strategy 4: Build from URL parts
      var groupInfo = getGroupInfo();
      if (groupInfo.groupId) {
        // Try to find a post ID from any link
        var allLinks = post.querySelectorAll('a[href]');
        for (var i = 0; i < allLinks.length; i++) {
          var href = allLinks[i].href || '';
          // Match numeric IDs in the URL path for the group
          var match = href.match(/\/groups\/[^/]+\/permalink\/(\d+)/);
          if (match) {
            return buildPermalink(groupInfo.groupId, match[1]);
          }
          var postsMatch = href.match(/\/groups\/[^/]+\/posts\/(\d+)/);
          if (postsMatch) {
            return buildPermalink(groupInfo.groupId, postsMatch[1]);
          }
        }
      }
    } catch (_e) {
      // Silently fail
    }
    return '';
  }

  /**
   * Extract timestamp information from a post.
   *
   * Tries multiple strategies:
   *   1. `abbr[data-utime]` — classic FB timestamp element
   *   2. Tooltip text via `aria-label` on time-related links
   *   3. Any `a[role="link"]` with time-like aria-label text
   *
   * @param {Element} post — The article DOM element.
   * @returns {string} The extracted timestamp string, or `''` on failure.
   */
  function extractTimestamp(post) {
    try {
      // Strategy 1: abbr with data-utime (classic FB)
      var abbr = post.querySelector('abbr[data-utime]');
      if (abbr) {
        var utime = abbr.getAttribute('data-utime');
        if (utime) {
          return new Date(parseInt(utime, 10) * 1000).toISOString();
        }
        // Fallback to the text content of the abbr
        var abbrText = (abbr.innerText || abbr.textContent || '').trim();
        if (abbrText) return abbrText;
      }

      // Strategy 2: Tooltip on time links (modern FB)
      var timeLinks = post.querySelectorAll('a[role="link"][aria-label]');
      for (var i = 0; i < timeLinks.length; i++) {
        var label = (timeLinks[i].getAttribute('aria-label') || '').trim();
        // Check if it looks like a date/time string
        if (label && /\d/.test(label) && (
          label.includes(':') ||
          label.includes('ago') ||
          label.includes('hour') ||
          label.includes('minute') ||
          label.includes('second') ||
          label.includes('day') ||
          label.includes('week') ||
          label.includes('month') ||
          label.includes('year') ||
          label.includes('yesterday') ||
          // Support non-English FB
          label.includes('jam') ||
          label.includes('menit') ||
          label.includes('detik') ||
          label.includes('hari')
        )) {
          return label;
        }
      }

      // Strategy 3: Any span with a timestamp-like pattern
      var spans = post.querySelectorAll('span[id] a[href*="/posts/"], span[id] a[href*="/permalink/"]');
      for (var j = 0; j < spans.length; j++) {
        var spanText = (spans[j].innerText || spans[j].textContent || '').trim();
        if (spanText && spanText.length < 50) {
          return spanText;
        }
      }
    } catch (_e) {
      // Silently fail
    }
    return '';
  }

  /**
   * Extract group information from the current page.
   *
   * @returns {{ groupId: string, groupName: string }}
   *   - `groupId`:   The group ID from the URL path (numeric or vanity).
   *   - `groupName`: The group display name from the page header or title.
   */
  function getGroupInfo() {
    var groupId = '';
    var groupName = '';

    try {
      // Extract group ID from URL
      var pathMatch = window.location.pathname.match(/\/groups\/([^/?#]+)/);
      if (pathMatch) {
        groupId = pathMatch[1];
      }
    } catch (_e) {
      // URL parsing failure
    }

    try {
      // Extract group name — try multiple selectors
      var nameEl =
        document.querySelector('[data-pagelet="GroupsTopChrome"] h1') ||
        document.querySelector('h1[class]') ||
        document.querySelector('h1');

      if (nameEl) {
        groupName = (nameEl.innerText || nameEl.textContent || '').trim();
      }

      // Fallback to document title
      if (!groupName) {
        groupName = document.title
          .replace(/\s*[|–—-]\s*Facebook\s*$/i, '')
          .replace(/\(\d+\)\s*/, '') // Remove notification count
          .trim();
      }

      // Last resort: use group ID as name
      if (!groupName) {
        groupName = groupId || 'Unknown Group';
      }
    } catch (_e) {
      groupName = groupId || 'Unknown Group';
    }

    return { groupId: groupId, groupName: groupName };
  }

  // ============================================================
  // Main Extraction
  // ============================================================

  /**
   * Extract all relevant data from a single article DOM node.
   *
   * Combines all individual extraction helpers into a complete
   * post data object suitable for sending to the background worker.
   *
   * @param {Element} articleNode — A DOM element with `[role="article"]`.
   * @returns {{
   *   id: string,
   *   text: string,
   *   author: string,
   *   authorUrl: string,
   *   timestamp: string,
   *   imageUrl: string,
   *   postUrl: string,
   *   groupName: string,
   *   groupId: string
   * }} The extracted post data object.
   */
  function extractPostData(articleNode) {
    var author = extractAuthor(articleNode);
    var text = extractText(articleNode);
    var groupInfo = getGroupInfo();

    return {
      id: generatePostId(author, text),
      text: text,
      author: author,
      authorUrl: extractAuthorUrl(articleNode),
      timestamp: extractTimestamp(articleNode),
      imageUrl: extractImages(articleNode),
      postUrl: extractPostLink(articleNode),
      groupName: groupInfo.groupName,
      groupId: groupInfo.groupId,
    };
  }

  // ============================================================
  // Public API — attach to window.GroupsWatcher
  // ============================================================

  GW.extractPostData = extractPostData;
  GW.extractAuthor = extractAuthor;
  GW.extractText = extractText;
  GW.extractAuthorUrl = extractAuthorUrl;
  GW.extractImages = extractImages;
  GW.extractPostLink = extractPostLink;
  GW.extractTimestamp = extractTimestamp;
  GW.getGroupInfo = getGroupInfo;
  GW.generatePostId = generatePostId;
  GW.buildPermalink = buildPermalink;
  GW.cleanUrl = cleanUrl;

  console.log('[Groups Watcher] fb-scraper.js loaded.');

})(window.GroupsWatcher);
