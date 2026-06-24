/**
 * @fileoverview Deduplication Module for Groups Watcher v2.
 *
 * Generates SHA-256 fingerprints for scraped posts and maintains a
 * time-stamped seen-set in chrome.storage.local so that duplicate posts
 * are never forwarded twice.  Expired hashes are pruned automatically
 * to keep storage usage bounded.
 *
 * @module lib/dedup
 */

import { getSeenHashes, setSeenHashes } from './storage.js';

/* ------------------------------------------------------------------ */
/*  Hash Generation                                                    */
/* ------------------------------------------------------------------ */

/**
 * Generate a deterministic SHA-256 hex hash from the combination of
 * author name, post timestamp, and the first 100 characters of the
 * post body.  This triple is sufficient to uniquely fingerprint a post
 * while remaining resilient to minor DOM re-renders.
 *
 * @param {string} author        - Post author display name.
 * @param {string} timestamp     - Raw timestamp string as scraped from the DOM.
 * @param {string} textFirst100  - First 100 characters of the post body text.
 * @returns {Promise<string>} 64-character lowercase hex SHA-256 digest.
 *
 * @example
 * const hash = await generateHash('Alice', '2h', 'Looking to buy a used laptop');
 * // → "a3f1c0..."
 */
export async function generateHash(author, timestamp, textFirst100) {
  const raw = `${author}|${timestamp}|${textFirst100}`;
  const encoded = new TextEncoder().encode(raw);

  try {
    const buffer = await crypto.subtle.digest('SHA-256', encoded);
    const byteArray = new Uint8Array(buffer);

    // Convert each byte to a two-character hex string
    return Array.from(byteArray)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch (err) {
    // Fallback: should never happen in an extension context, but guard
    // against environments where crypto.subtle is unavailable.
    throw new Error(`generateHash: crypto.subtle.digest failed — ${err.message}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Duplicate Detection                                                */
/* ------------------------------------------------------------------ */

/**
 * Check whether a post hash has already been seen.
 *
 * @param {string} hash - SHA-256 hex string to look up.
 * @returns {Promise<boolean>} `true` if the hash exists in the seen-set.
 *
 * @example
 * if (await isDuplicate(hash)) {
 *   console.log('Skipping duplicate post');
 * }
 */
export async function isDuplicate(hash) {
  try {
    const hashes = await getSeenHashes();
    return Object.prototype.hasOwnProperty.call(hashes, hash);
  } catch (err) {
    console.error('[dedup] isDuplicate error:', err);
    // Err on the side of caution: treat storage errors as "not seen"
    // so we don't silently drop posts.
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  Mark as Seen                                                       */
/* ------------------------------------------------------------------ */

/**
 * Record a hash in the seen-set with the current timestamp.
 *
 * @param {string} hash - SHA-256 hex string to record.
 * @returns {Promise<void>}
 *
 * @example
 * await markSeen(hash);
 */
export async function markSeen(hash) {
  try {
    const hashes = await getSeenHashes();
    hashes[hash] = Date.now();
    await setSeenHashes(hashes);
  } catch (err) {
    console.error('[dedup] markSeen error:', err);
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/*  Expiry / Cleanup                                                   */
/* ------------------------------------------------------------------ */

/**
 * Remove all seen-hash entries older than the given TTL.
 * Defaults to 24 hours (86 400 000 ms).
 *
 * @param {number} [ttlMs=86400000] - Maximum age in milliseconds.
 *   Entries whose timestamp is older than `Date.now() - ttlMs` will be
 *   pruned.
 * @returns {Promise<number>} The number of entries that were removed.
 *
 * @example
 * // Remove entries older than 12 hours
 * const removed = await cleanExpired(12 * 60 * 60 * 1000);
 * console.log(`Pruned ${removed} stale hashes`);
 */
export async function cleanExpired(ttlMs = 86_400_000) {
  try {
    const hashes = await getSeenHashes();
    const cutoff = Date.now() - ttlMs;
    let removedCount = 0;

    /** @type {Record<string, number>} */
    const kept = {};

    for (const [hash, seenAt] of Object.entries(hashes)) {
      if (seenAt >= cutoff) {
        kept[hash] = seenAt;
      } else {
        removedCount++;
      }
    }

    await setSeenHashes(kept);
    return removedCount;
  } catch (err) {
    console.error('[dedup] cleanExpired error:', err);
    throw err;
  }
}
