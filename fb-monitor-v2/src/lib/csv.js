/**
 * @fileoverview Import / Export Module for Groups Watcher v2.
 *
 * Provides helpers to export and import keywords as CSV files and full
 * settings as JSON files.  Uses the standard browser download mechanism
 * (Blob + anchor click) and FileReader for imports.
 *
 * @module lib/csv
 */

/* ------------------------------------------------------------------ */
/*  Internal Helpers                                                   */
/* ------------------------------------------------------------------ */

/**
 * Trigger a file download in the browser by creating an invisible anchor
 * element, setting its `href` to a Blob URL, and programmatically
 * clicking it.
 *
 * @param {Blob}   blob     - The file contents as a Blob.
 * @param {string} filename - Suggested file name for the download.
 * @returns {void}
 *
 * @example
 * const blob = new Blob(['hello'], { type: 'text/plain' });
 * downloadBlob(blob, 'greeting.txt');
 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');

  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';

  document.body.appendChild(anchor);
  anchor.click();

  // Clean up after a short delay to ensure the download starts
  setTimeout(() => {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, 150);
}

/**
 * Read a File object as UTF-8 text.
 *
 * @param {File} file - The File (from an <input type="file"> element).
 * @returns {Promise<string>} The file contents as a string.
 * @throws {Error} If the file cannot be read.
 *
 * @example
 * const input = document.querySelector('input[type="file"]');
 * const text = await readFileAsText(input.files[0]);
 */
export function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('readFileAsText: no file provided'));
      return;
    }

    const reader = new FileReader();

    reader.onload = () => resolve(/** @type {string} */ (reader.result));
    reader.onerror = () =>
      reject(new Error(`readFileAsText: failed to read "${file.name}" — ${reader.error?.message || 'unknown error'}`));

    reader.readAsText(file, 'UTF-8');
  });
}

/* ------------------------------------------------------------------ */
/*  Keyword CSV Export / Import                                        */
/* ------------------------------------------------------------------ */

/**
 * Export an array of keywords to a downloadable CSV file.
 *
 * The CSV has a single "keyword" column with a header row.  Each keyword
 * is properly quoted if it contains commas, double-quotes, or newlines.
 *
 * @param {string[]} keywords - Array of keyword strings to export.
 * @returns {void}
 *
 * @example
 * exportKeywordsCSV(['sale', 'discount', 'promo code']);
 * // → triggers download of "keywords.csv"
 */
export function exportKeywordsCSV(keywords) {
  if (!Array.isArray(keywords)) {
    throw new TypeError('exportKeywordsCSV: expected an array of strings');
  }

  const header = 'keyword';
  const rows = keywords.map((kw) => csvEscapeField(String(kw)));
  const csv = [header, ...rows].join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  downloadBlob(blob, 'keywords.csv');
}

/**
 * Import keywords from a CSV file.
 *
 * Expects one keyword per row. The first row is treated as a header and
 * skipped if it matches "keyword" (case-insensitive). Blank lines and
 * leading/trailing whitespace are ignored.  Quoted fields are unquoted
 * automatically.
 *
 * @param {File} file - CSV file chosen by the user.
 * @returns {Promise<string[]>} Parsed array of keyword strings.
 * @throws {Error} If the file is unreadable or empty.
 *
 * @example
 * const input = document.querySelector('#csvInput');
 * const keywords = await importKeywordsCSV(input.files[0]);
 * // → ['sale', 'discount', 'promo code']
 */
export async function importKeywordsCSV(file) {
  const raw = await readFileAsText(file);

  if (!raw || raw.trim().length === 0) {
    throw new Error('importKeywordsCSV: file is empty');
  }

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  // Skip header row if present
  let startIndex = 0;
  if (lines.length > 0 && lines[0].toLowerCase() === 'keyword') {
    startIndex = 1;
  }

  /** @type {string[]} */
  const keywords = [];

  for (let i = startIndex; i < lines.length; i++) {
    const field = csvUnescapeField(lines[i]);
    if (field.length > 0) {
      keywords.push(field);
    }
  }

  return keywords;
}

/* ------------------------------------------------------------------ */
/*  Settings JSON Export / Import                                      */
/* ------------------------------------------------------------------ */

/**
 * Export a settings object to a downloadable JSON file.
 *
 * @param {Object} settings - The full settings object to export.
 * @returns {void}
 *
 * @example
 * const settings = await getSettings();
 * exportSettingsJSON(settings);
 * // → triggers download of "groups-watcher-settings.json"
 */
export function exportSettingsJSON(settings) {
  if (!settings || typeof settings !== 'object') {
    throw new TypeError('exportSettingsJSON: expected a settings object');
  }

  const json = JSON.stringify(settings, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, 'groups-watcher-settings.json');
}

/**
 * Import and validate a settings object from a JSON file.
 *
 * **Validation checks:**
 * - The file must contain valid JSON.
 * - The parsed value must be a non-null, non-array object.
 * - Known array fields must actually be arrays (not strings, etc.).
 * - `keywordMode` must be one of 'OR', 'AND', 'NOT'.
 * - `batchMode` must be one of 'realtime', 'timed', 'count'.
 * - Numeric fields must be finite positive numbers.
 *
 * @param {File} file - JSON file chosen by the user.
 * @returns {Promise<Object>} Validated settings object ready for
 *   `setSettings()`.
 * @throws {Error} If the file is unreadable, unparseable, or fails
 *   validation.
 *
 * @example
 * const input = document.querySelector('#jsonInput');
 * const settings = await importSettingsJSON(input.files[0]);
 * await setSettings(settings);
 */
export async function importSettingsJSON(file) {
  const raw = await readFileAsText(file);

  if (!raw || raw.trim().length === 0) {
    throw new Error('importSettingsJSON: file is empty');
  }

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`importSettingsJSON: invalid JSON — ${/** @type {Error} */ (err).message}`);
  }

  // Must be a plain object
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('importSettingsJSON: expected a JSON object, got ' + typeof parsed);
  }

  const settings = /** @type {Record<string, unknown>} */ (parsed);

  // ---- Validate known fields ----

  // Array fields
  const arrayFields = [
    'keywords',
    'excludeKeywords',
    'groups',
    'authorWhitelist',
    'authorBlacklist',
  ];
  for (const key of arrayFields) {
    if (key in settings && !Array.isArray(settings[key])) {
      throw new Error(`importSettingsJSON: "${key}" must be an array`);
    }
  }

  // Enum: keywordMode
  if ('keywordMode' in settings) {
    const validModes = ['OR', 'AND', 'NOT'];
    if (!validModes.includes(/** @type {string} */ (settings.keywordMode))) {
      throw new Error(`importSettingsJSON: "keywordMode" must be one of ${validModes.join(', ')}`);
    }
  }

  // Enum: batchMode
  if ('batchMode' in settings) {
    const validBatch = ['realtime', 'timed', 'count'];
    if (!validBatch.includes(/** @type {string} */ (settings.batchMode))) {
      throw new Error(`importSettingsJSON: "batchMode" must be one of ${validBatch.join(', ')}`);
    }
  }

  // Numeric fields
  const numericFields = ['batchMinutes', 'batchCount', 'cooldownSec'];
  for (const key of numericFields) {
    if (key in settings) {
      const val = settings[key];
      if (typeof val !== 'number' || !Number.isFinite(/** @type {number} */ (val)) || /** @type {number} */ (val) < 0) {
        throw new Error(`importSettingsJSON: "${key}" must be a non-negative finite number`);
      }
    }
  }

  // Boolean fields
  const boolFields = [
    'useRegex', 'wholeWord', 'monitorAll', 'batterySaver',
    'openPostInBackground', 'scanningEnabled', 'onboardingComplete',
  ];
  for (const key of boolFields) {
    if (key in settings && typeof settings[key] !== 'boolean') {
      throw new Error(`importSettingsJSON: "${key}" must be a boolean`);
    }
  }

  // webhookURL must be a string
  if ('webhookURL' in settings && typeof settings.webhookURL !== 'string') {
    throw new Error('importSettingsJSON: "webhookURL" must be a string');
  }

  return settings;
}

/* ------------------------------------------------------------------ */
/*  CSV Field Helpers                                                   */
/* ------------------------------------------------------------------ */

/**
 * Escape a field value for CSV output.
 * If the value contains commas, double-quotes, or newlines it is wrapped
 * in double quotes with internal quotes doubled.
 *
 * @param {string} field - Raw field value.
 * @returns {string} CSV-safe field string.
 * @private
 */
function csvEscapeField(field) {
  if (/[",\n\r]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

/**
 * Unescape a CSV field value.  Strips surrounding double-quotes and
 * converts doubled quotes back to singles.
 *
 * @param {string} field - Raw CSV field (possibly quoted).
 * @returns {string} Unescaped field value.
 * @private
 */
function csvUnescapeField(field) {
  if (field.startsWith('"') && field.endsWith('"')) {
    return field.slice(1, -1).replace(/""/g, '"');
  }
  return field;
}
