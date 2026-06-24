/**
 * @fileoverview Keyword Suggestion Module for Groups Watcher v2.
 *
 * Analyses the text of recently forwarded posts to surface the most
 * frequently occurring meaningful words.  This helps users discover
 * new keywords they might want to add to their watch list.
 *
 * @module lib/suggest
 */

/* ------------------------------------------------------------------ */
/*  Stop Words                                                         */
/* ------------------------------------------------------------------ */

/**
 * Common English stop words that carry little semantic value.
 * These are filtered out during tokenization to ensure suggestions
 * are meaningful and actionable.
 *
 * @type {ReadonlySet<string>}
 */
const STOP_WORDS = new Set([
  // Articles & determiners
  'the', 'a', 'an', 'this', 'that', 'these', 'those', 'some', 'any', 'each',
  'every', 'all', 'both', 'few', 'more', 'most', 'other', 'such', 'no', 'nor',

  // Pronouns
  'i', 'me', 'my', 'mine', 'myself',
  'you', 'your', 'yours', 'yourself',
  'he', 'him', 'his', 'himself',
  'she', 'her', 'hers', 'herself',
  'it', 'its', 'itself',
  'we', 'us', 'our', 'ours', 'ourselves',
  'they', 'them', 'their', 'theirs', 'themselves',
  'who', 'whom', 'whose', 'which', 'what',

  // Prepositions & conjunctions
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'up', 'about',
  'into', 'through', 'during', 'before', 'after', 'above', 'below', 'between',
  'out', 'off', 'over', 'under', 'again', 'and', 'but', 'or', 'if', 'then',
  'else', 'when', 'than', 'because', 'while', 'where', 'so', 'as', 'until',
  'since', 'unless', 'although', 'though',

  // Common verbs & auxiliaries
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'having',
  'do', 'does', 'did', 'doing', 'done',
  'will', 'would', 'shall', 'should', 'may', 'might', 'must',
  'can', 'could',
  'get', 'got', 'getting',

  // Adverbs & misc
  'not', 'very', 'just', 'also', 'now', 'here', 'there', 'how', 'why',
  'too', 'only', 'own', 'same', 'much', 'many',
]);

/* ------------------------------------------------------------------ */
/*  Tokenization                                                       */
/* ------------------------------------------------------------------ */

/**
 * Tokenize a block of text into an array of meaningful lowercase words.
 *
 * **Processing steps:**
 * 1. Convert to lowercase.
 * 2. Replace non-alphabetic characters with spaces.
 * 3. Split on whitespace.
 * 4. Discard tokens shorter than 3 characters.
 * 5. Discard tokens found in the {@link STOP_WORDS} set.
 *
 * @param {string} text - Raw text to tokenize.
 * @returns {string[]} Array of cleaned, meaningful tokens.
 *
 * @example
 * tokenize('Looking to BUY a used laptop!');
 * // → ['looking', 'buy', 'used', 'laptop']
 */
export function tokenize(text) {
  if (!text || typeof text !== 'string') {
    return [];
  }

  return text
    .toLowerCase()
    .replace(/[^a-z]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

/* ------------------------------------------------------------------ */
/*  Suggestion Generator                                               */
/* ------------------------------------------------------------------ */

/**
 * Analyse the most recent forwarded posts and return the top 10 most
 * frequently occurring meaningful words as keyword suggestions.
 *
 * Only the last 100 entries of `forwardHistory` are considered to keep
 * suggestions timely and relevant.
 *
 * @param {Array<{text: string}>} forwardHistory - Array of forwarded post
 *   objects, each containing at least a `text` property with the post body.
 * @returns {string[]} Up to 10 suggested keywords, sorted by descending
 *   frequency.
 *
 * @example
 * const history = [
 *   { text: 'Selling a laptop in great condition' },
 *   { text: 'Laptop for sale, barely used' },
 *   { text: 'Looking for a cheap laptop' },
 * ];
 * getSuggestions(history);
 * // → ['laptop', 'selling', 'sale', 'great', 'condition', 'barely', 'used', 'looking', 'cheap']
 */
export function getSuggestions(forwardHistory) {
  if (!Array.isArray(forwardHistory) || forwardHistory.length === 0) {
    return [];
  }

  // Consider only the most recent 100 entries
  const recentEntries = forwardHistory.slice(-100);

  /** @type {Map<string, number>} word → occurrence count */
  const freq = new Map();

  for (const entry of recentEntries) {
    if (!entry || typeof entry.text !== 'string') {
      continue;
    }

    const tokens = tokenize(entry.text);

    // Use a set per entry to count each word only once per post,
    // giving a more representative "document frequency" style score.
    const uniqueTokens = new Set(tokens);

    for (const token of uniqueTokens) {
      freq.set(token, (freq.get(token) || 0) + 1);
    }
  }

  // Sort by frequency (descending), then alphabetically for ties
  const sorted = [...freq.entries()]
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    })
    .slice(0, 10)
    .map(([word]) => word);

  return sorted;
}
