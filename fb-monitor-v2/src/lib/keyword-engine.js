/**
 * @fileoverview Keyword Matching Engine for Groups Watcher v2.
 *
 * Provides a configurable, multi-mode keyword matcher that supports:
 * - OR / AND / NOT matching modes
 * - Plain-text and RegExp keywords (auto-compiled with 'i' flag)
 * - Whole-word boundary matching (\b…\b)
 * - Author whitelist / blacklist filtering
 * - Exclude-keyword disqualification
 *
 * All matching is case-insensitive by default.
 *
 * @module lib/keyword-engine
 */

/* ------------------------------------------------------------------ */
/*  Type Definitions                                                   */
/* ------------------------------------------------------------------ */

/**
 * @typedef {Object} MatchConfig
 * @property {string[]}          keywords        - Keywords or regex patterns to match.
 * @property {'OR'|'AND'|'NOT'}  mode            - Matching mode.
 * @property {boolean}           useRegex        - Interpret keywords as regex patterns.
 * @property {boolean}           wholeWord       - Wrap keywords in \b…\b for word-boundary matching.
 * @property {string[]}          excludeKeywords - Keywords that disqualify the post.
 * @property {string[]}          authorWhitelist - Only allow these authors (empty = allow all).
 * @property {string[]}          authorBlacklist - Block these authors.
 */

/**
 * @typedef {Object} MatchResult
 * @property {boolean}  matched  - Whether the post passed all matching criteria.
 * @property {string[]} keywords - The specific keywords that matched (may be empty).
 * @property {boolean}  excluded - Whether the post was excluded by blacklist or exclude keywords.
 */

/* ------------------------------------------------------------------ */
/*  Public API                                                         */
/* ------------------------------------------------------------------ */

/**
 * Evaluate a post's text and author against the full keyword matching
 * configuration.
 *
 * **Evaluation order:**
 * 1. Author blacklist → if listed, immediately excluded.
 * 2. Author whitelist → if non-empty and author absent, immediately rejected.
 * 3. Exclude keywords → if any match the text, immediately excluded.
 * 4. Main keyword matching by mode (OR / AND / NOT).
 *
 * @param {string}      text   - Full post body text.
 * @param {string}      author - Post author display name.
 * @param {MatchConfig} config - Keyword matching configuration.
 * @returns {MatchResult} Result object with `matched`, `keywords`, and `excluded` flags.
 *
 * @example
 * const result = matchKeywords(
 *   'Big sale on laptops today!',
 *   'Alice',
 *   {
 *     keywords: ['sale', 'discount'],
 *     mode: 'OR',
 *     useRegex: false,
 *     wholeWord: false,
 *     excludeKeywords: ['spam'],
 *     authorWhitelist: [],
 *     authorBlacklist: ['SpamBot'],
 *   }
 * );
 * // → { matched: true, keywords: ['sale'], excluded: false }
 */
export function matchKeywords(text, author, config) {
  const {
    keywords = [],
    mode = 'OR',
    useRegex = false,
    wholeWord = false,
    excludeKeywords = [],
    authorWhitelist = [],
    authorBlacklist = [],
  } = config;

  /* ---- 1. Author blacklist ---- */
  if (isAuthorListed(author, authorBlacklist)) {
    return { matched: false, keywords: [], excluded: true };
  }

  /* ---- 2. Author whitelist ---- */
  if (authorWhitelist.length > 0 && !isAuthorListed(author, authorWhitelist)) {
    return { matched: false, keywords: [], excluded: false };
  }

  /* ---- 3. Exclude keywords ---- */
  for (const excl of excludeKeywords) {
    const re = buildMatcher(excl, useRegex, wholeWord);
    if (re && re.test(text)) {
      return { matched: false, keywords: [], excluded: true };
    }
  }

  /* ---- 4. Main keyword matching ---- */

  // Edge case: no keywords configured — nothing can match.
  if (keywords.length === 0) {
    return { matched: false, keywords: [], excluded: false };
  }

  /** @type {string[]} */
  const hits = [];

  for (const kw of keywords) {
    const re = buildMatcher(kw, useRegex, wholeWord);
    if (re && re.test(text)) {
      hits.push(kw);
    }
  }

  let matched = false;

  switch (mode) {
    case 'OR':
      // At least one keyword must match.
      matched = hits.length > 0;
      break;

    case 'AND':
      // Every keyword must match.
      matched = hits.length === keywords.length;
      break;

    case 'NOT':
      // None of the keywords should match.
      matched = hits.length === 0;
      break;

    default:
      // Fallback to OR for unknown modes.
      matched = hits.length > 0;
      break;
  }

  return { matched, keywords: hits, excluded: false };
}

/* ------------------------------------------------------------------ */
/*  Regex Validation                                                   */
/* ------------------------------------------------------------------ */

/**
 * Test whether a string is a valid regular expression.
 *
 * @param {string} pattern - The pattern to validate.
 * @returns {boolean} `true` if the pattern compiles without error.
 *
 * @example
 * isValidRegex('sale\\d+');  // true
 * isValidRegex('[unclosed'); // false
 */
export function isValidRegex(pattern) {
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  Matcher Builder                                                    */
/* ------------------------------------------------------------------ */

/**
 * Build a RegExp from a keyword string, respecting the `useRegex` and
 * `wholeWord` flags.
 *
 * - If `useRegex` is true the keyword is used as-is (with 'i' flag).
 * - If `useRegex` is false the keyword is escaped first.
 * - If `wholeWord` is true the (possibly escaped) pattern is wrapped in
 *   `\b…\b` for word-boundary matching.
 *
 * Returns `null` if the keyword is empty or the regex is invalid, so the
 * caller can safely skip it.
 *
 * @param {string}  keyword   - Raw keyword or regex pattern.
 * @param {boolean} useRegex  - Treat the keyword as a regex.
 * @param {boolean} wholeWord - Enforce word-boundary matching.
 * @returns {RegExp|null} Compiled RegExp or `null` on failure.
 *
 * @example
 * buildMatcher('sale', false, true);
 * // → /\bsale\b/i
 *
 * buildMatcher('promo\\d+', true, false);
 * // → /promo\d+/i
 */
export function buildMatcher(keyword, useRegex, wholeWord) {
  if (!keyword || keyword.trim().length === 0) {
    return null;
  }

  let pattern = keyword.trim();

  if (!useRegex) {
    // Escape all regex meta-characters for a literal match
    pattern = escapeRegExp(pattern);
  }

  if (wholeWord) {
    pattern = `\\b${pattern}\\b`;
  }

  try {
    return new RegExp(pattern, 'i');
  } catch {
    // Invalid regex even after processing — skip silently
    console.warn(`[keyword-engine] Invalid pattern skipped: "${keyword}"`);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Internal Helpers                                                   */
/* ------------------------------------------------------------------ */

/**
 * Escape special regex characters in a string so it can be used as a
 * literal match inside a RegExp.
 *
 * @param {string} str - The string to escape.
 * @returns {string} Escaped string safe for `new RegExp(...)`.
 * @private
 */
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Case-insensitive check whether an author name appears in a list.
 *
 * @param {string}   author - Author display name.
 * @param {string[]} list   - List of author names to compare against.
 * @returns {boolean} `true` if the author is found in the list.
 * @private
 */
function isAuthorListed(author, list) {
  if (!author || list.length === 0) {
    return false;
  }
  const normalised = author.trim().toLowerCase();
  return list.some((name) => name.trim().toLowerCase() === normalised);
}
