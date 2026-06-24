/**
 * @fileoverview Chrome Storage Wrapper Module for Groups Watcher v2.
 *
 * Provides a typed, async API over chrome.storage.local for all extension
 * settings, logs, forward history, and dedup hashes. Every getter merges
 * stored values with sensible DEFAULTS so callers always receive a complete
 * settings object even on first run.
 *
 * @module lib/storage
 */

/* ------------------------------------------------------------------ */
/*  Default Settings                                                   */
/* ------------------------------------------------------------------ */

/**
 * Complete set of default settings for the extension.
 * Every key that can appear in storage is represented here so that
 * `getSettings()` always returns a fully-populated object.
 *
 * @type {Readonly<Settings>}
 */
const DEFAULTS = Object.freeze({
  /** @type {string} Discord webhook URL */
  webhookURL: '',

  /** @type {string[]} List of keywords to match */
  keywords: [],

  /** @type {'OR'|'AND'|'NOT'} Keyword matching mode */
  keywordMode: 'OR',

  /** @type {boolean} Treat keywords as regular expressions */
  useRegex: false,

  /** @type {boolean} Match whole words only (wraps in \\b) */
  wholeWord: false,

  /** @type {string[]} Keywords that disqualify a post */
  excludeKeywords: [],

  /** @type {GroupEntry[]} Monitored groups list */
  groups: [],

  /** @type {boolean} Monitor every group the user visits */
  monitorAll: true,

  /** @type {'realtime'|'timed'|'count'} How posts are batched for delivery */
  batchMode: 'realtime',

  /** @type {number} Minutes between timed batch deliveries */
  batchMinutes: 3,

  /** @type {number} Number of posts before a count-based batch fires */
  batchCount: 10,

  /** @type {number} Minimum seconds between webhook requests */
  cooldownSec: 30,

  /** @type {boolean} Reduce scanning frequency to save battery */
  batterySaver: false,

  /** @type {boolean} Open matched post tabs in the background */
  openPostInBackground: true,

  /** @type {string[]} Only forward posts from these authors (empty = all) */
  authorWhitelist: [],

  /** @type {string[]} Never forward posts from these authors */
  authorBlacklist: [],

  /** @type {boolean} Whether scanning is currently enabled */
  scanningEnabled: true,

  /** @type {boolean} Whether the user has completed the onboarding flow */
  onboardingComplete: false,
});

/* ------------------------------------------------------------------ */
/*  Internal Constants                                                 */
/* ------------------------------------------------------------------ */

/** Maximum number of log entries kept in storage. */
const MAX_LOG_ENTRIES = 500;

/** Maximum number of forward-history entries kept in storage. */
const MAX_FORWARD_HISTORY = 100;

/** Storage key for the main settings object. */
const KEY_SETTINGS = 'settings';

/** Storage key for the activity log array. */
const KEY_LOGS = 'logs';

/** Storage key for forwarded-post history. */
const KEY_FORWARD_HISTORY = 'forwardHistory';

/** Storage key for the seen-hash dedup map. */
const KEY_SEEN_HASHES = 'seenHashes';

/* ------------------------------------------------------------------ */
/*  Internal Helpers                                                   */
/* ------------------------------------------------------------------ */

/**
 * Read one or more keys from chrome.storage.local.
 *
 * @param {string|string[]|Object} keys - Keys to retrieve (or object with
 *   default values).
 * @returns {Promise<Object>} Resolved storage items.
 * @throws {Error} If the storage read fails.
 */
async function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(`storage.get failed: ${chrome.runtime.lastError.message}`));
      } else {
        resolve(result);
      }
    });
  });
}

/**
 * Write one or more key/value pairs to chrome.storage.local.
 *
 * @param {Object} items - Key/value map to persist.
 * @returns {Promise<void>}
 * @throws {Error} If the storage write fails.
 */
async function storageSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(items, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(`storage.set failed: ${chrome.runtime.lastError.message}`));
      } else {
        resolve();
      }
    });
  });
}

/**
 * Remove one or more keys from chrome.storage.local.
 *
 * @param {string|string[]} keys - Keys to remove.
 * @returns {Promise<void>}
 * @throws {Error} If the removal fails.
 */
async function storageRemove(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.remove(keys, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(`storage.remove failed: ${chrome.runtime.lastError.message}`));
      } else {
        resolve();
      }
    });
  });
}

/* ------------------------------------------------------------------ */
/*  Settings                                                           */
/* ------------------------------------------------------------------ */

/**
 * Retrieve the full settings object, merged with DEFAULTS.
 *
 * @returns {Promise<Settings>} Complete settings with defaults back-filled.
 */
export async function getSettings() {
  const data = await storageGet(null);
  const result = { ...DEFAULTS };
  for (const key in DEFAULTS) {
    if (data[key] !== undefined) {
      result[key] = data[key];
    }
  }
  return result;
}

/**
 * Persist a partial settings update. Only the supplied keys are changed;
 * everything else is left untouched.
 *
 * @param {Partial<Settings>} partial - Key/value pairs to merge into the
 *   stored settings.
 * @returns {Promise<void>}
 */
export async function setSettings(partial) {
  await storageSet(partial);
}

/* ------------------------------------------------------------------ */
/*  Webhook URL                                                        */
/* ------------------------------------------------------------------ */

/**
 * Get the configured Discord webhook URL.
 *
 * @returns {Promise<string>} The stored webhook URL, or empty string.
 */
export async function getWebhookUrl() {
  const settings = await getSettings();
  return settings.webhookURL;
}

/**
 * Set the Discord webhook URL.
 *
 * @param {string} url - The new webhook URL.
 * @returns {Promise<void>}
 */
export async function setWebhookUrl(url) {
  await setSettings({ webhookURL: url });
}

/* ------------------------------------------------------------------ */
/*  Keyword Configuration                                              */
/* ------------------------------------------------------------------ */

/**
 * @typedef {Object} KeywordConfig
 * @property {string[]}        keywords        - Active keywords.
 * @property {'OR'|'AND'|'NOT'} keywordMode     - Matching mode.
 * @property {boolean}         useRegex        - Treat keywords as regex.
 * @property {boolean}         wholeWord       - Whole-word matching.
 * @property {string[]}        excludeKeywords - Keywords that disqualify.
 * @property {string[]}        authorWhitelist - Allowed authors.
 * @property {string[]}        authorBlacklist - Blocked authors.
 */

/**
 * Get the current keyword matching configuration.
 *
 * @returns {Promise<KeywordConfig>}
 */
export async function getKeywordConfig() {
  const s = await getSettings();
  return {
    keywords: s.keywords,
    keywordMode: s.keywordMode,
    useRegex: s.useRegex,
    wholeWord: s.wholeWord,
    excludeKeywords: s.excludeKeywords,
    authorWhitelist: s.authorWhitelist,
    authorBlacklist: s.authorBlacklist,
  };
}

/**
 * Update the keyword matching configuration.
 *
 * @param {Partial<KeywordConfig>} config - Fields to update.
 * @returns {Promise<void>}
 */
export async function setKeywordConfig(config) {
  await setSettings(config);
}

/* ------------------------------------------------------------------ */
/*  Groups                                                             */
/* ------------------------------------------------------------------ */

/**
 * @typedef {Object} GroupEntry
 * @property {string}  groupId   - Unique Facebook group ID or URL slug.
 * @property {string}  name      - Human-readable group name.
 * @property {boolean} enabled   - Whether this group is currently monitored.
 * @property {number}  [lastScan] - Epoch ms of the last scan timestamp.
 */

/**
 * Get the list of monitored groups.
 *
 * @returns {Promise<GroupEntry[]>}
 */
export async function getGroups() {
  const settings = await getSettings();
  return settings.groups;
}

/**
 * Merge an incoming groups list with the stored list.  Groups are matched
 * by `groupId`; new groups are appended, existing groups are updated
 * in-place.
 *
 * @param {GroupEntry[]} list - Groups to upsert.
 * @returns {Promise<void>}
 */
export async function updateGroups(list) {
  const current = await getGroups();

  /** @type {Map<string, GroupEntry>} */
  const map = new Map(current.map((g) => [g.groupId, g]));

  for (const incoming of list) {
    if (map.has(incoming.groupId)) {
      // Merge: incoming values overwrite existing fields
      map.set(incoming.groupId, { ...map.get(incoming.groupId), ...incoming });
    } else {
      map.set(incoming.groupId, incoming);
    }
  }

  await setSettings({ groups: [...map.values()] });
}

/* ------------------------------------------------------------------ */
/*  Activity Logs                                                      */
/* ------------------------------------------------------------------ */

/**
 * @typedef {Object} LogEntry
 * @property {number}  timestamp - Epoch ms when the event occurred.
 * @property {string}  level     - 'info' | 'warn' | 'error'.
 * @property {string}  message   - Human-readable log message.
 * @property {Object}  [meta]    - Optional structured metadata.
 */

/**
 * Get all stored log entries.
 *
 * @returns {Promise<LogEntry[]>}
 */
export async function getLogs() {
  const data = await storageGet(KEY_LOGS);
  return data[KEY_LOGS] || [];
}

/**
 * Append a log entry, capping the total at {@link MAX_LOG_ENTRIES}.
 * Oldest entries are discarded first.
 *
 * @param {LogEntry} entry - The log entry to append.
 * @returns {Promise<void>}
 */
export async function appendLog(entry) {
  const logs = await getLogs();

  /** Ensure a timestamp exists. */
  const stamped = { timestamp: Date.now(), ...entry };
  logs.push(stamped);

  // Trim to the most recent MAX_LOG_ENTRIES
  const trimmed = logs.slice(-MAX_LOG_ENTRIES);
  await storageSet({ [KEY_LOGS]: trimmed });
}

/**
 * Delete all stored log entries.
 *
 * @returns {Promise<void>}
 */
export async function clearLogs() {
  await storageSet({ [KEY_LOGS]: [] });
}

/* ------------------------------------------------------------------ */
/*  Forward History                                                    */
/* ------------------------------------------------------------------ */

/**
 * @typedef {Object} ForwardedPost
 * @property {string} hash       - SHA-256 dedup hash.
 * @property {string} author     - Post author name.
 * @property {string} text       - Full post text.
 * @property {string} group      - Group name or ID.
 * @property {number} timestamp  - Epoch ms when the post was forwarded.
 * @property {string[]} keywords - Keywords that triggered the match.
 */

/**
 * Get forwarded-post history.
 *
 * @returns {Promise<ForwardedPost[]>}
 */
export async function getForwardHistory() {
  const data = await storageGet(KEY_FORWARD_HISTORY);
  return data[KEY_FORWARD_HISTORY] || [];
}

/**
 * Append a forwarded post to history, capping at {@link MAX_FORWARD_HISTORY}.
 * Oldest entries are discarded first.
 *
 * @param {ForwardedPost} post - The forwarded post to record.
 * @returns {Promise<void>}
 */
export async function appendForwardHistory(post) {
  const history = await getForwardHistory();

  const stamped = { timestamp: Date.now(), ...post };
  history.push(stamped);

  const trimmed = history.slice(-MAX_FORWARD_HISTORY);
  await storageSet({ [KEY_FORWARD_HISTORY]: trimmed });
}

/* ------------------------------------------------------------------ */
/*  Seen Hashes (deduplication)                                        */
/* ------------------------------------------------------------------ */

/**
 * Get the full seen-hash map.
 * Each key is a SHA-256 hex string; each value is the epoch ms when it
 * was first seen.
 *
 * @returns {Promise<Record<string, number>>}
 */
export async function getSeenHashes() {
  const data = await storageGet(KEY_SEEN_HASHES);
  return data[KEY_SEEN_HASHES] || {};
}

/**
 * Replace the entire seen-hash map.
 *
 * @param {Record<string, number>} hashes - New hash map.
 * @returns {Promise<void>}
 */
export async function setSeenHashes(hashes) {
  await storageSet({ [KEY_SEEN_HASHES]: hashes });
}

/* ------------------------------------------------------------------ */
/*  Onboarding                                                         */
/* ------------------------------------------------------------------ */

/**
 * Check whether the user has completed the onboarding wizard.
 *
 * @returns {Promise<boolean>}
 */
export async function isOnboardingComplete() {
  const settings = await getSettings();
  return settings.onboardingComplete;
}

/**
 * Mark the onboarding wizard as completed.
 *
 * @returns {Promise<void>}
 */
export async function setOnboardingComplete() {
  await setSettings({ onboardingComplete: true });
}

/* ------------------------------------------------------------------ */
/*  Re-export DEFAULTS for consumers that need the shape               */
/* ------------------------------------------------------------------ */

export { DEFAULTS };
