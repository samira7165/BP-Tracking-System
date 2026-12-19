// Counts filler words in a (live) transcript. English, Bangla and Banglish.
// Works in the browser (window.FillerCounter) and in Node (require) for the unit tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FillerCounter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /** "like" and "so" are left out on purpose: they are too often real words. */
  const DEFAULT_FILLERS = ['um', 'umm', 'uh', 'uhh', 'erm', 'hmm', 'ah', 'you know', 'i mean', 'basically', 'actually', 'literally', 'mane', 'ki bole', 'ashole', 'উম', 'আহ', 'মানে', 'আসলে', 'কি বলে'];

  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /** A matcher for a list of fillers. Longer phrases first, so "you know" is one filler, not part of two. */
  function makeMatcher(list) {
    const words = [...new Set((list || DEFAULT_FILLERS).map((w) => String(w).trim().toLowerCase()).filter(Boolean))].sort((a, b) => b.length - a.length);
    if (!words.length) return null;
    // Whole words only: "um" must not match inside "umbrella"; repeated letters ("ummmm") still count
    const body = words.map((w) => (/^[a-z]{1,4}$/.test(w) ? [...w].map((c) => `${c}+`).join('') : escape(w).replace(/\s+/g, '\\s+'))).join('|');
    return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${body})(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
  }

  /** How many fillers, and which ones (lower case, each listed once). */
  function countFillers(text, list) {
    const re = makeMatcher(list);
    if (!re || !text) return { count: 0, found: [] };
    const hits = String(text).normalize('NFC').match(re) || [];
    return { count: hits.length, found: [...new Set(hits.map((h) => h.toLowerCase().replace(/\s+/g, ' ')))] };
  }

  return { DEFAULT_FILLERS, countFillers };
});
