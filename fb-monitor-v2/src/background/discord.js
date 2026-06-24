// ============================================================
// Groups Watcher v2 — Discord Webhook Sender (ES Module)
// ============================================================

/**
 * @file discord.js
 * @module discord
 * @description Discord webhook integration module. Builds rich embed
 *   objects from post data and sends them via Discord's webhook API.
 *   Supports both full-detail and battery-saver embed modes.
 *
 *   This is an ES module intended for the background service worker.
 */

/** @const {number} Discord embed color (blurple). */
const DISCORD_COLOR = 0x5865f2;

/** @const {number} Maximum description length for full embeds. */
const MAX_DESCRIPTION_FULL = 2048;

/** @const {number} Maximum description length for battery-saver embeds. */
const MAX_DESCRIPTION_BATTERY = 500;

/** @const {string} Default footer text. */
const FOOTER_TEXT = 'Groups Watcher v2';

/** @const {string} Discord webhook API content type. */
const CONTENT_TYPE = 'application/json';

// ============================================================
// Embed Builder
// ============================================================

/**
 * Build a Discord embed object from extracted post data.
 *
 * Supports two modes:
 *   - **Full mode**: Includes title, description (max 2048 chars), URL,
 *     color, thumbnail image, fields (Author + Keywords), footer, and
 *     timestamp.
 *   - **Battery-saver mode**: Minimal embed with title, truncated
 *     description (max 500 chars), and URL only — no thumbnail, fields,
 *     or footer to reduce payload size.
 *
 * @param {Object} postData — The extracted post data object.
 * @param {string} postData.id — The post ID.
 * @param {string} postData.text — The full post text content.
 * @param {string} postData.author — The author display name.
 * @param {string} postData.authorUrl — The author profile URL.
 * @param {string} postData.timestamp — The extracted timestamp.
 * @param {string} postData.imageUrl — The first image URL or empty string.
 * @param {string} postData.postUrl — The deep-link permalink.
 * @param {string} postData.groupName — The group display name.
 * @param {string} postData.groupId — The group ID.
 * @param {string[]} matchedKeywords — Array of keywords that matched the post.
 * @param {boolean} [batterySaver=false] — Whether to use battery-saver mode.
 * @returns {Object} A Discord embed object ready for webhook payload.
 */
export function buildEmbed(postData, matchedKeywords, batterySaver = false) {
  const title = truncate(
    '📢 ' + (postData.groupName || 'Unknown Group') + ' — New Match',
    256
  );

  const maxDesc = batterySaver ? MAX_DESCRIPTION_BATTERY : MAX_DESCRIPTION_FULL;
  const description = truncate(postData.text || 'No content available.', maxDesc);

  const url = postData.postUrl || '';

  // Battery-saver: minimal embed
  if (batterySaver) {
    return {
      title: title,
      description: description,
      url: url || undefined,
      color: DISCORD_COLOR,
    };
  }

  // Full mode: rich embed with all details
  /** @type {Object} */
  const embed = {
    title: title,
    description: description,
    url: url || undefined,
    color: DISCORD_COLOR,
    fields: [],
    footer: {
      text: FOOTER_TEXT,
    },
    timestamp: new Date().toISOString(),
  };

  // Author field
  if (postData.author && postData.author !== 'Unknown') {
    /** @type {Object} */
    const authorField = {
      name: '👤 Author',
      value: postData.authorUrl
        ? '[' + escapeMarkdown(postData.author) + '](' + postData.authorUrl + ')'
        : escapeMarkdown(postData.author),
      inline: true,
    };
    embed.fields.push(authorField);
  }

  // Keywords field
  if (matchedKeywords && matchedKeywords.length > 0) {
    embed.fields.push({
      name: '🔑 Keywords',
      value: matchedKeywords.map(function (kw) { return '`' + kw + '`'; }).join(', '),
      inline: true,
    });
  }

  // Group field
  if (postData.groupName) {
    embed.fields.push({
      name: '🏘️ Group',
      value: postData.groupId
        ? '[' + escapeMarkdown(postData.groupName) + '](https://www.facebook.com/groups/' + postData.groupId + ')'
        : escapeMarkdown(postData.groupName),
      inline: true,
    });
  }

  // Thumbnail (post image)
  if (postData.imageUrl) {
    embed.thumbnail = {
      url: postData.imageUrl,
    };
  }

  return embed;
}

// ============================================================
// Webhook Sender
// ============================================================

/**
 * Send an embed payload to a Discord webhook URL.
 *
 * Uses `fetch()` with the `keepalive` flag so the request completes
 * even if the service worker goes idle. Does NOT handle retries —
 * that responsibility belongs to the rate-limit module.
 *
 * @param {string} webhookUrl — The full Discord webhook URL.
 * @param {Object} embedPayload — The Discord embed object to send.
 * @returns {Promise<{ success: boolean, status: number, retryAfter?: number }>}
 *   Result object with HTTP status and optional Retry-After value (in ms).
 */
export async function sendWebhook(webhookUrl, embedPayload) {
  if (!webhookUrl) {
    return { success: false, status: 0 };
  }

  try {
    const body = JSON.stringify({
      embeds: [embedPayload],
    });

    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': CONTENT_TYPE,
      },
      body: body,
      keepalive: true,
    });

    /** @type {{ success: boolean, status: number, retryAfter?: number }} */
    const result = {
      success: response.ok,
      status: response.status,
    };

    // Parse Retry-After header for 429 responses
    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After');
      if (retryAfter) {
        // Retry-After is in seconds, convert to milliseconds
        const retryMs = parseFloat(retryAfter) * 1000;
        if (!isNaN(retryMs) && retryMs > 0) {
          result.retryAfter = retryMs;
        }
      }

      // Also try to parse the JSON body for retry_after field
      try {
        const errorBody = await response.json();
        if (errorBody.retry_after) {
          result.retryAfter = errorBody.retry_after * 1000;
        }
      } catch (_e) {
        // JSON parse failure is non-critical
      }
    }

    if (!response.ok && response.status !== 429) {
      console.warn(
        '[Groups Watcher] Webhook returned status ' + response.status
      );
    }

    return result;
  } catch (error) {
    console.error('[Groups Watcher] Webhook fetch error:', error.message);
    return { success: false, status: 0 };
  }
}

// ============================================================
// Test Webhook
// ============================================================

/**
 * Send a test embed to verify that a Discord webhook URL is valid
 * and operational.
 *
 * @param {string} webhookUrl — The Discord webhook URL to test.
 * @returns {Promise<{ success: boolean, status: number, message: string }>}
 *   Result object with success flag, HTTP status, and a human-readable message.
 */
export async function testWebhook(webhookUrl) {
  if (!webhookUrl) {
    return { success: false, status: 0, message: 'No webhook URL provided.' };
  }

  // Validate URL format
  try {
    const parsed = new URL(webhookUrl);
    if (!parsed.hostname.includes('discord.com') && !parsed.hostname.includes('discordapp.com')) {
      return {
        success: false,
        status: 0,
        message: 'URL does not appear to be a Discord webhook.',
      };
    }
  } catch (_e) {
    return { success: false, status: 0, message: 'Invalid URL format.' };
  }

  const testEmbed = {
    title: '✅ Groups Watcher — Test Notification',
    description:
      'This is a test message from **Groups Watcher v2**.\n\n' +
      'If you can see this, your webhook is configured correctly!',
    color: 0x22c55e, // Green
    footer: {
      text: FOOTER_TEXT + ' • Test',
    },
    timestamp: new Date().toISOString(),
    fields: [
      {
        name: '🔧 Status',
        value: 'Webhook connection verified.',
        inline: true,
      },
      {
        name: '⏱️ Tested At',
        value: new Date().toLocaleString(),
        inline: true,
      },
    ],
  };

  const result = await sendWebhook(webhookUrl, testEmbed);

  if (result.success) {
    return {
      success: true,
      status: result.status,
      message: 'Webhook test successful! Check your Discord channel.',
    };
  }

  /** @type {string} */
  let errorMessage = 'Webhook test failed.';
  if (result.status === 401 || result.status === 403) {
    errorMessage = 'Webhook URL is invalid or has been revoked.';
  } else if (result.status === 404) {
    errorMessage = 'Webhook not found. It may have been deleted.';
  } else if (result.status === 429) {
    errorMessage = 'Rate limited. Please try again in a moment.';
  } else if (result.status === 0) {
    errorMessage = 'Network error. Check your internet connection.';
  } else {
    errorMessage = 'Unexpected error (HTTP ' + result.status + ').';
  }

  return {
    success: false,
    status: result.status,
    message: errorMessage,
  };
}

// ============================================================
// Utility Helpers
// ============================================================

/**
 * Truncate a string to a maximum length, appending "…" if truncated.
 *
 * @param {string} str — The string to truncate.
 * @param {number} maxLen — Maximum allowed length.
 * @returns {string} The truncated string.
 */
function truncate(str, maxLen) {
  if (!str) return '';
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen - 1) + '…';
}

/**
 * Escape special Discord markdown characters in a string.
 *
 * @param {string} text — The text to escape.
 * @returns {string} The escaped text.
 */
function escapeMarkdown(text) {
  if (!text) return '';
  return text.replace(/([*_~`|\\>[\]()])/g, '\\$1');
}
