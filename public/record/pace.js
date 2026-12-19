// Words, pace and timing for the recording page. Browser (window.Pace) and Node (require) for the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Pace = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /** A natural speaking pace for a pitch. */
  const SCRIPT_WPM = 140;
  const GOOD_WPM = [110, 160];

  /** Words that contain a letter or digit; "–" or "…" on their own do not count. */
  const countWords = (text) => String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

  /** Words per minute, or null when too little has been said to tell (under 5 seconds or no words). */
  function wordsPerMinute(words, seconds) {
    if (!(seconds >= 5) || !(words > 0)) return null;
    return Math.round(words / (seconds / 60));
  }

  /** "good", "slow" or "fast" for a pace; null when unknown. */
  function paceRating(wpm) {
    if (wpm === null || wpm === undefined) return null;
    if (wpm < GOOD_WPM[0]) return 'slow';
    if (wpm > GOOD_WPM[1]) return 'fast';
    return 'good';
  }

  /** Seconds to read a script out loud at the normal pace. */
  const estimateSeconds = (words, wpm = SCRIPT_WPM) => Math.round((words / wpm) * 60);

  const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);

  /**
   * The time to aim for: a little under and over the estimate, rounded to 5 seconds,
   * and the hard limit where recording stops by itself (double the upper target, 2 to 10 minutes).
   */
  function targetRange(words) {
    const est = estimateSeconds(words);
    const min = round5(est * 0.85);
    const max = Math.max(min + 10, round5(est * 1.25));
    const limit = Math.min(600, Math.max(120, Math.ceil((max * 2) / 30) * 30));
    return { estimate: est, min, max, limit };
  }

  /** 75 -> "1:15" */
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

  /** "60–90 sec" or "1:40–2:30" */
  const rangeLabel = ({ min, max }) => (max < 120 ? `${min}–${max} sec` : `${clock(min)}–${clock(max)}`);

  /** "about 1 min 10 sec" */
  function durationLabel(sec) {
    if (sec < 60) return `about ${sec} sec`;
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return `about ${m} min${s ? ` ${s} sec` : ''}`;
  }

  const normalize = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
  const STOP = new Set(['the', 'and', 'for', 'you', 'your', 'our', 'with', 'are', 'that', 'this', 'from', 'can', 'will', 'has', 'have', 'its', 'any', 'all', 'get', 'now']);

  /**
   * Has the speaker said this key point? True when most of its meaningful words (3+ letters, not "the", "and", ...)
   * appear in the transcript. Numbers count as words, so "10%" needs "10" (or "ten").
   */
  function keyPointSaid(point, transcript) {
    const said = new Set(normalize(transcript).split(' '));
    const NUM = { 10: 'ten', 5: 'five', 20: 'twenty', 50: 'fifty', 100: 'hundred' };
    const words = normalize(point).split(' ').filter((w) => (/\p{N}/u.test(w) || w.length >= 3) && !STOP.has(w));
    if (!words.length) return false;
    const hits = words.filter((w) => said.has(w) || said.has(w.replace(/s$/, '')) || said.has(w + 's') || (NUM[w] && said.has(NUM[w]))).length;
    return hits / words.length >= 0.6;
  }

  /** Splits a script into lines for the teleprompter: sentences, and the line breaks the admin typed. */
  function scriptLines(text) {
    return String(text || '')
      .split(/\n+/)
      .flatMap((p) => p.split(/(?<=[.!?।])\s+/))
      .map((l) => l.trim())
      .filter(Boolean);
  }

  /** Which line the speaker is on, after this many words. */
  function lineAt(lines, wordsSpoken) {
    let total = 0;
    for (let i = 0; i < lines.length; i++) {
      total += countWords(lines[i]);
      if (wordsSpoken < total) return i;
    }
    return Math.max(0, lines.length - 1);
  }

  return { SCRIPT_WPM, GOOD_WPM, countWords, wordsPerMinute, paceRating, estimateSeconds, targetRange, clock, rangeLabel, durationLabel, keyPointSaid, scriptLines, lineAt };
});
