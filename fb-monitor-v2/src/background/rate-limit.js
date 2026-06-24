// ============================================================
// Groups Watcher v2 — Adaptive Rate Limiter (ES Module)
// ============================================================

/**
 * @file rate-limit.js
 * @module rate-limit
 * @description Adaptive rate-limit handler for Discord webhook requests.
 *   Implements exponential backoff, Retry-After header parsing, and
 *   automatic pausing after consecutive 429 responses.
 *
 *   This is an ES module intended for the background service worker.
 */

/** @const {number[]} Exponential backoff tiers in milliseconds. */
const BACKOFF_TIERS = [1000, 2000, 4000, 8000, 16000];

/** @const {number} Maximum number of consecutive 429s before pausing. */
const MAX_CONSECUTIVE_FAILURES = 3;

/** @const {number} Pause duration after hitting the failure threshold (ms). 5 minutes. */
const PAUSE_DURATION_MS = 5 * 60 * 1000;

/** @const {number} Default backoff when no Retry-After header is present (ms). */
const DEFAULT_BACKOFF_MS = 1000;

// ============================================================
// Rate Limiter Factory
// ============================================================

/**
 * Create a new rate limiter instance.
 *
 * The limiter tracks consecutive failures, computes exponential backoff,
 * and automatically pauses sending after too many 429 responses.
 *
 * @param {Object} [callbacks] — Optional lifecycle callbacks.
 * @param {function(Object): void} [callbacks.onPause] — Called when the limiter pauses
 *   (after {@link MAX_CONSECUTIVE_FAILURES} consecutive 429s). Receives the limiter state.
 * @param {function(Object): void} [callbacks.onResume] — Called when the limiter resumes
 *   after the pause period expires. Receives the limiter state.
 * @returns {Object} A rate limiter object with methods to check, record, and manage state.
 *
 * @example
 * const limiter = createRateLimiter({
 *   onPause: (state) => console.log('Paused!', state),
 *   onResume: (state) => console.log('Resumed!', state),
 * });
 *
 * if (limiter.canSend()) {
 *   const result = await sendWebhook(...);
 *   if (result.success) limiter.recordSuccess();
 *   else limiter.recordFailure(result.status, result.retryAfter);
 * }
 */
export function createRateLimiter(callbacks = {}) {
  const { onPause, onResume } = callbacks;

  // ---- Internal State ----

  /** @type {number} Number of consecutive 429 failures. */
  let consecutiveFailures = 0;

  /** @type {boolean} Whether sending is currently paused. */
  let paused = false;

  /** @type {number} Timestamp (ms) when the pause expires. 0 = not paused. */
  let pauseUntil = 0;

  /** @type {number} Current backoff delay in milliseconds. */
  let currentBackoffMs = 0;

  /** @type {number} Timestamp of the last successful send. */
  let lastSendTime = 0;

  /** @type {number|null} Resume timer handle. */
  let resumeTimerId = null;

  // ============================================================
  // Public Methods
  // ============================================================

  /**
   * Check whether the limiter currently allows sending.
   *
   * Returns `false` if:
   *   - The limiter is paused (too many 429s).
   *   - The backoff period has not yet elapsed since the last failure.
   *
   * Also checks if a pause has expired and auto-resumes.
   *
   * @returns {boolean} `true` if sending is allowed, `false` otherwise.
   */
  function canSend() {
    const now = Date.now();

    // Check if pause has expired
    if (paused && pauseUntil > 0 && now >= pauseUntil) {
      _resume();
    }

    if (paused) return false;

    // Check backoff period
    if (currentBackoffMs > 0 && lastSendTime > 0) {
      const elapsed = now - lastSendTime;
      if (elapsed < currentBackoffMs) {
        return false;
      }
    }

    return true;
  }

  /**
   * Record a successful webhook send.
   * Resets the consecutive failure counter and clears any backoff.
   */
  function recordSuccess() {
    consecutiveFailures = 0;
    currentBackoffMs = 0;
    lastSendTime = Date.now();
  }

  /**
   * Record a failed webhook send (e.g. a 429 rate-limit response).
   *
   * Updates the consecutive failure counter, computes the next backoff
   * tier, and triggers a pause if the failure threshold is reached.
   *
   * @param {number} status — The HTTP response status code.
   * @param {Object|null} [headers] — Response headers (or a numeric Retry-After in ms).
   */
  function recordFailure(status, headers) {
    lastSendTime = Date.now();

    if (status === 429) {
      consecutiveFailures++;

      // Parse Retry-After from headers or numeric value
      currentBackoffMs = _parseRetryAfter(headers);

      // If no Retry-After, use exponential backoff tiers
      if (currentBackoffMs === 0) {
        const tierIndex = Math.min(
          consecutiveFailures - 1,
          BACKOFF_TIERS.length - 1
        );
        currentBackoffMs = BACKOFF_TIERS[tierIndex];
      }

      console.warn(
        '[Groups Watcher] Rate limited (429). Consecutive failures: ' +
          consecutiveFailures +
          '. Backoff: ' +
          currentBackoffMs +
          'ms.'
      );

      // Auto-pause after threshold
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        _pause();
      }
    } else {
      // Non-429 failures get a basic backoff but don't increment the 429 counter
      currentBackoffMs = DEFAULT_BACKOFF_MS;
      console.warn(
        '[Groups Watcher] Webhook failure (HTTP ' +
          status +
          '). Applying ' +
          currentBackoffMs +
          'ms backoff.'
      );
    }
  }

  /**
   * Get the current backoff delay in milliseconds.
   *
   * @returns {number} The backoff delay. 0 if no backoff is active.
   */
  function getBackoffMs() {
    return currentBackoffMs;
  }

  /**
   * Check if the limiter is currently in a paused state.
   *
   * @returns {boolean} `true` if paused.
   */
  function isPaused() {
    // Check for expired pause
    if (paused && pauseUntil > 0 && Date.now() >= pauseUntil) {
      _resume();
    }
    return paused;
  }

  /**
   * Get the full internal state of the rate limiter.
   *
   * @returns {{
   *   consecutiveFailures: number,
   *   isPaused: boolean,
   *   pauseUntil: number,
   *   backoffMs: number,
   *   lastSendTime: number
   * }} The current limiter state.
   */
  function getState() {
    return {
      consecutiveFailures: consecutiveFailures,
      isPaused: paused,
      pauseUntil: pauseUntil,
      backoffMs: currentBackoffMs,
      lastSendTime: lastSendTime,
    };
  }

  /**
   * Reset all rate limiter state. Clears failures, backoff, and pauses.
   */
  function reset() {
    consecutiveFailures = 0;
    paused = false;
    pauseUntil = 0;
    currentBackoffMs = 0;
    lastSendTime = 0;

    if (resumeTimerId !== null) {
      clearTimeout(resumeTimerId);
      resumeTimerId = null;
    }
  }

  // ============================================================
  // Internal Helpers
  // ============================================================

  /**
   * Engage the pause state after exceeding the consecutive failure threshold.
   * @private
   */
  function _pause() {
    paused = true;
    pauseUntil = Date.now() + PAUSE_DURATION_MS;

    console.warn(
      '[Groups Watcher] Rate limiter PAUSED for ' +
        PAUSE_DURATION_MS / 1000 +
        's after ' +
        consecutiveFailures +
        ' consecutive 429s.'
    );

    // Fire onPause callback
    if (typeof onPause === 'function') {
      try {
        onPause(getState());
      } catch (e) {
        console.error('[Groups Watcher] onPause callback error:', e.message);
      }
    }

    // Set up auto-resume timer
    if (resumeTimerId !== null) {
      clearTimeout(resumeTimerId);
    }
    resumeTimerId = setTimeout(function () {
      _resume();
    }, PAUSE_DURATION_MS);
  }

  /**
   * Resume sending after the pause period has expired.
   * @private
   */
  function _resume() {
    paused = false;
    pauseUntil = 0;
    consecutiveFailures = 0;
    currentBackoffMs = 0;

    if (resumeTimerId !== null) {
      clearTimeout(resumeTimerId);
      resumeTimerId = null;
    }

    console.log('[Groups Watcher] Rate limiter RESUMED.');

    // Fire onResume callback
    if (typeof onResume === 'function') {
      try {
        onResume(getState());
      } catch (e) {
        console.error('[Groups Watcher] onResume callback error:', e.message);
      }
    }
  }

  /**
   * Parse a Retry-After value from various input formats.
   *
   * Accepts:
   *   - A number (ms) directly from the `retryAfter` property.
   *   - A Headers object or plain object with a `get('Retry-After')` method.
   *   - A plain object with a `retryAfter` or `retry-after` property (seconds).
   *
   * @param {*} headers — The headers or numeric value to parse.
   * @returns {number} The retry delay in milliseconds, or 0 if not parseable.
   * @private
   */
  function _parseRetryAfter(headers) {
    if (!headers) return 0;

    // Direct numeric value (already in ms from discord.js)
    if (typeof headers === 'number') {
      return headers > 0 ? headers : 0;
    }

    // Headers object with get() method
    if (typeof headers.get === 'function') {
      const raw = headers.get('Retry-After') || headers.get('retry-after');
      if (raw) {
        const seconds = parseFloat(raw);
        if (!isNaN(seconds) && seconds > 0) {
          return seconds * 1000;
        }
      }
    }

    // Plain object with retryAfter property (seconds)
    if (typeof headers === 'object') {
      const raw = headers.retryAfter || headers['retry-after'] || headers['Retry-After'];
      if (raw) {
        const val = parseFloat(raw);
        if (!isNaN(val) && val > 0) {
          // If > 100, assume it's already in ms; otherwise treat as seconds
          return val > 100 ? val : val * 1000;
        }
      }
    }

    return 0;
  }

  // ============================================================
  // Return Public Interface
  // ============================================================

  return {
    canSend: canSend,
    recordSuccess: recordSuccess,
    recordFailure: recordFailure,
    getBackoffMs: getBackoffMs,
    isPaused: isPaused,
    getState: getState,
    reset: reset,
  };
}
