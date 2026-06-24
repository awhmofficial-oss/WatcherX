// ============================================================
// Groups Watcher v2 — Message Batcher (ES Module)
// ============================================================

/**
 * @file batcher.js
 * @module batcher
 * @description 3-mode message batching / throttling system for controlling
 *   how frequently Discord webhook notifications are sent.
 *
 *   Modes:
 *   1. **realtime** — Immediately calls sendFn on enqueue.
 *   2. **timer**    — Queues items, flushes at intervals via `chrome.alarms`.
 *   3. **cooldown** — Enforces a minimum gap (seconds) between sends.
 *
 *   This is an ES module intended for the background service worker.
 */

/** @const {string} Chrome alarm name used for timer-mode periodic flushes. */
const BATCH_ALARM_NAME = 'batchFlush';

/** @const {number} Default batch interval in minutes for timer mode. */
const DEFAULT_BATCH_MINUTES = 5;

/** @const {number} Default max queue size before auto-flushing in timer mode. */
const DEFAULT_BATCH_COUNT = 10;

/** @const {number} Default cooldown period in seconds for cooldown mode. */
const DEFAULT_COOLDOWN_SEC = 30;

/**
 * @typedef {Object} QueueItem
 * @property {Object} post — The extracted post data object.
 * @property {string[]} matchedKeywords — Array of matched keywords.
 * @property {number} enqueuedAt — Timestamp when the item was added to the queue.
 */

/**
 * @typedef {'realtime' | 'timer' | 'cooldown'} BatcherMode
 */

/**
 * @typedef {Object} BatcherConfig
 * @property {number} [batchMinutes] — Interval for timer mode (in minutes).
 * @property {number} [batchCount]   — Max queue size before auto-flush in timer mode.
 * @property {number} [cooldownSec]  — Minimum seconds between sends in cooldown mode.
 */

// ============================================================
// Batcher Factory
// ============================================================

/**
 * Create a new message batcher instance.
 *
 * @param {function(Object, string[]): Promise<*>} sendFn — The function to call
 *   when items are ready to send. Receives `(postData, matchedKeywords)`.
 *   Should return a Promise.
 * @returns {Object} A batcher object with enqueue, flush, setMode, etc.
 *
 * @example
 * const batcher = createBatcher(async (post, keywords) => {
 *   const embed = buildEmbed(post, keywords);
 *   await sendWebhook(webhookUrl, embed);
 * });
 *
 * batcher.setMode('timer', { batchMinutes: 5, batchCount: 10 });
 * batcher.enqueue(postData, ['keyword1', 'keyword2']);
 */
export function createBatcher(sendFn) {
  if (typeof sendFn !== 'function') {
    throw new Error('[Batcher] sendFn must be a function.');
  }

  // ---- Internal State ----

  /** @type {QueueItem[]} */
  let queue = [];

  /** @type {BatcherMode} */
  let currentMode = 'realtime';

  /** @type {BatcherConfig} */
  let config = {
    batchMinutes: DEFAULT_BATCH_MINUTES,
    batchCount: DEFAULT_BATCH_COUNT,
    cooldownSec: DEFAULT_COOLDOWN_SEC,
  };

  /** @type {number} Timestamp of the last send (for cooldown mode). */
  let lastSendTime = 0;

  /** @type {number|null} Cooldown timer handle. */
  let cooldownTimerId = null;

  /** @type {boolean} Whether a flush is currently in progress. */
  let isFlushing = false;

  // ============================================================
  // Public Methods
  // ============================================================

  /**
   * Add a post and its matched keywords to the queue.
   *
   * Behavior depends on the current mode:
   *   - **realtime**: Immediately calls sendFn.
   *   - **timer**: Queues the item. If queue reaches `batchCount`, auto-flushes.
   *   - **cooldown**: Sends immediately if cooldown has elapsed; otherwise queues
   *     and schedules a deferred send.
   *
   * @param {Object} post — The extracted post data object.
   * @param {string[]} matchedKeywords — Array of keywords that matched.
   */
  function enqueue(post, matchedKeywords) {
    /** @type {QueueItem} */
    const item = {
      post: post,
      matchedKeywords: matchedKeywords || [],
      enqueuedAt: Date.now(),
    };

    switch (currentMode) {
      case 'realtime':
        _sendItem(item);
        break;

      case 'timer':
        queue.push(item);
        console.log(
          '[Batcher] Queued item. Queue size: ' + queue.length + '/' + config.batchCount
        );
        // Auto-flush if queue is full
        if (queue.length >= config.batchCount) {
          console.log('[Batcher] Queue full, auto-flushing...');
          flush();
        }
        break;

      case 'cooldown':
        _handleCooldown(item);
        break;

      default:
        // Fallback to realtime
        _sendItem(item);
    }
  }

  /**
   * Process all queued items through sendFn.
   * Items are sent sequentially to respect rate limits.
   *
   * @returns {Promise<number>} The number of items processed.
   */
  async function flush() {
    if (isFlushing) {
      console.log('[Batcher] Flush already in progress, skipping.');
      return 0;
    }

    if (queue.length === 0) {
      return 0;
    }

    isFlushing = true;
    const itemsToFlush = queue.splice(0); // Take all items out of queue
    let processed = 0;

    console.log('[Batcher] Flushing ' + itemsToFlush.length + ' queued items...');

    for (let i = 0; i < itemsToFlush.length; i++) {
      try {
        await _sendItem(itemsToFlush[i]);
        processed++;
      } catch (e) {
        console.error('[Batcher] Error sending item during flush:', e.message);
        // Re-queue failed items at the front
        queue.unshift(itemsToFlush[i]);
      }
    }

    isFlushing = false;
    lastSendTime = Date.now();

    console.log(
      '[Batcher] Flush complete. Processed: ' + processed + '. Remaining: ' + queue.length
    );
    return processed;
  }

  /**
   * Switch the batcher to a different mode and update configuration.
   *
   * @param {BatcherMode} mode — The new mode: `'realtime'`, `'timer'`, or `'cooldown'`.
   * @param {BatcherConfig} [newConfig] — Optional configuration overrides.
   */
  function setMode(mode, newConfig) {
    // Validate mode
    if (!['realtime', 'timer', 'cooldown'].includes(mode)) {
      console.error('[Batcher] Invalid mode: ' + mode + '. Ignoring.');
      return;
    }

    const previousMode = currentMode;
    currentMode = mode;

    // Merge config
    if (newConfig) {
      if (typeof newConfig.batchMinutes === 'number' && newConfig.batchMinutes > 0) {
        config.batchMinutes = newConfig.batchMinutes;
      }
      if (typeof newConfig.batchCount === 'number' && newConfig.batchCount > 0) {
        config.batchCount = newConfig.batchCount;
      }
      if (typeof newConfig.cooldownSec === 'number' && newConfig.cooldownSec > 0) {
        config.cooldownSec = newConfig.cooldownSec;
      }
    }

    // Tear down previous mode's resources
    _teardownMode(previousMode);

    // Set up new mode's resources
    _setupMode(mode);

    console.log(
      '[Batcher] Mode changed: ' +
        previousMode +
        ' → ' +
        mode +
        ' (config: ' +
        JSON.stringify(config) +
        ')'
    );
  }

  /**
   * Get the current number of items in the queue.
   *
   * @returns {number} The queue size.
   */
  function getQueueSize() {
    return queue.length;
  }

  /**
   * Empty the queue without processing items.
   * Useful when the user changes settings and wants a fresh start.
   *
   * @returns {number} The number of items that were cleared.
   */
  function clear() {
    const count = queue.length;
    queue = [];
    console.log('[Batcher] Queue cleared. ' + count + ' items removed.');
    return count;
  }

  /**
   * Get current batcher state for diagnostics.
   *
   * @returns {{
   *   mode: BatcherMode,
   *   queueSize: number,
   *   config: BatcherConfig,
   *   isFlushing: boolean,
   *   lastSendTime: number
   * }}
   */
  function getState() {
    return {
      mode: currentMode,
      queueSize: queue.length,
      config: { ...config },
      isFlushing: isFlushing,
      lastSendTime: lastSendTime,
    };
  }

  // ============================================================
  // Internal Helpers
  // ============================================================

  /**
   * Send a single queue item through sendFn.
   *
   * @param {QueueItem} item — The queue item to send.
   * @returns {Promise<*>} The result from sendFn.
   * @private
   */
  async function _sendItem(item) {
    lastSendTime = Date.now();
    return sendFn(item.post, item.matchedKeywords);
  }

  /**
   * Handle the cooldown mode logic for a newly enqueued item.
   *
   * If enough time has passed since the last send, sends immediately.
   * Otherwise, queues the item and schedules a deferred send.
   *
   * @param {QueueItem} item — The queue item to handle.
   * @private
   */
  function _handleCooldown(item) {
    const now = Date.now();
    const cooldownMs = config.cooldownSec * 1000;
    const elapsed = now - lastSendTime;

    if (elapsed >= cooldownMs || lastSendTime === 0) {
      // Cooldown has elapsed — send immediately
      _sendItem(item);
    } else {
      // Still in cooldown — queue and schedule
      queue.push(item);
      console.log(
        '[Batcher] Cooldown active. Queued. Will send in ' +
          Math.ceil((cooldownMs - elapsed) / 1000) +
          's.'
      );

      // Schedule a deferred flush if not already scheduled
      if (cooldownTimerId === null) {
        const delayMs = cooldownMs - elapsed;
        cooldownTimerId = setTimeout(function () {
          cooldownTimerId = null;
          _flushCooldownQueue();
        }, delayMs);
      }
    }
  }

  /**
   * Flush queued items during cooldown mode, one at a time with
   * cooldown gaps between each send.
   *
   * @private
   */
  async function _flushCooldownQueue() {
    if (queue.length === 0) return;

    const item = queue.shift();
    try {
      await _sendItem(item);
    } catch (e) {
      console.error('[Batcher] Cooldown send error:', e.message);
      queue.unshift(item); // Re-queue on failure
    }

    // If more items remain, schedule the next one
    if (queue.length > 0) {
      const cooldownMs = config.cooldownSec * 1000;
      cooldownTimerId = setTimeout(function () {
        cooldownTimerId = null;
        _flushCooldownQueue();
      }, cooldownMs);
    }
  }

  /**
   * Set up resources for the given mode.
   *
   * @param {BatcherMode} mode — The mode to set up.
   * @private
   */
  function _setupMode(mode) {
    if (mode === 'timer') {
      // Create a chrome.alarms periodic alarm for timer-based flushing
      try {
        chrome.alarms.create(BATCH_ALARM_NAME, {
          periodInMinutes: config.batchMinutes,
        });
        console.log(
          '[Batcher] Timer alarm created: every ' + config.batchMinutes + ' minutes.'
        );
      } catch (e) {
        console.error('[Batcher] Failed to create timer alarm:', e.message);
      }
    }
    // Realtime and cooldown don't need setup beyond state
  }

  /**
   * Tear down resources for the given mode.
   *
   * @param {BatcherMode} mode — The mode being torn down.
   * @private
   */
  function _teardownMode(mode) {
    if (mode === 'timer') {
      // Remove the timer alarm
      try {
        chrome.alarms.clear(BATCH_ALARM_NAME);
      } catch (_e) {
        // Alarm may not exist
      }
    }

    if (mode === 'cooldown') {
      // Clear any pending cooldown timer
      if (cooldownTimerId !== null) {
        clearTimeout(cooldownTimerId);
        cooldownTimerId = null;
      }
    }
  }

  // ============================================================
  // Return Public Interface
  // ============================================================

  return {
    enqueue: enqueue,
    flush: flush,
    setMode: setMode,
    getQueueSize: getQueueSize,
    clear: clear,
    getState: getState,
  };
}
