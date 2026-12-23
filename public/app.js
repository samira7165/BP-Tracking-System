// Record page: a brand promoter reads one of the admin's scripts to the camera and sends it.
// The AI report is only shown to the admin. Live checks run in the browser only; only the video is sent.
// Uses $, esc, fmtDate, errorText (report.js), bpReady, goSignIn (bp.js), Pace, FillerCounter, RecordState (record/*.js),
// useMediaDevices, useMicLevel, useRecorder, cameraProblem (record/media.js) and
// useFaceChecks, useLiveTranscript, useFillerCounter (record/live.js).
const API = '/api/recordings';
const MAX_UPLOAD_MB = 200;
const PERMISSION_HELP = 'https://support.google.com/chrome/answer/2693767';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const store = {
  get(k, fallback = null) {
    try {
      const v = localStorage.getItem(k);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
};

let state = 'off';
let scripts = [];
let me = null; // the signed-in brand promoter
let take = null; // { file, seconds, url }
let sent = false;

const devices = useMediaDevices();
let mic = null;
let face = null;
let recorder = null;
let transcript = null;
let countFillers = useFillerCounter();
let countdownTimer = null;
let tickTimer = null;
let checks = { face: 'unknown', lighting: 'unknown', quiet: 'unknown', eye: null };
let words = { lines: [], said: '' };

const script = () => scripts.find((s) => s.id === $('script-select').value);
/** Opened from an event test (?event=…&step=readiness|live): script and event are fixed. */
const eventStep = (() => {
  const q = new URLSearchParams(location.search);
  // Practice unless it is a step of the event test
  return q.get('event') ? { eventId: q.get('event'), purpose: ['readiness', 'live'].includes(q.get('step')) ? q.get('step') : 'practice', event: null } : null;
})();
/** The chosen script is audio only: microphone, no camera. */
const audioMode = () => script()?.recordingMode === 'audio';
/** What the open microphone/camera or the current take was made for: 'audio', 'video' or null. */
let mediaMode = null;
const player = () => (mediaMode === 'audio' ? $('playback-audio') : $('playback'));
/** Checks that apply: no face or lighting check without a camera. */
const activeChecks = () => (audioMode() ? ['quiet'] : ['face', 'lighting', 'quiet']);
const target = () => Pace.targetRange(Pace.countWords(script()?.text || ''));

// ---------- state ----------
function go(event) {
  const next = RecordState.next(state, event);
  if (!next) return false;
  state = next;
  render();
  return true;
}

function render() {
  const studio = $('view-studio');
  studio.dataset.state = state;
  for (const el of document.querySelectorAll('.rx-btns')) el.hidden = !el.dataset.for.split(' ').includes(state);
  const step = RecordState.step(state);
  for (const li of document.querySelectorAll('#view-studio .rx-steps li')) {
    const s = li.dataset.step;
    const done = s === 'record' && (step === 'review' || step === 'done');
    li.className = done ? 'done' : s === step ? 'current' : '';
    if (s === step) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  }
  const locked = RecordState.locked(state);
  $('script-select').disabled = locked || !scripts.length || (!!eventStep && eventStep.lockScript !== false);
  $('event-select').disabled = locked || !!eventStep;
  $('cam-select').disabled = locked || !devices.current();
  $('mic-select').disabled = locked || !devices.current();
  $('file-input').disabled = locked || (!!eventStep && eventStep.purpose !== 'practice'); // event tests are recorded here, not uploaded
  $('btn-record').disabled = state !== 'ready' || !script() || (eventStep && !eventStep.ready);
  const live = state === 'recording' || state === 'paused';
  $('rec-pill').hidden = !live;
  $('rec-progress').hidden = !live;
  $('live-hints').hidden = !live;
  $('countdown').hidden = state !== 'countdown';
  const reviewing = state === 'review' || state === 'sending';
  $('preview').hidden = reviewing;
  $('playback').hidden = !reviewing || mediaMode === 'audio';
  $('playback-audio').hidden = !reviewing || mediaMode !== 'audio';
  $('audio-text').hidden = reviewing;
  $('review-meta').hidden = !reviewing;
  $('devices').hidden = state === 'review' || state === 'sending';
  $('checks').hidden = state === 'review' || state === 'sending';
  $('check-note').hidden = $('checks').hidden;
  $('pause-label').textContent = state === 'paused' ? 'Resume' : 'Pause';
  $('pause-icon').setAttribute('d', state === 'paused' ? 'M8 5v14l11-7z' : 'M9 5v14M15 5v14');
  $('btn-send').disabled = state === 'sending';
  $('btn-rerecord').disabled = state === 'sending';
  $('send-label').textContent = state === 'sending' ? 'Sending…' : 'Send for evaluation';
  $('upload').hidden = !(state === 'sending' || $('upload').dataset.failed);
  $('script-card').dataset.mode = live && $('chk-prompter').checked ? 'prompter' : 'read';
  $('prompter-head').hidden = !live;
  $('script-meta').hidden = live;
  updateCameraChip();
  $('view-studio').hidden = state === 'sent' || !me;
  // The account menu would cover a running take
  if ($('who')) $('who').disabled = RecordState.locked(state);
  $('view-sent').hidden = state !== 'sent';
  $('info').textContent = (audioMode() && INFO_AUDIO[state]) || INFO[state] || '';
  if (!live) renderScriptLines(-1);
}

const INFO_AUDIO = { review: 'Listen back. Send it when you are happy, or record again.' };
const INFO = {
  off: 'You can re-record before sending. A 3-second countdown starts when you press record.',
  ready: 'You can re-record before sending. A 3-second countdown starts when you press record.',
  countdown: 'Get ready…',
  recording: 'Live hints are only a guide. The full AI check runs after you send.',
  paused: 'Paused. Resume when you are ready, or stop to review.',
  review: 'Watch it back. Send it when you are happy, or record again.',
  sending: 'Keep this page open until the upload finishes.',
};

// Leaving now would lose a take that was not sent
window.addEventListener('beforeunload', (e) => {
  if (state === 'recording' || state === 'paused' || state === 'sending' || (take && !sent)) e.preventDefault();
});
// Turn the camera off when the page goes away
window.addEventListener('pagehide', stopEverything);

function stopEverything() {
  face?.stop();
  mic?.stop();
  transcript?.stop();
  devices.stop();
  face = mic = null;
  if (!take) mediaMode = null;
}

// ---------- scripts ----------
/**
 * The text as HTML with every keyword marked. Longer keywords win ("10% cashback" before "cashback").
 * A keyword must start a word; English ones must also end it (an "s" may follow).
 */
function markKeywords(text, keywords) {
  const list = [...new Set(keywords.map((k) => k.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const t = text.normalize('NFC');
  if (!list.length) return esc(t);
  const pattern = list
    .map((k) => {
      const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      return /\p{Script=Bengali}$/u.test(k) ? `${escaped}[\\p{L}\\p{M}]*` : `${escaped}(?:s|es)?(?![\\p{L}\\p{N}\\p{M}])`;
    })
    .join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])(?:${pattern})`, 'giu');
  let html = '';
  let last = 0;
  for (const m of t.matchAll(re)) {
    html += esc(t.slice(last, m.index)) + `<mark>${esc(m[0])}</mark>`;
    last = m.index + m[0].length;
  }
  return html + esc(t.slice(last));
}

const LANGUAGE = { en: 'in English', bn: 'in Bangla' };

/** Camera or microphone only, from the chosen script. Switching type closes what is open. */
function applyMode() {
  const audio = audioMode();
  const mode = audio ? 'audio' : 'video';
  $('view-studio').dataset.media = mode;
  $('lead').textContent = audio
    ? 'Read the script aloud. The AI checks what you say and how you say it. This script is audio only: no camera needed.'
    : 'Read the script to the camera. The AI checks what you say, how you say it and how you present yourself.';
  $('off-title').textContent = audio ? "Let's check your microphone" : "Let's get you on camera";
  $('off-text').textContent = audio ? 'Find a quiet spot and hold your phone about a hand\'s width from your mouth.' : 'Find a quiet, bright spot, hold your phone at eye level and keep your face inside the outline.';
  $('btn-camera-label').textContent = audio ? 'Turn on microphone' : 'Turn on camera & mic';
  $('camera-card').setAttribute('aria-label', audio ? 'Microphone' : 'Camera');
  $('upload-label').textContent = audio ? 'Upload a recording' : 'Upload a video';
  $('file-input').accept = audio ? 'audio/*,video/*' : 'video/*';
  if (!mediaMode || mediaMode === mode) return;
  // The other type is open: close it, and drop a take made for the other type
  if (state === 'ready') {
    stopEverything();
    mediaMode = null;
    go('cameraOff');
  } else if (state === 'review') {
    if (take?.url) URL.revokeObjectURL(take.url);
    take = null;
    player().removeAttribute('src');
    stopEverything();
    mediaMode = null;
    go('rerecordNoCamera');
  }
}

function showScript() {
  const s = script();
  if (!s) {
    $('script-text').innerHTML = `<p class="rx-empty">${scripts.length ? '' : 'No scripts are available yet. Ask your trainer to add one, then reload this page.'}</p>`;
    $('script-meta').textContent = '';
    $('points-wrap').hidden = true;
    $('chip-target').hidden = true;
    render();
    return;
  }
  const n = Pace.countWords(s.text);
  const t = target();
  $('script-meta').textContent = `${Pace.durationLabel(t.estimate)}, ${n} words, ${LANGUAGE[s.language] || 'in English or Bangla'}`.replace(/^a/, 'A');
  $('chip-target').textContent = `Target ${Pace.rangeLabel(t)}`;
  $('chip-target').hidden = false;
  words.lines = Pace.scriptLines(s.text);
  $('script-text').innerHTML = words.lines.map((l, i) => `<span class="rx-line" data-i="${i}">${markKeywords(l, s.keywords || [])}</span>`).join(' ');
  $('script-text').scrollTop = 0;
  const points = s.keyPoints || [];
  $('points-wrap').hidden = !points.length;
  $('points').innerHTML = points.map((p, i) => `<li data-i="${i}"><i aria-hidden="true"></i><span>${esc(p)}</span><span class="sr" data-sr></span></li>`).join('');
  $('rec-goal').textContent = Pace.rangeLabel(t);
  applyMode();
  const takes = store.get('sc_take_counts', {});
  $('eyebrow').textContent = `${s.title}, take ${(takes[s.id] || 0) + 1}`;
  render();
}

async function loadScripts() {
  const selected = $('script-select').value;
  try {
    const res = await fetch('/api/scripts');
    if (res.status === 401) return goSignIn();
    if (!res.ok) throw new Error(res.statusText);
    scripts = await res.json();
  } catch {
    scripts = [];
    toast('Could not load the scripts. Reload the page to try again.', true);
  }
  $('script-select').innerHTML = scripts.length ? scripts.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join('') : '<option value="">No scripts yet</option>';
  const last = store.get('sc_script');
  if (scripts.some((s) => s.id === selected)) $('script-select').value = selected;
  else if (scripts.some((s) => s.id === last)) $('script-select').value = last;
  showScript();
}
$('script-select').onchange = () => {
  store.set('sc_script', $('script-select').value);
  showScript();
};

/** The events to record for: ?event=… from the Events page, or else the one that is on today. */
async function loadEvents() {
  let events = [];
  try {
    const res = await fetch('/api/events');
    if (!res.ok) throw new Error(res.statusText);
    events = await res.json();
  } catch {
    return toast('Could not load your events. Reload the page to choose one.', true);
  }
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const asked = new URLSearchParams(location.search).get('event');
  if (eventStep) eventStep.event = events.find((e) => e.id === eventStep.eventId) || null;
  const open = events.filter((e) => e.endsOn >= today || e.id === asked);
  const first = open.find((e) => e.id === asked) || open.find((e) => e.startsOn <= today);
  $('event-field').hidden = !open.length;
  $('event-select').innerHTML = `<option value="">No event</option>${open.map((e) => `<option value="${esc(e.id)}">${esc(e.title)}</option>`).join('')}`;
  $('event-select').value = first?.id || '';
}

// Text size, remembered on this device
const SIZES = [15, 17, 19, 21, 24, 28];
let size = SIZES.includes(store.get('sc_script_size')) ? store.get('sc_script_size') : 19;
function applySize() {
  $('script-card').style.setProperty('--script-size', `${size}px`);
  $('btn-smaller').disabled = size === SIZES[0];
  $('btn-bigger').disabled = size === SIZES.at(-1);
  store.set('sc_script_size', size);
}
$('btn-smaller').onclick = () => {
  size = SIZES[Math.max(0, SIZES.indexOf(size) - 1)];
  applySize();
};
$('btn-bigger').onclick = () => {
  size = SIZES[Math.min(SIZES.length - 1, SIZES.indexOf(size) + 1)];
  applySize();
};
$('chk-prompter').checked = store.get('sc_prompter', true);
$('chk-prompter').onchange = () => {
  store.set('sc_prompter', $('chk-prompter').checked);
  render();
};
applySize();

// ---------- camera, microphone and checks ----------
async function openCamera(ids) {
  $('camera-error').hidden = true;
  $('btn-camera').disabled = true;
  try {
    const stream = await devices.open({ ...ids, audioOnly: audioMode() });
    mediaMode = audioMode() ? 'audio' : 'video';
    const v = $('preview');
    v.srcObject = stream;
    v.muted = true;
    await fillDeviceLists();
    startChecks(stream);
    if (state === 'off') go('cameraOn');
    else render();
  } catch (e) {
    const p = cameraProblem(e);
    $('camera-error').innerHTML = esc(p.message) + (p.blocked ? ` <a href="${PERMISSION_HELP}" target="_blank" rel="noopener">How to allow the camera</a>` : '');
    $('camera-error').hidden = false;
    if (state !== 'off') toast(p.message, true);
  } finally {
    $('btn-camera').disabled = false;
  }
}
$('btn-camera').onclick = () => openCamera();

async function fillDeviceLists() {
  const { cameras, mics } = await devices.list();
  const ids = devices.ids();
  const fill = (id, list, current) => ($(id).innerHTML = list.map((d) => `<option value="${esc(d.id)}" ${d.id === current ? 'selected' : ''}>${esc(d.label)}</option>`).join(''));
  fill('cam-select', cameras, ids.cameraId);
  fill('mic-select', mics, ids.micId);
}
// Switching re-opens the stream with the chosen devices
$('cam-select').onchange = $('mic-select').onchange = () => openCamera({ cameraId: $('cam-select').value, micId: $('mic-select').value });

function startChecks(stream) {
  mic?.stop();
  face?.stop();
  mic = useMicLevel(stream, ({ level, background }) => {
    const bars = Math.round(level * 5);
    $('meter').setAttribute('aria-valuenow', bars);
    $('meter').querySelectorAll('i').forEach((b, i) => b.classList.toggle('on', i < bars));
    if (background !== null && state !== 'recording') setCheck('quiet', background < 0.02 ? 'pass' : 'warn');
  });
  if (!mic.supported) $('meter').hidden = true;
  if (mediaMode === 'audio') return;
  face = useFaceChecks($('preview'), (r) => {
    setCheck('lighting', r.lighting);
    setCheck('face', r.face);
    checks.eye = r.eye;
    $('outline').classList.toggle('ok', r.face === 'pass');
    if (state === 'recording') updateEye();
  });
}

const CHECK_TEXT = {
  face: { pass: 'passed', warn: 'move so your face is inside the outline', unknown: 'checking', unavailable: 'not available on this device' },
  lighting: { pass: 'passed', warn: 'too dark, find more light', unknown: 'checking' },
  quiet: { pass: 'passed', warn: 'background noise, find a quieter spot', unknown: 'checking' },
  product: { pass: 'ticked', unknown: 'not ticked' },
};

function setCheck(name, status) {
  checks[name] = status;
  const el = document.querySelector(`[data-check="${name}"]`);
  if (!el || el.dataset.status === status) return;
  el.dataset.status = status;
  el.querySelector('[data-sr]') && (el.querySelector('[data-sr]').textContent = `: ${CHECK_TEXT[name][status] || status}`);
  el.title = CHECK_TEXT[name][status] || '';
  updateCheckNote();
}
$('chk-product').onchange = () => setCheck('product', $('chk-product').checked ? 'pass' : 'unknown');

function updateCheckNote() {
  const warn = activeChecks().filter((k) => checks[k] === 'warn').map((k) => CHECK_TEXT[k].warn);
  $('check-note').textContent = warn.length ? `Tip: ${warn.join('; ')}. You can still record.` : '';
}

function updateCameraChip() {
  const text = { off: audioMode() ? 'Mic off' : 'Camera off', ready: audioMode() ? 'Mic on' : 'Camera on', countdown: 'Get ready', recording: 'REC', paused: 'Paused', review: 'Your take', sending: 'Your take' }[state] || '';
  $('chip-cam').dataset.kind = state === 'recording' ? 'rec' : state === 'off' ? 'off' : 'on';
  if (state !== 'recording') $('chip-cam-text').textContent = text;
}

// ---------- recording ----------
$('btn-record').onclick = () => {
  if (!go('record')) return;
  const warn = activeChecks().filter((k) => checks[k] === 'warn');
  if (warn.length) $('info').textContent = `Heads up: ${warn.map((k) => CHECK_TEXT[k].warn).join('; ')}. Recording anyway.`;
  countdown();
};

function countdown() {
  let left = 3;
  const show = () => {
    $('countdown').textContent = left;
    $('countdown').classList.remove('pop');
    void $('countdown').offsetWidth; // restart the animation
    $('countdown').classList.add('pop');
  };
  show();
  clearInterval(countdownTimer);
  countdownTimer = setInterval(() => {
    left--;
    if (left > 0) return show();
    clearInterval(countdownTimer);
    countdownTimer = null;
    if (go('countdownDone')) startRecording();
  }, 1000);
}

$('btn-cancel').onclick = () => {
  clearInterval(countdownTimer);
  go('cancel');
};

function startRecording() {
  const s = script();
  recorder = useRecorder(devices.current(), { onStop: finishTake });
  mic?.resetPeak();
  transcript?.stop();
  transcript = useLiveTranscript(s.language, () => updateLive());
  transcript.reset?.();
  words.said = '';
  document.querySelectorAll('#points li').forEach((li) => li.removeAttribute('data-done'));
  recorder.start();
  transcript.start();
  $('hint-pace').hidden = $('hint-fillers').hidden = !transcript.supported;
  $('hint-eye').hidden = true;
  const t = target();
  $('rec-min').style.left = `${(t.min / t.max) * 100}%`;
  clearInterval(tickTimer);
  tickTimer = setInterval(tick, 250);
  tick();
}

function tick() {
  if (!recorder) return;
  const sec = recorder.elapsed();
  const t = target();
  const time = Pace.clock(sec);
  $('rec-pill-time').textContent = time;
  $('chip-cam-text').textContent = `REC ${time}`;
  $('rec-elapsed').textContent = time;
  $('rec-fill').style.width = `${Math.min(100, (sec / t.max) * 100)}%`;
  $('rec-fill').classList.toggle('ok', sec >= t.min);
  if (state === 'recording') updateLive();
  if (sec >= t.limit && state === 'recording') {
    toast(`Recording stopped at the ${Pace.clock(t.limit)} limit.`);
    stopRecording('limit');
  }
}

/** Pace, fillers, eye contact, key points and the teleprompter line. */
function updateLive() {
  if (!recorder) return;
  const sec = recorder.elapsed();
  const text = transcript?.supported && !transcript.failed ? transcript.text() : '';
  const spoken = Pace.countWords(text);
  if (transcript?.supported && !transcript.failed) {
    const wpm = Pace.wordsPerMinute(spoken, sec);
    const rating = Pace.paceRating(wpm);
    hint('hint-pace', rating === null ? 'Pace: listening…' : `Pace ${wpm} wpm, ${rating === 'good' ? 'good' : rating === 'slow' ? 'a bit slow' : 'a bit fast'}`, rating === null ? '' : rating === 'good' ? 'good' : 'watch');
    const f = countFillers(text);
    hint('hint-fillers', `Filler words ${f.count}${f.count > 3 ? ', try to pause instead' : ''}`, f.count > 3 ? 'watch' : 'good');
  } else if (transcript?.failed) {
    $('hint-pace').hidden = $('hint-fillers').hidden = true;
  }
  updateEye();
  // Teleprompter: follow what was said when the browser can hear it, otherwise move at a normal pace
  const byTime = Math.floor((sec / 60) * Pace.SCRIPT_WPM);
  const line = Pace.lineAt(words.lines, text ? Math.max(spoken, byTime * 0.6) : byTime);
  renderScriptLines(line);
  // Key points said so far
  const items = [...document.querySelectorAll('#points li')];
  const points = script()?.keyPoints || [];
  let current = -1;
  items.forEach((li, i) => {
    if (!li.dataset.done && text && Pace.keyPointSaid(points[i], text)) li.dataset.done = '1';
    if (current < 0 && !li.dataset.done) current = i;
    li.classList.toggle('now', i === current);
    li.querySelector('[data-sr]').textContent = li.dataset.done ? ' (said)' : i === current ? ' (next)' : '';
  });
  const done = items.filter((li) => li.dataset.done).length;
  $('prompter-head').textContent = items.length ? `Point ${Math.min(done + 1, items.length)} of ${items.length}${done === items.length ? ', all said' : ''}` : `Line ${line + 1} of ${words.lines.length}`;
}

function hint(id, text, kind) {
  const el = $(id);
  el.hidden = false;
  el.textContent = text;
  el.dataset.kind = kind;
}

function updateEye() {
  if (state !== 'recording') return;
  if (!checks.eye) return void ($('hint-eye').hidden = true);
  hint('hint-eye', checks.eye === 'steady' ? 'Eye contact: steady' : 'Eye contact: looking away', checks.eye === 'steady' ? 'good' : 'watch');
}

let lastLine = -2;
function renderScriptLines(current) {
  if (current === lastLine) return;
  lastLine = current;
  for (const el of $('script-text').querySelectorAll('.rx-line')) {
    const i = Number(el.dataset.i);
    el.classList.toggle('past', current >= 0 && i < current);
    el.classList.toggle('now', i === current);
  }
  if (current >= 0 && $('script-card').dataset.mode === 'prompter') {
    const el = $('script-text').querySelector(`.rx-line[data-i="${current}"]`);
    const box = $('script-text');
    if (el) box.scrollTo({ top: el.offsetTop - box.clientHeight / 3, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  }
}

$('btn-pause').onclick = () => {
  if (state === 'recording' && go('pause')) {
    recorder.pause();
    transcript?.pause();
  } else if (state === 'paused' && go('resume')) {
    recorder.resume();
    transcript?.start();
  }
};

$('btn-stop').onclick = () => stopRecording('stop');

function stopRecording(event) {
  clearInterval(tickTimer);
  transcript?.stop();
  if (go(event)) recorder?.stop();
}

$('btn-restart').onclick = () => {
  const wasRecording = state === 'recording';
  if (wasRecording) recorder.pause();
  const d = $('confirm-restart');
  d.returnValue = '';
  d.showModal();
  d.addEventListener(
    'close',
    () => {
      if (d.returnValue !== 'yes') {
        if (wasRecording) recorder.resume();
        return;
      }
      clearInterval(tickTimer);
      transcript?.stop();
      recorder.cancel();
      recorder = null;
      if (go('restart')) countdown();
    },
    { once: true },
  );
};

/** The recorder made a file: show it for review. */
function finishTake(file, seconds) {
  recorder = null;
  setTake(file, seconds);
  if (mic && mic.peak() < 0.01) $('info').textContent = 'We could hardly hear you. Check the microphone, then record again.';
}

function setTake(file, seconds) {
  if (take?.url) URL.revokeObjectURL(take.url);
  take = { file, seconds, url: URL.createObjectURL(file) };
  sent = false;
  delete $('upload').dataset.failed;
  player().src = take.url;
  $('review-meta').innerHTML = `<span><b>${seconds ? Pace.clock(seconds) : '–'}</b> long</span><span><b>${(file.size / 1024 / 1024).toFixed(1)} MB</b></span>${seconds && seconds < target().min ? `<span class="rx-warn">Shorter than the ${Pace.rangeLabel(target())} target</span>` : ''}`;
  render();
}

// ---------- upload a file instead ----------
$('file-input').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const audio = audioMode();
  const kind = audio ? 'recording' : 'video';
  if (!(file.type.startsWith('video/') || (audio && file.type.startsWith('audio/')))) return toast(audio ? 'Choose an audio or video file.' : 'Choose a video file. This script needs the camera.', true);
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return toast(`This ${kind} is too big. The limit is ${MAX_UPLOAD_MB} MB.`, true);
  const seconds = await videoLength(file);
  if (seconds && seconds > target().limit) return toast(`This ${kind} is ${Pace.clock(seconds)} long. The limit for this script is ${Pace.clock(target().limit)}.`, true);
  if (!go('upload')) return;
  mediaMode = audio ? 'audio' : 'video';
  setTake(file, seconds);
};

/** Length of a video file in seconds, or 0 when the browser cannot tell. */
function videoLength(file) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    const done = (sec) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(sec) ? sec : 0);
    };
    v.preload = 'metadata';
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(0);
    setTimeout(() => done(0), 5000);
    v.src = url;
  });
}

// ---------- review and send ----------
$('btn-rerecord').onclick = () => {
  player().pause();
  go(devices.current() ? 'rerecord' : 'rerecordNoCamera');
};

$('btn-send').onclick = send;

/** Sends the take with the existing recordings API (one form, upload progress shown, retry on failure). */
function send() {
  const s = script();
  if (!take || !s || !me) return;
  if (!go('send')) return;
  player().pause();
  delete $('upload').dataset.failed;
  const form = new FormData();
  form.append('scriptId', s.id);
  form.append('scriptVersion', s.updatedAt);
  form.append('speaker', me.name);
  if ($('event-select').value) form.append('eventId', $('event-select').value);
  if (eventStep) form.append('purpose', eventStep.purpose);
  form.append('video', take.file, take.file.name || 'pitch.webm');
  progress('Sending… 0%', 0);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', API);
  xhr.upload.onprogress = (e) => e.lengthComputable && progress(`Sending… ${Math.round((e.loaded / e.total) * 100)}%`, (e.loaded / e.total) * 100);
  xhr.onload = () => {
    let body = {};
    try {
      body = JSON.parse(xhr.responseText);
    } catch {}
    if (xhr.status >= 300) {
      failed(xhr.status === 413 ? `This ${mediaMode === 'audio' ? 'recording' : 'video'} is too big to send. Record a shorter one.` : errorText(body, 'Sending did not work.'));
      // Script changed or withdrawn by the admin: load the current version, keep the take
      if (xhr.status === 404 || xhr.status === 409) loadScripts();
      return;
    }
    sent = true;
    const counts = store.get('sc_take_counts', {});
    counts[s.id] = (counts[s.id] || 0) + 1;
    store.set('sc_take_counts', counts);
    saveTakes([body.id, ...takes]);
    takeRecs[body.id] = body;
    refreshTakes();
    $('upload').hidden = true;
    go('sent');
    window.celebrate?.(document.querySelector('.rx-sent-card'));
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    $('sent-title').focus?.();
  };
  xhr.onerror = () => failed('Sending did not work. Check your internet connection.');
  xhr.send(form);
}

function progress(text, percent) {
  $('upload').hidden = false;
  $('upload').classList.remove('bad');
  $('upload-text').textContent = text;
  $('upload-fill').style.width = `${percent}%`;
}

function failed(message) {
  go('failed');
  $('upload').dataset.failed = '1';
  $('upload').hidden = false;
  $('upload').classList.add('bad');
  $('upload-text').innerHTML = `${esc(message)} <button type="button" class="link" id="btn-retry">Try again</button>`;
  $('btn-retry').onclick = send;
}

$('btn-again').onclick = () => {
  if (take?.url) URL.revokeObjectURL(take.url);
  take = null;
  player().removeAttribute('src');
  if (!devices.current()) mediaMode = null;
  showScript();
  go(devices.current() ? 'again' : 'againNoCamera');
};

/** Practice for an event: its script when it has one (else any), as often as the BP likes. */
function applyPractice() {
  const e = eventStep.event;
  const id = e?.practice?.script?.id;
  if (!e || !e.practice?.open || (id && !scripts.some((s) => s.id === id))) {
    toast(e && !e.practice?.open ? 'This event is over, so you cannot practise for it any more.' : 'This practice could not be opened. Go back to Tasks and press Practise again.', true);
    return;
  }
  eventStep.ready = true;
  eventStep.lockScript = !!id;
  if (id) $('script-select').value = id;
  $('event-select').value = e.id;
  showScript();
  const h1 = document.querySelector('#view-studio .rx-h1');
  if (h1) h1.textContent = 'Practise for your event';
  $('lead').textContent = `Record it like you will at ${e.title}. The AI checks what you say${audioMode() ? '' : ' and how you look'}, and you see the result on the Tasks page. Practice does not count for the event test.`;
  $('sent-title').textContent = 'Your practice was sent';
  $('sent-lead').textContent = 'The AI is checking it now. Your result shows under the event on the Tasks page.';
  $('sent-go').href = `/events#ev-${encodeURIComponent(e.id)}`;
  $('sent-go').textContent = 'See my result';
  render();
}

/** Event test step: pick its script, lock the choices and say what this recording is for. */
function applyEventStep() {
  if (eventStep.purpose === 'practice') return applyPractice();
  const e = eventStep.event;
  const t = e?.test;
  const live = eventStep.purpose === 'live';
  const id = live ? t?.liveScript?.id || e?.liveScriptId || t?.script?.id || e?.testScriptId : t?.script?.id || e?.testScriptId;
  const back = `/exams#event/${encodeURIComponent(eventStep.eventId)}`;
  if (!e || !t || !scripts.some((s) => s.id === id)) {
    toast('This event test could not be opened. Go back to your event test and try again.', true);
    return;
  }
  eventStep.ready = true;
  $('script-select').value = id;
  $('event-select').value = e.id;
  showScript();
  const h1 = document.querySelector('#view-studio .rx-h1');
  if (h1) h1.textContent = live ? 'Record your live presentation' : 'Readiness test';
  $('lead').textContent = live
    ? `Record your presentation at ${e.title}. Only one recording counts, so watch it back before you send it.`
    : `Record the script like you will at ${e.title}. The AI checks if you are ready. You need ${t.passMark} out of 100. ${t.triesLeft} ${t.triesLeft === 1 ? 'try' : 'tries'} left.`;
  $('sent-title').textContent = live ? 'Your live presentation was sent' : 'Your readiness test was sent';
  $('sent-lead').textContent = 'The AI is checking it now. Your result shows on your event test page.';
  $('btn-again').hidden = true;
  $('file-input').closest('label').hidden = true;
  $('sent-go').href = back;
  $('sent-go').textContent = 'See my result';
  render();
}

let toastTimer = null;
function toast(message, isError = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').classList.toggle('toast-error', isError);
  $('toast').classList.add('show');
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), isError ? 6000 : 3500);
}

// ---------- your recordings: did they arrive (remembered on this device) ----------
// The server only tells: checking, received, or retake (with the reason)
const isFinished = (rec) => !!rec && rec.status !== 'checking';
let takes = [];
const takeRecs = {};
let refreshing = false;
let refreshId = null;
{
  const saved = store.get('sc_takes', []);
  if (Array.isArray(saved)) takes = saved.filter((id) => typeof id === 'string');
}

function saveTakes(ids) {
  // Keep the latest 10, and everything that is not settled yet
  takes = ids.filter((id, n) => n < 10 || !isFinished(takeRecs[id]));
  store.set('sc_takes', takes);
}

async function refreshTakes() {
  if (refreshing) return;
  refreshing = true;
  clearTimeout(refreshId);
  for (const id of [...takes]) {
    if (isFinished(takeRecs[id])) continue;
    try {
      const res = await fetch(`${API}/${encodeURIComponent(id)}`);
      if (res.status === 404) saveTakes(takes.filter((x) => x !== id));
      else if (res.ok) takeRecs[id] = await res.json();
    } catch {
      break; // offline: try again on the next round
    }
  }
  refreshing = false;
  renderTakes();
  if (takes.some((id) => !isFinished(takeRecs[id]))) refreshId = setTimeout(refreshTakes, 4000);
}

let takesHtml = '';
function renderTakes() {
  const known = takes.map((id) => takeRecs[id]).filter(Boolean);
  $('takes').hidden = !known.length;
  const html = known
    .map(
      (rec) => `<li>
        <div class="rx-take-name"><b>${esc(rec.title || 'Untitled')}</b><span>${fmtDate(rec.createdAt)}</span></div>
        ${rec.status === 'retake' ? `<span class="rx-take-bad">${esc(rec.message)}</span>` : rec.status === 'checking' ? '<span class="rx-take-wait">Being checked…</span>' : '<span class="rx-take-ok">Sent</span>'}
      </li>`,
    )
    .join('');
  if (html !== takesHtml) $('takes-list').innerHTML = takesHtml = html;
}

$('btn-clear-takes').onclick = () => {
  saveTakes([]);
  renderTakes();
};

// ---------- start ----------
(async () => {
  // Recording happens for an event: from Practise or the event test
  if (!eventStep) return location.replace('/events');
  me = await bpReady;
  render();
  await Promise.all([loadScripts(), loadEvents()]);
  if (eventStep) applyEventStep();
  refreshTakes();
})();
