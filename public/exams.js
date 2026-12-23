// Exams page for brand promoters: pick an exam, answer, send, see the result.
// Uses $, esc, errorText from report.js and bpReady, goSignIn from bp.js.
const API = '/api';
let me = null; // the signed-in brand promoter
let tests = [];
let sub = null; // the open attempt, as the server returns it
let pollId = null;

const TYPE_LABEL = { mcq: 'Multiple choice', written: 'Written answer', video: 'Video answer' };
/** What a video question is checked on, and how to get ready for it. Exams without a check use all of it. */
const CHECKS = {
  posture: { label: 'Checked: posture', tip: 'Put the phone where your upper body and hands can be seen. Only how you stand, look and present yourself is checked.' },
  voice: { label: 'Checked: voice', tip: 'Find a quiet place and speak clearly. Only how you sound is checked: tone, confidence, pace.' },
  script: { label: 'Checked: script', tip: 'Say everything the script says, in your own natural way. Only what you say is checked.' },
};
const TIP = 'Look at the camera, speak clearly, and show the product if you have it.';
/** The checks of a video question: q.checks when there are several, else the one videoCheck. */
const checksOf = (q) => (q.checks?.length ? q.checks : CHECKS[q.videoCheck] ? [q.videoCheck] : []);
const checksLabel = (q) => (checksOf(q).length ? 'Checked: ' + checksOf(q).join(', ').replace(/, ([^,]*)$/, ' and $1') : '');
const checksTip = (q) => (checksOf(q).length > 1 ? `You are checked on ${checksOf(q).join(', ').replace(/, ([^,]*)$/, ' and $1')}. ${checksOf(q).includes('posture') ? 'Keep your upper body and hands in view. ' : ''}${checksOf(q).includes('voice') ? 'Speak clearly in a quiet place. ' : ''}${checksOf(q).includes('script') ? 'Say everything the script says, in your own natural way.' : ''}`.trim() : CHECKS[checksOf(q)[0]]?.tip ?? TIP);
const SKILL_LABEL = { accuracy: 'Accuracy', vocabulary: 'Vocabulary', talkingStyle: 'Talking style', presentation: 'Presentation' };

async function call(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (res.status === 401) goSignIn();
  if (!res.ok) {
    const err = new Error(errorText(data, res.statusText));
    err.status = res.status;
    throw err;
  }
  return data;
}

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    } catch {}
  },
};
const attemptKey = (testId) => `sc_test_${testId}`;

function showError(id, message) {
  $(id).textContent = message || '';
  $(id).classList.toggle('hidden', !message);
}

function show(view) {
  for (const v of ['list', 'start', 'take', 'result', 'event']) $('view-' + v).classList.toggle('hidden', v !== view);
  if (view !== 'result') clearTimeout(pollId);
  if (view !== 'event') clearTimeout(eventPoll);
}

// ---------- navigation: #, #<testId>, #attempt/<id> ----------
async function route() {
  showError('load-error');
  const [a, b] = location.hash.slice(1).split('/');
  try {
    if (a === 'attempt' && b) return openAttempt(b);
    if (a === 'event' && b) return openEventTest(b);
    if (a) return openStart(a);
    return showList();
  } catch (e) {
    showError('load-error', e.message);
  }
}
window.addEventListener('hashchange', () => me && route());

async function showList() {
  show('list');
  setNav(false);
  const [list, events] = await Promise.all([call(`${API}/tests`), call('/api/events').catch(() => [])]);
  tests = list;
  renderEventTests(events.filter((e) => e.test && (e.endsOn >= todayHere() || e.task.checkedInAt)));
  const el = $('test-list');
  const scores = tests.map((t) => t.mine?.best).filter((n) => typeof n === 'number');
  $('exam-stats').innerHTML = tests.length
    ? pageStat('Open exams', tests.length) + pageStat('Passed', tests.filter((t) => t.mine?.passed).length) + pageStat('Best score', scores.length ? `${Math.round(Math.max(...scores))}%` : '–')
    : '';
  $('test-count').textContent = tests.length ? `${tests.length} exam${tests.length === 1 ? '' : 's'}` : '';
  if (!tests.length) {
    el.innerHTML = '<p class="empty"><b>No exams are open right now.</b><br />Check again later.</p>';
    return;
  }
  el.innerHTML = `<table class="list-table"><thead><tr><th>Exam</th><th>Questions</th><th>Pass mark</th><th>Status</th><th><span class="sr">Open</span></th></tr></thead><tbody>${tests
    .map((t) => {
      const parts = Object.entries(t.types).filter(([, n]) => n).map(([k, n]) => `${n} ${TYPE_LABEL[k].toLowerCase()}`);
      const resume = store.get(attemptKey(t.id));
      const m = t.mine || {};
      const [state, label, go] = m.passed
        ? ['done', `Passed${typeof m.best === 'number' ? `, ${Math.round(m.best)}%` : ''}`, 'See result']
        : resume
          ? ['progress', 'You have an attempt here', 'Continue']
          : m.attempts
            ? ['progress', `${m.attempts} attempt${m.attempts === 1 ? '' : 's'}${typeof m.best === 'number' ? `, best ${Math.round(m.best)}%` : ''}`, 'Open']
            : ['new', 'Not started', 'Start'];
      return `<tr>
        <td class="cell-main"><a class="row-title course-card" href="#${esc(t.id)}">${esc(t.title)}</a>${t.description ? `<span class="excerpt">${esc(t.description.slice(0, 180))}</span>` : ''}</td>
        <td data-l="Questions">${t.questionCount}<small class="muted block">${parts.join(', ')}</small></td>
        <td class="num" data-l="Pass mark">${t.passMark}%${t.maxAttempts ? `<small class="muted block">${t.maxAttempts} attempt${t.maxAttempts === 1 ? '' : 's'}</small>` : ''}</td>
        <td data-l="Status"><span class="st st-${state}">${label}</span></td>
        <td class="cell-go"><span class="go" aria-hidden="true">${go}</span></td>
      </tr>`;
    })
    .join('')}</tbody></table>`;
}

/** The script the admin gave for reading: text, a PDF, or both. */
function studyHtml(script) {
  return `${script.text ? `<div class="study-text">${esc(script.text)}</div>` : ''}${script.fileUrl ? `<p><a class="btn" href="${esc(script.fileUrl)}" target="_blank" rel="noopener">${icon('file')}Open ${esc(script.fileName)}</a></p>` : ''}`;
}

/** Lesson tests go back to their lesson, practice to its course, exams to the list. */
function setBack(which, x) {
  setNav(x.practice);
  if (x.practice) {
    $(`${which}-back`).href = practiceHref(x);
    $(`${which}-back-text`).textContent = 'Back to the course';
    return;
  }
  $(`${which}-back`).href = x.courseFinal && x.courseId ? `/learn#${x.courseId}/final` : x.lessonId ? `/learn#${x.courseId}/${x.lessonId}` : '#';
  $(`${which}-back-text`).textContent = x.courseFinal && x.courseId ? 'Back to the course' : x.lessonId ? 'Back to the lesson' : 'All exams';
}

/** Practice is part of a course; the menu then shows Learn. */
function practiceHref(x) {
  return x.courseId ? `/learn#${x.courseId}/practice` : '/learn';
}

function setNav(practice) {
  for (const a of document.querySelectorAll('.top-nav a')) {
    if (a.getAttribute('href') === (practice ? '/learn' : '/exams')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

async function openStart(testId) {
  // Go straight back to an attempt from this device
  const saved = store.get(attemptKey(testId));
  if (saved) return void location.replace(`#attempt/${saved}`);
  let t;
  try {
    t = await call(`${API}/tests/${encodeURIComponent(testId)}`);
  } catch (e) {
    await showList();
    throw e;
  }
  show('start');
  setBack('start', t);
  $('start-script').classList.toggle('hidden', !t.script);
  $('start-script').innerHTML = t.script ? `<h2>Read this first</h2>${studyHtml(t.script)}` : '';
  $('btn-start').textContent = t.practice ? 'Start practice' : t.lessonId ? 'Start the test' : 'Start the exam'; // the course exam too
  $('start-title').textContent = t.title;
  $('start-desc').textContent = t.description;
  const facts = [
    `${t.questionCount} question${t.questionCount === 1 ? '' : 's'}, ${t.totalMarks} marks`,
    `You pass with ${t.passMark}% or more`,
    t.maxAttempts ? `You can take it ${t.maxAttempts} time${t.maxAttempts === 1 ? '' : 's'}; your best score counts` : 'You can take it again; your best score counts',
    t.types.video ? 'Video questions need a camera and microphone.' : '',
    'Your answers are saved as you go. Nothing is marked until you press Send.',
  ].filter(Boolean);
  $('start-facts').innerHTML = facts.map((f) => `<li>${esc(f)}</li>`).join('');
  $('start-as').innerHTML = `You take this as <b>${esc(me.name)}</b>, ${esc(me.district)}.`;
  $('start-form').dataset.test = testId;
  showError('start-error');
}

$('start-form').onsubmit = async (e) => {
  e.preventDefault();
  const body = { bpName: me.name, division: me.division, district: me.district };
  $('btn-start').disabled = true;
  try {
    const s = await call(`${API}/tests/${encodeURIComponent($('start-form').dataset.test)}/start`, { method: 'POST', body });
    store.set(attemptKey(s.testId), s.id);
    location.hash = `#attempt/${s.id}`;
  } catch (err) {
    showError('start-error', err.message);
  } finally {
    $('btn-start').disabled = false;
  }
};

// ---------- answering ----------
async function openAttempt(id) {
  let s;
  try {
    s = await call(`${API}/test-submissions/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.status === 404) {
      try {
        for (const k of Object.keys(localStorage)) if (k.startsWith(attemptKey('')) && localStorage.getItem(k) === id) localStorage.removeItem(k);
      } catch {}
      location.replace('#');
    }
    throw e;
  }
  sub = s;
  if (s.status === 'in_progress') return renderTake();
  // Sent: next time this exam can be started again
  if (store.get(attemptKey(s.testId)) === s.id) store.set(attemptKey(s.testId), null);
  renderResult();
}

function renderTake() {
  show('take');
  setNav(sub.practice);
  $('take-who').textContent = `${sub.bpName}, ${sub.district}, ${sub.division}${sub.practice ? '' : `, attempt ${sub.attemptNo}${sub.maxAttempts ? ` of ${sub.maxAttempts}` : ''}`}`;
  $('take-title').textContent = sub.testTitle;
  $('take-script').classList.toggle('hidden', !sub.script);
  $('take-script').innerHTML = sub.script ? `<summary>Read the script again</summary>${studyHtml(sub.script)}` : '';
  $('take-questions').innerHTML = sub.questions.map(questionHtml).join('');
  const total = sub.questions.reduce((n, q) => n + (q.marks || 0), 0);
  $('take-marks').innerHTML = `<div><dt>Total marks</dt><dd>${total}</dd></div>${sub.passMark ? `<div><dt>Pass mark</dt><dd>${sub.passMark}%</dd></div>` : ''}`;
  showError('take-error');
  updateProgress();
  watchCurrent();
}

/** Jump to a question from the box of numbers. */
window.goQuestion = (i) => {
  const q = sub.questions[i];
  const li = q && $('q-' + q.id);
  if (!li) return;
  pinned = Date.now();
  markCurrent(i);
  li.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  li.querySelector('input, textarea, button')?.focus({ preventScroll: true });
};

function markCurrent(i) {
  document.querySelectorAll('#take-grid button').forEach((b, n) => b.classList.toggle('now', n === i));
}

/** The question being answered, or else the one on screen, gets an outline on its number. */
let currentWatch;
let pinned = 0; // just jumped: the scroll that follows does not move the outline
function watchCurrent() {
  currentWatch?.disconnect();
  const list = $('take-questions');
  const indexOf = (li) => sub.questions.findIndex((q) => 'q-' + q.id === li?.id);
  list.onfocusin = (e) => {
    const i = indexOf(e.target.closest('#take-questions > li'));
    if (i >= 0) markCurrent(i);
  };
  if (!('IntersectionObserver' in window)) return;
  currentWatch = new IntersectionObserver(
    (entries) => {
      const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (seen && Date.now() - pinned > 1500) markCurrent(indexOf(seen.target));
    },
    { rootMargin: '-20% 0px -55% 0px' },
  );
  list.querySelectorAll(':scope > li').forEach((li) => currentWatch.observe(li));
}

function questionHtml(q, i) {
  const head = `<div class="tx-q-head"><span class="tx-type">${TYPE_LABEL[q.type]}${checksLabel(q) ? `, ${checksLabel(q)}` : ''}</span><span class="muted">${q.marks} mark${q.marks === 1 ? '' : 's'}</span></div>
    <h2 class="tx-prompt"><span class="tx-n">${i + 1}.</span> ${esc(q.prompt)}</h2>`;
  let body = '';
  if (q.type === 'mcq') {
    body = `<fieldset><legend class="sr">Choose one answer</legend>${q.options
      .map((o, n) => `<label class="option"><input type="radio" name="q-${esc(q.id)}" value="${n}" ${q.choice === n ? 'checked' : ''} onchange="saveChoice('${esc(q.id)}', ${n})" /><span>${esc(o)}</span></label>`)
      .join('')}</fieldset>`;
  } else if (q.type === 'written') {
    body = `<textarea id="t-${esc(q.id)}" rows="6" maxlength="20000" placeholder="Write your answer here" oninput="queueText('${esc(q.id)}')" onblur="saveText('${esc(q.id)}')">${esc(q.text || '')}</textarea>`;
  } else {
    body = `<div class="tx-video-row"><button class="btn ${q.hasVideo ? '' : 'btn-ink'}" onclick="openRecorder('${esc(q.id)}')">${q.hasVideo ? 'Record again' : 'Record answer'}</button></div>`;
  }
  const script = q.script ? `<details class="q-read" open><summary>Script</summary><div class="study-text">${esc(q.script)}</div></details>` : '';
  return `<li class="tx-q panel-card" id="q-${esc(q.id)}">${head}${script}${body}<p class="tx-saved" id="s-${esc(q.id)}" aria-live="polite">${savedLabel(q)}</p></li>`;
}

const answered = (q) => (q.type === 'mcq' ? q.choice !== undefined && q.choice !== null : q.type === 'written' ? !!q.text?.trim() : q.hasVideo);
const savedLabel = (q) => (!answered(q) ? '' : q.type === 'video' ? '✓ Video saved' : '✓ Saved');

function updateProgress() {
  const done = sub.questions.filter(answered).length;
  $('take-progress').innerHTML = `<b>${done}</b> of ${sub.questions.length} answered`;
  const now = document.querySelector('#take-grid .now')?.dataset.i;
  $('take-grid').innerHTML = sub.questions
    .map((q, i) => `<button type="button" class="${answered(q) ? 'done' : ''}${String(i) === now ? ' now' : ''}" data-i="${i}" onclick="goQuestion(${i})" aria-label="Question ${i + 1}, ${answered(q) ? 'answered' : 'no answer yet'}">${i + 1}</button>`)
    .join('');
  const left = sub.questions.length - done;
  $('submit-hint').textContent = left ? `${left} question${left === 1 ? ' has' : 's have'} no answer yet and will get 0 marks.` : 'Every question is answered.';
}

function setSaved(qid, text, bad = false) {
  const el = $('s-' + qid);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('bad', bad);
}

async function saveAnswer(qid, body) {
  setSaved(qid, 'Saving…');
  try {
    await call(`${API}/test-submissions/${sub.id}/answers/${encodeURIComponent(qid)}`, { method: 'PUT', body });
    setSaved(qid, '✓ Saved');
  } catch (e) {
    setSaved(qid, `Not saved: ${e.message}`, true);
    if (e.status === 409) openAttempt(sub.id);
  }
}

window.saveChoice = (qid, n) => {
  sub.questions.find((q) => q.id === qid).choice = n;
  updateProgress();
  saveAnswer(qid, { choice: n });
};

const textTimers = {};
window.queueText = (qid) => {
  sub.questions.find((q) => q.id === qid).text = $('t-' + qid).value;
  updateProgress();
  setSaved(qid, '');
  clearTimeout(textTimers[qid]);
  textTimers[qid] = setTimeout(() => saveText(qid), 1500);
};
window.saveText = (qid) => {
  clearTimeout(textTimers[qid]);
  if (!textTimers[qid]) return;
  delete textTimers[qid];
  return saveAnswer(qid, { text: $('t-' + qid).value });
};

$('btn-submit').onclick = async () => {
  const left = sub.questions.filter((q) => !answered(q)).length;
  const sure = confirm(left ? `${left} question${left === 1 ? ' has' : 's have'} no answer and will get 0 marks. Send anyway?` : 'Send your answers? You cannot change them afterwards.');
  if (!sure) return;
  $('btn-submit').disabled = true;
  showError('take-error');
  try {
    await Promise.all(Object.keys(textTimers).map((qid) => saveText(qid)));
    sub = await call(`${API}/test-submissions/${sub.id}/submit`, { method: 'POST' });
    store.set(attemptKey(sub.testId), null);
    renderResult();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) {
    showError('take-error', e.message);
  } finally {
    $('btn-submit').disabled = false;
  }
};

// ---------- result ----------
function renderResult() {
  show('result');
  setBack('result', sub);
  const el = $('result');
  const head = `<p class="lesson-count">${esc(sub.bpName)}${sub.practice ? '' : `, attempt ${sub.attemptNo}`}</p><h1 class="lesson-title">${esc(sub.testTitle)}</h1>`;
  clearTimeout(pollId);
  if (sub.status === 'grading') {
    el.innerHTML = `${head}<div class="tx-wait"><span class="tx-spinner" aria-hidden="true"></span><div><b>Your answers were sent.</b><p class="muted">The AI is marking them${sub.queue ? `; ${sub.queue} ahead of you in line` : ''}. This page updates by itself, and you can come back to it later.</p></div></div>`;
    pollId = setTimeout(() => openAttempt(sub.id).catch(() => (pollId = setTimeout(renderResult, 5000))), 4000);
    return;
  }
  if (sub.status === 'needs_review' && sub.practice) {
    el.innerHTML = `${head}<div class="tx-wait"><div><b>The AI could not mark ${sub.unmarked === 1 ? 'one answer' : `${sub.unmarked} answers`}.</b><p class="muted">Your answers are saved. Let the AI try again.</p></div></div>
      <p id="retry-error" class="error hidden" role="alert"></p><div class="lesson-foot"><a class="btn" href="${esc(practiceHref(sub))}">Back to the course</a><button class="btn btn-ink" onclick="retryPractice(this)">Try again</button></div>`;
    return;
  }
  if (sub.status === 'needs_review') {
    el.innerHTML = `${head}<div class="tx-wait"><div><b>Your answers were sent.</b><p class="muted">A trainer is checking your answers. Your result will be ready after that; come back to this page later.</p></div></div>`;
    pollId = setTimeout(() => openAttempt(sub.id).catch(() => undefined), 30000);
    return;
  }
  if (!sub.result) {
    el.innerHTML = `${head}<div class="result-head pass"><p class="result-verdict">Thank you, your answers were received.</p><p>Your trainer will share the result with you.</p></div>${againLink()}`;
    return;
  }
  const r = sub.result;
  const pct = Math.round(r.percent ?? 0);
  el.innerHTML = `${head}
    <div class="result-head ${r.passed ? 'pass' : 'fail'}">
      <p class="result-score"><b>${pct}%</b>${r.totalMarks} of ${r.maxMarks} marks</p>
      <p class="result-verdict">${sub.practice ? (r.passed ? 'Well done!' : 'Good practice. Read the tips below.') : r.passed ? 'Well done, you passed!' : `Not passed yet. You need ${sub.passMark}% to pass.`}</p>
    </div>
    ${sub.questions.some((q) => q.awarded !== undefined) ? `<ol class="tx-feedback">${sub.questions.map(feedbackHtml).join('')}</ol>` : ''}
    ${againLink(r.passed)}`;
  // Once per attempt, the first time its pass is seen
  if (r.passed && !store.get('sc_cheer_' + sub.id)) {
    store.set('sc_cheer_' + sub.id, '1');
    window.celebrate?.(el.querySelector('.result-head'));
  }
}

window.retryPractice = async (button) => {
  button.disabled = true;
  try {
    sub = await call(`${API}/test-submissions/${sub.id}/retry`, { method: 'POST' });
    renderResult();
  } catch (e) {
    showError('retry-error', e.message);
    button.disabled = false;
  }
};

function againLink(passed) {
  if (sub.practice) return `<div class="lesson-foot"><a class="btn btn-ink" href="${esc(practiceHref(sub))}">Back to the course</a></div>`;
  const more = !sub.maxAttempts || sub.attemptNo < sub.maxAttempts;
  if (!more) return '<p class="rp-next">You have used all your attempts for this exam.</p>';
  return `<div class="lesson-foot"><a class="btn" href="${sub.courseFinal && sub.courseId ? `/learn#${esc(sub.courseId)}/final` : sub.lessonId ? `/learn#${esc(sub.courseId)}/${esc(sub.lessonId)}` : '#'}">${sub.courseFinal && sub.courseId ? 'Back to the course' : sub.lessonId ? 'Back to the lesson' : 'All exams'}</a><a class="btn ${passed ? '' : 'btn-ink'}" href="#${esc(sub.testId)}">${passed ? 'Take it again' : 'Try again'}</a></div>`;
}

function feedbackHtml(q, i) {
  const full = q.awarded >= q.marks;
  const skills = q.skills
    ? `<dl class="tx-skills">${Object.entries(SKILL_LABEL)
        .filter(([k]) => typeof q.skills[k] === 'number')
        .map(([k, label]) => `<div><dt>${label}</dt><dd><span class="mini"><i style="width:${Number(q.skills[k]) || 0}%"></i></span><b>${Number(q.skills[k]) || 0}</b></dd></div>`)
        .join('')}</dl>`
    : '';
  const m = q.metrics;
  const numbers = m ? `<p class="muted tx-nums">${[m.wordsPerMinute ? `${m.wordsPerMinute} words a minute` : '', `${m.fillerCount} filler word${m.fillerCount === 1 ? '' : 's'}`, m.longPauses !== undefined ? `${m.longPauses} long pause${m.longPauses === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')}</p>` : '';
  const points = q.keyPoints?.length ? `<ul class="kw-list">${q.keyPoints.map((p) => `<li class="${p.covered ? 'yes' : 'no'}"><span class="kw-mark" aria-hidden="true">${p.covered ? '✓' : '✗'}</span>${esc(p.point)}</li>`).join('')}</ul>` : '';
  return `<li class="${full ? '' : q.awarded > 0 ? 'part' : 'wrong'}">
    <div class="tx-fb-head"><p class="answer-q">${i + 1}. ${esc(q.prompt)}</p><span class="mark">${Math.round(q.awarded * 100) / 100}/${q.marks}</span></div>
    ${q.type === 'mcq' ? `<p class="answer-a">${q.choice === undefined || q.choice === null ? 'Not answered' : `Your answer: ${esc(q.options[q.choice])} ${q.correct ? '✓' : '✗'}`}</p>` : ''}
    ${q.feedback ? `<p class="tx-fb-text">${esc(q.feedback)}</p>` : ''}${q.checkScores ? `<p class="muted tx-nums">${checksOf(q).map((c) => `${c[0].toUpperCase() + c.slice(1)} ${Number(q.checkScores[c]) || 0}/100`).join(', ')}</p>` : ''}${skills}${numbers}${points}
    ${q.ideal && !(q.type === 'mcq' && q.correct) ? (q.type === 'mcq' ? `<p class="answer-a">Right answer: ${esc(q.ideal)}</p>` : `<details class="q-read"><summary>See a good answer</summary><div class="study-text">${esc(q.ideal)}</div></details>`) : ''}
  </li>`;
}

// ---------- recording a video answer ----------
let stream = null;
let recorder = null;
let chunks = [];
let take = null;
let recQuestion = null;
let recTimer = null;

// Camera checks while a video answer is recorded: the trainer sees how long no face or two faces were in view
const NOISY = 0.02; // same background level as the recording page
let checks = null; // { faces, mic, last, counts, timer }

function startChecks() {
  stopChecks();
  if (typeof useFaceChecks !== 'function' || !stream) return;
  const last = { faces: null, dark: false, noisy: false, faceAvailable: null };
  const faces = useFaceChecks($('rec-video'), (r) => {
    last.faces = r.faces;
    last.dark = r.lighting === 'warn';
    last.faceAvailable = r.faceAvailable;
    showChecks();
  });
  const mic = typeof useMicLevel === 'function' ? useMicLevel(stream, ({ background }) => (last.noisy = background !== null && background >= NOISY)) : null;
  checks = { faces, mic, last, counts: null, timer: null };
  $('rec-checks').hidden = false;
}

function stopChecks() {
  if (!checks) return;
  clearInterval(checks.timer);
  checks.faces.stop();
  checks.mic?.stop();
  checks = null;
  $('rec-checks').hidden = true;
  $('rec-check-note').textContent = '';
}

function showChecks() {
  if (!checks) return;
  const { last } = checks;
  const set = (name, status) => ($('rec-checks').querySelector(`[data-check=${name}]`).dataset.status = status);
  const faceStatus = last.faceAvailable === false ? 'unknown' : last.faces === null ? 'unknown' : last.faces === 1 ? 'pass' : 'warn';
  set('face', faceStatus);
  set('light', last.dark ? 'warn' : 'pass');
  set('quiet', last.noisy ? 'warn' : 'pass');
  $('rec-check-note').textContent =
    last.faces === 0 ? 'We cannot see your face. Look at the camera.' : last.faces >= 2 ? 'Someone else is in view. Only you should be on camera.' : '';
}

/** Counts, four times a second, what the camera sees while recording. */
function startCounting() {
  if (!checks) return;
  const c = (checks.counts = { ticks: 0, noFace: 0, twoFaces: 0, dark: 0, noisy: 0 });
  checks.timer = setInterval(() => {
    const { last } = checks;
    c.ticks++;
    if (last.faces === 0) c.noFace++;
    if (last.faces >= 2) c.twoFaces++;
    if (last.dark) c.dark++;
    if (last.noisy) c.noisy++;
  }, 250);
}

function stopCounting() {
  if (!checks?.counts) return null;
  clearInterval(checks.timer);
  const c = checks.counts;
  const sec = (n) => Math.round(n / 4);
  return { faceChecked: checks.last.faceAvailable === true, seconds: sec(c.ticks), noFaceSec: sec(c.noFace), twoFacesSec: sec(c.twoFaces), darkSec: sec(c.dark), noisySec: sec(c.noisy) };
}
let takeChecks = null;

function recState(state) {
  // off | ready | recording | review | sending
  $('rec-stage').dataset.state = state;
  $('recorder').dataset.state = state;
  $('rec-start').disabled = state !== 'ready';
  $('rec-stop').disabled = state !== 'recording';
  $('rec-use').disabled = state !== 'review';
  $('rec-again').disabled = state !== 'review';
}

window.openRecorder = (qid) => {
  recQuestion = sub.questions.find((q) => q.id === qid);
  $('rec-prompt').textContent = recQuestion.prompt;
  $('rec-tip').textContent = checksTip(recQuestion);
  showError('rec-error');
  take = null;
  const v = $('rec-video');
  v.removeAttribute('src');
  v.controls = false;
  if (stream) {
    v.srcObject = stream;
    v.muted = true;
  }
  recState(stream ? 'ready' : 'off');
  $('recorder').showModal();
};

function stopCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

$('rec-close').onclick = () => {
  if ($('recorder').dataset.state === 'sending') return;
  if (recorder?.state === 'recording') recorder.stop();
  $('recorder').close();
};
$('recorder').addEventListener('close', () => {
  clearInterval(recTimer);
  stopChecks();
  stopCamera();
  $('rec-video').srcObject = null;
});
$('recorder').addEventListener('cancel', (e) => $('recorder').dataset.state === 'sending' && e.preventDefault());

$('rec-camera').onclick = async () => {
  showError('rec-error');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: true });
    const v = $('rec-video');
    v.srcObject = stream;
    v.muted = true;
    recState('ready');
    startChecks();
  } catch (e) {
    showError('rec-error', e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow the camera and microphone for this site, then try again.' : 'Could not open the camera: ' + e.message);
  }
};

const recMime = () => ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';

$('rec-start').onclick = () => {
  chunks = [];
  const mimeType = recMime();
  recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    clearInterval(recTimer);
    takeChecks = stopCounting();
    stopChecks();
    const type = (recorder.mimeType || 'video/webm').split(';')[0];
    take = new File(chunks, type.includes('mp4') ? 'answer.mp4' : 'answer.webm', { type });
    const v = $('rec-video');
    v.srcObject = null;
    v.src = URL.createObjectURL(take);
    v.muted = false;
    v.controls = true;
    recState('review');
  };
  recorder.start(1000);
  startCounting();
  const started = Date.now();
  $('rec-time').textContent = '00:00';
  recTimer = setInterval(() => ($('rec-time').textContent = fmtTime((Date.now() - started) / 1000)), 500);
  recState('recording');
};
$('rec-stop').onclick = () => recorder?.state === 'recording' && recorder.stop();
$('rec-again').onclick = () => {
  take = null;
  takeChecks = null;
  const v = $('rec-video');
  v.removeAttribute('src');
  v.controls = false;
  if (stream) {
    v.srcObject = stream;
    v.muted = true;
    recState('ready');
    startChecks();
  } else recState('off');
};
$('rec-use').onclick = () => take && upload(take, takeChecks);
$('rec-file').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) upload(f);
};

/** Sends the video with a progress line (fetch cannot show upload progress). */
function upload(file, camera = null) {
  const q = recQuestion;
  recState('sending');
  showError('rec-error');
  const form = new FormData();
  form.append('video', file);
  // No counts: the file was chosen, not recorded here. The server marks it as uploaded.
  form.append('checks', JSON.stringify(camera || { uploaded: true }));
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${API}/test-submissions/${sub.id}/answers/${encodeURIComponent(q.id)}/video`);
  xhr.upload.onprogress = (e) => e.lengthComputable && ($('rec-error').classList.add('hidden'), setSaved(q.id, `Uploading… ${Math.round((e.loaded / e.total) * 100)}%`));
  xhr.onload = () => {
    let data = null;
    try {
      data = JSON.parse(xhr.responseText);
    } catch {}
    if (xhr.status >= 200 && xhr.status < 300) {
      q.hasVideo = true;
      $('recorder').close();
      $('q-' + q.id).outerHTML = questionHtml(q, sub.questions.indexOf(q));
      setSaved(q.id, '✓ Video saved');
      updateProgress();
    } else {
      recState(take ? 'review' : stream ? 'ready' : 'off');
      showError('rec-error', errorText(data, 'The video could not be sent.'));
      setSaved(q.id, '');
    }
  };
  xhr.onerror = () => {
    recState(take ? 'review' : stream ? 'ready' : 'off');
    showError('rec-error', 'The video could not be sent. Check the internet connection and try again.');
  };
  xhr.send(form);
}

window.addEventListener('beforeunload', (e) => {
  if ($('recorder').dataset.state === 'sending' || Object.keys(textTimers).length) e.preventDefault();
});

// ---------- start ----------
bpReady.then((bp) => {
  me = bp;
  route();
});

// ---------- event tests: check in, readiness test, live presentation ----------
let eventPoll = null;
const resultCache = {};

/** Today on this phone, as 2026-12-31. */
function todayHere() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Where a BP is in the event test, in a few words, and how it looks. */
function eventTestState(e) {
  const t = e.test;
  const live = t.recordings.filter((r) => r.purpose === 'live' && (r.status === 'done' || r.status === 'checking')).at(-1);
  if (live) return live.status === 'done' ? ['done', `Live presentation: ${Math.round(live.score)}`] : ['progress', 'Live presentation is being checked'];
  if (!e.task.checkedInAt) return ['new', 'Check in first'];
  if (t.checking) return ['progress', 'Readiness test is being checked'];
  if (t.canLive) return ['progress', t.ready ? 'Ready: record your live presentation' : 'Record your live presentation'];
  if (t.canTest) return ['progress', `Readiness test: ${t.triesLeft} ${t.triesLeft === 1 ? 'try' : 'tries'} left`];
  return ['new', 'Waiting'];
}

function renderEventTests(list) {
  $('event-tests').classList.toggle('hidden', !list.length);
  $('event-test-list').innerHTML = list.length
    ? `<table class="list-table"><thead><tr><th>Event</th><th>When</th><th>Where you are</th><th><span class="sr">Open</span></th></tr></thead><tbody>${list
        .map((e) => {
          const [state, label] = eventTestState(e);
          return `<tr><td class="cell-main"><a class="row-title course-card" href="#event/${esc(e.id)}">${esc(e.title)}</a>${e.place ? `<span class="excerpt">${esc(e.place)}</span>` : ''}</td>
            <td class="num" data-l="When">${fmtDays(e.startsOn, e.endsOn)}${e.startsAt ? `<small class="muted block">from ${esc(e.startsAt)}</small>` : ''}</td>
            <td data-l="Where you are"><span class="st st-${state}">${esc(label)}</span></td>
            <td class="cell-go"><span class="go" aria-hidden="true">Open</span></td></tr>`;
        })
        .join('')}</tbody></table>`
    : '';
}

async function openEventTest(id) {
  clearTimeout(eventPoll);
  show('event');
  setNav(false);
  const el = $('event-test');
  let e;
  try {
    e = (await call('/api/events')).find((x) => x.id === id);
  } catch (err) {
    el.innerHTML = '';
    return showError('load-error', err.message);
  }
  if (location.hash !== `#event/${id}`) return; // moved on meanwhile
  if (!e?.test) {
    el.innerHTML = '<p class="empty"><b>This event has no test.</b><br />Ask your admin if you think it should.</p>';
    return;
  }
  document.title = `${e.title} | Event test`;
  const t = e.test;
  // The AI's feedback for the newest marked try and for the live presentation
  const readiness = t.recordings.filter((r) => r.purpose === 'readiness');
  const live = t.recordings.filter((r) => r.purpose === 'live' && (r.status === 'done' || r.status === 'checking')).at(-1);
  const lastDone = readiness.filter((r) => r.status === 'done').at(-1);
  await Promise.all(
    [lastDone, live?.status === 'done' ? live : null].filter(Boolean).map(async (r) => {
      resultCache[r.id] ||= await call(`/api/recordings/${encodeURIComponent(r.id)}`).catch(() => null);
    }),
  );
  if (location.hash !== `#event/${id}`) return;

  const checked = !!e.task.checkedInAt;
  const mode = (s) => (s?.mode === 'audio' ? 'audio' : 'video');
  const step = (n, state, title, body) => `<li class="et-step ${state}"><span class="et-n" aria-hidden="true">${state === 'done' ? '✓' : n}</span><div class="et-body"><h2>${title}${state === 'done' ? '<span class="sr"> (done)</span>' : state === 'locked' ? '<span class="sr"> (not open yet)</span>' : ''}</h2>${body}</div></li>`;

  const one = checked
    ? `<p>Checked in ${fmtDate(e.task.checkedInAt)}${typeof e.task.checkInDistanceM === 'number' ? `, ${e.task.checkInDistanceM} m from the place` : ''}.</p>`
    : `<p>Go to the event place and check in on the Tasks page. ${e.checkIn?.open ? '' : esc(e.checkIn?.reason || '')}</p><a class="btn btn-ink" href="/events#ev-${esc(e.id)}">Go to check in</a>`;

  const tries = readiness.length
    ? `<ol class="et-tries">${readiness
        .map((r, i) => `<li><span>Try ${i + 1}, ${fmtDate(r.createdAt)}</span>${r.status === 'done' ? `<b class="num">${Math.round(r.score)}</b><span class="st ${r.score >= t.passMark ? 'st-done">Ready' : 'st-bad">Not ready yet'}</span>` : r.status === 'checking' ? '<span class="st st-progress">Being checked</span>' : r.status === 'retake' ? `<span class="st st-bad">Record again</span><small class="muted block">${esc(r.message || '')}</small>` : '<span class="st st-new">Could not be checked, does not count</span>'}</li>`)
        .join('')}</ol>`
    : '';
  const two = `<p>Record <b>${esc(t.script?.title || 'the script')}</b> on ${mode(t.script)}, like you will at the event. The AI listens${mode(t.script) === 'video' ? ' and looks at screenshots' : ''} and checks whether you are ready. You need <b>${t.passMark}</b> out of 100.${t.canTest ? ` You have ${t.triesLeft} ${t.triesLeft === 1 ? 'try' : 'tries'} left.` : ''}</p>
    ${tries}
    ${t.checking ? '<div class="tx-wait"><span class="tx-spinner" aria-hidden="true"></span><div><b>The AI is checking your test.</b><p class="muted">This page updates by itself.</p></div></div>' : ''}
    ${lastDone && resultCache[lastDone.id]?.result ? feedbackBox(resultCache[lastDone.id].result, t.passMark, 'readiness') : ''}
    ${t.canTest ? `<a class="btn btn-ink" href="/?event=${esc(e.id)}&step=readiness">${readiness.length ? 'Try again' : 'Start the readiness test'}</a>` : ''}
    ${t.notReady ? '<p class="warning">You did not reach the pass mark in your tries. You can still record your live presentation; your admin sees the results.</p>' : ''}`;

  const three = live
    ? live.status === 'done'
      ? resultCache[live.id]?.result
        ? feedbackBox(resultCache[live.id].result, null, 'live')
        : `<p>Your score: <b>${Math.round(live.score)}</b></p>`
      : '<div class="tx-wait"><span class="tx-spinner" aria-hidden="true"></span><div><b>Your live presentation was sent.</b><p class="muted">The AI is checking it. This page updates by itself.</p></div></div>'
    : `<p>Record <b>${esc(t.liveScript?.title || 'your presentation')}</b> live, in front of the customers. Only one recording counts: check it before you send.</p>${t.canLive ? `<a class="btn btn-ink" href="/?event=${esc(e.id)}&step=live">Record live presentation</a>` : '<p class="muted">Opens when you are ready.</p>'}`;

  el.innerHTML = `
    <div class="tx-head"><div><p class="lesson-count">Event test</p><h1 class="lesson-title">${esc(e.title)}</h1><p class="muted">${fmtDays(e.startsOn, e.endsOn)}${e.startsAt ? `, from ${esc(e.startsAt)}` : ''}${e.place ? `, ${esc(e.place)}` : ''}</p></div></div>
    <ol class="et-steps">
      ${step(1, checked ? 'done' : 'now', 'Check in at the event', one)}
      ${step(2, !checked ? 'locked' : t.ready || t.notReady || t.liveSent ? 'done' : 'now', 'Readiness test', two)}
      ${step(3, live?.status === 'done' ? 'done' : t.canLive || live ? 'now' : 'locked', 'Live presentation', three)}
    </ol>`;
  if (live?.status === 'done' && !store.get('sc_cheer_' + live.id)) {
    store.set('sc_cheer_' + live.id, '1');
    window.celebrate?.(el.querySelector('.et-step:last-child .et-result'));
  }
  if (lastDone && lastDone.score >= t.passMark && !store.get('sc_cheer_' + lastDone.id)) {
    store.set('sc_cheer_' + lastDone.id, '1');
    window.celebrate?.(el.querySelector('.et-result'));
  }
  // Something still being checked: look again soon
  if (t.checking || (live && live.status === 'checking')) eventPoll = setTimeout(() => location.hash === `#event/${id}` && openEventTest(id), 5000);
}

/** The AI's result for one recording, in words a BP can act on. */
function feedbackBox(r, passMark, purpose) {
  const ready = passMark === null ? null : r.score >= passMark;
  const list = (title, items) => (items?.length ? `<h3>${title}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  const kw = r.keywords?.length ? `<h3>Words you had to say</h3><ul class="kw-list">${r.keywords.map((k) => `<li class="${k.said ? 'yes' : 'no'}"><span class="kw-mark" aria-hidden="true">${k.said ? '✓' : '✗'}</span>${esc(k.keyword)}<span class="sr">${k.said ? ', said' : ', not said'}</span></li>`).join('')}</ul>` : '';
  const look = r.appearance ? `<h3>How you looked${typeof r.appearance.score === 'number' ? `: ${Math.round(r.appearance.score)}` : ''}</h3>${r.appearance.summary ? `<p>${esc(r.appearance.summary)}</p>` : ''}${list('Do this next time', r.appearance.improvements)}` : '';
  return `<div class="et-result result-head ${ready === false ? 'fail' : 'pass'}">
      <p class="result-score"><b>${Math.round(r.score)}</b>out of 100</p>
      <p class="result-verdict">${ready === null ? (purpose === 'live' ? 'Your live presentation is marked.' : '') : ready ? 'You are ready. Well done!' : 'Not ready yet. Read the tips and practise.'}</p>
    </div>
    <div class="et-feedback">${r.summary ? `<p>${esc(r.summary)}</p>` : ''}${list('You left out', r.missingParts)}${list('Tips', r.suggestions)}${kw}${look}</div>`;
}
