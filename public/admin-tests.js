// Admin: standalone exams (editor, attempts, review page, review queue) and the dashboard.
// Uses api(), toast(), confirmAction(), $, esc(), fmtDate(), fmtTime() and icon() from admin.js / report.js.
const T_API = '/api/admin';
const T_TYPES = { mcq: 'Multiple choice', written: 'Written (CQ)', video: 'Video' };
/** What one video question is marked on. '' is the older kind that marks everything. */
const T_CHECKS = {
  posture: { label: 'Posture', help: 'Only the picture counts: posture, eye contact, expression, grooming. The BP does not have to speak.' },
  voice: { label: 'Voice', help: 'Only the sound counts: tone, confidence, clarity, pace and filler words.' },
  script: { label: 'Script', help: 'Only what is said counts, compared with the script.' },
  '': { label: 'Everything together', help: 'Marked out of 100: accuracy 40, vocabulary 20, talking style 20, presentation 20.' },
};
/** The checks of a video question: several with their marks, one, or none (everything together). */
const tChecksOf = (q) => (q.checkMarks ? ['posture', 'voice', 'script'].filter((c) => q.checkMarks[c]) : q.videoCheck ? [q.videoCheck] : []);
const tChecksLabel = (q) => tChecksOf(q).map((c) => T_CHECKS[c].label.toLowerCase()).join(', ');
const T_SKILLS = { accuracy: 'Accuracy', vocabulary: 'Vocabulary', talkingStyle: 'Talking style', presentation: 'Presentation' };
const T_STATUS = { in_progress: 'Not sent yet', grading: 'Being marked', needs_review: 'Needs review', done: 'Marked' };
const A_STATUS = { pending: 'Not answered', queued: 'Waiting for the AI', processing: 'The AI is marking…', done: 'Marked', needs_review: 'Needs review' };
const T_RATING = { good: 'Good', fair: 'Fair', poor: 'Poor' };
const T_PRESENT = { eyeContact: 'Eye contact', posture: 'Posture', expression: 'Expression', grooming: 'Grooming' };
let testDirty = false;
let editingTest = null;
let tLesson = null; // the lesson the open test belongs to: { course, title }
let tRegions = null;
let testList = [];
let submissionPoll = null;

const pctText = (n) => (n === undefined || n === null ? '–' : `${Math.round(n * 10) / 10}%`);
const tId = () => (crypto.randomUUID ? crypto.randomUUID() : 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

async function regionsList() {
  tRegions ||= await api('/api/regions').catch(() => ({}));
  return tRegions;
}

function fillSelect(id, entries, first) {
  const el = $(id);
  const keep = el.value;
  el.innerHTML = `<option value="">${first}</option>` + entries.map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
  if ([...el.options].some((o) => o.value === keep)) el.value = keep;
}

async function loadTestOptions() {
  testList = await api(`${T_API}/tests`);
  $('count-tests').textContent = testList.length || '';
  const regions = Object.keys(await regionsList()).map((d) => [d, d]);
  for (const id of ['dash-test', 'sub-test']) fillSelect(id, testList.map((t) => [t.id, t.title]), 'All exams');
  for (const id of ['dash-division', 'sub-division']) fillSelect(id, regions, 'All divisions');
}

async function updateReviewCount() {
  const list = await api(`${T_API}/test-answers/review`).catch(() => null);
  if (list) $('count-review').textContent = list.length || '';
  return list;
}

/** Called by route() in admin.js on every navigation. */
function routeTests(view, id) {
  clearTimeout(submissionPoll);
  if (view !== 'submission') $('submission').innerHTML = ''; // stops a playing video
  if (view === 'stats') loadStats();
  if (view === 'tests') showTests();
  if (view === 'test') openTest(id);
  if (view === 'submission') openSubmission(id);
  if (view === 'review') showReview();
  if (signedIn && view !== 'review') updateReviewCount();
}

// ---------- dashboard ----------
$('dash-division').onchange = $('dash-test').onchange = () => loadStats();

async function loadStats() {
  const el = $('stats');
  try {
    if (!testList.length) await loadTestOptions();
    const q = new URLSearchParams({ division: $('dash-division').value, testId: $('dash-test').value });
    const d = await api(`${T_API}/dashboard?${q}`);
    if (location.hash !== '#dashboard') return;
    el.innerHTML = statsHtml(d);
  } catch (e) {
    el.innerHTML = `<p class="empty">Could not load the dashboard: ${esc(e.message)}</p>`;
  }
}

function statsHtml(d) {
  const t = d.totals;
  const tile = (label, value, note = '', cls = '') => `<div class="tile ${cls}"><dt>${label}</dt><dd>${value}</dd>${note ? `<p>${note}</p>` : ''}</div>`;
  const tiles = `<dl class="tiles">
    ${tile('Marked attempts', t.attempts, `${t.promoters} brand promoter${t.promoters === 1 ? '' : 's'}`)}
    ${tile('Average score', pctText(t.averagePercent))}
    ${tile('Pass rate', pctText(t.passRate), 'of marked attempts')}
    ${tile('Being marked', t.grading, t.inProgress ? `${t.inProgress} not sent yet` : '')}
    ${tile('Needs review', t.needsReview, t.reviewAnswers ? `<a href="#review">${t.reviewAnswers} answer${t.reviewAnswers === 1 ? '' : 's'} to check</a>` : '', t.needsReview ? 'tile-warn' : '')}
  </dl>`;
  if (!t.attempts && !t.grading && !t.needsReview) {
    return `${tiles}<p class="empty"><b>No marked exams yet.</b><br />Numbers appear here once brand promoters send exams. <a href="#tests/new">Make an exam</a></p>`;
  }
  const maxBucket = Math.max(1, ...d.distribution.map((b) => b.count));
  const bars = `<div class="bars" role="img" aria-label="How many brand promoters scored in each range">${d.distribution
    .map((b) => `<div class="bar" title="${b.from}–${b.to}%: ${b.count}"><span class="bar-n">${b.count || ''}</span><i style="height:${(b.count / maxBucket) * 100}%"></i><small>${b.from}</small></div>`)
    .join('')}</div>`;
  const exams = d.exams.length
    ? `<table class="results"><thead><tr><th>Exam</th><th class="num">Attempts</th><th class="num">Promoters</th><th class="num">Average</th><th class="num">Pass rate</th><th class="num">Passed</th></tr></thead><tbody>${d.exams
        .map((e) => `<tr><td class="cell-main"><b>${esc(e.title)}</b></td><td class="num" data-l="Attempts">${e.attempts}</td><td class="num" data-l="Promoters">${e.promoters}</td><td class="num" data-l="Average">${pctText(e.averagePercent)}</td><td class="num" data-l="Pass rate">${passRateBar(e.passRate)}</td><td class="num" data-l="Passed">${e.passedPromoters}</td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="empty slim">Nothing marked yet.</p>';
  const leaders = d.leaderboard.length
    ? `<ol class="leaders">${d.leaderboard
        .map((l) => `<li><span class="rank">${l.rank}</span><span class="who"><b>${esc(l.bpName)}</b><small>${esc(l.district)}, ${esc(l.division)}, ${l.passed}/${l.exams} passed</small></span><b class="num">${pctText(l.percent)}</b></li>`)
        .join('')}</ol>`
    : '<p class="empty slim">Nobody yet.</p>';
  const risk = d.atRisk.length
    ? `<ul class="risk">${d.atRisk
        .map((r) => `<li><div><b>${esc(r.bpName)}</b> <small class="muted">${esc(r.district)}, ${esc(r.division)}, ${esc(r.testTitle)}, ${r.attempts} attempt${r.attempts === 1 ? '' : 's'}, last ${pctText(r.lastPercent)}</small></div><ul>${r.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></li>`)
        .join('')}</ul>`
    : '<p class="empty slim">Nobody is at risk right now.</p>';
  const skills = d.divisions.length
    ? `<table class="results skills-table"><thead><tr><th>Division</th>${Object.values(T_SKILLS).map((s) => `<th class="num">${s}</th>`).join('')}<th class="num">Average</th></tr></thead><tbody>${d.divisions
        .map((r) => `<tr><td class="cell-main"><b>${esc(r.division)}</b><small class="muted">, ${r.answers} video answer${r.answers === 1 ? '' : 's'}</small></td>${Object.keys(T_SKILLS)
          .map((k) => `<td class="num ${r.weakest === k ? 'weak' : ''}" data-l="${T_SKILLS[k]}" ${r.weakest === k ? 'title="Weakest skill"' : ''}>${typeof r[k] === 'number' ? Math.round(r[k]) : '–'}</td>`)
          .join('')}<td class="num" data-l="Average">${pctText(r.averagePercent)}</td></tr>`)
        .join('')}</tbody></table><p class="muted small">Average skill scores out of 100 from video answers. The weakest skill per division is marked.</p>`
    : '<p class="empty slim">No video answers marked yet.</p>';
  const activity = d.activity.length
    ? `<table class="results activity-table"><thead><tr><th>Promoter</th><th>Exam</th><th class="num">Score</th><th>Status</th></tr></thead><tbody>${d.activity
        .map((a) => `<tr><td class="cell-main"><a class="row-title" href="#submissions/${esc(a.id)}">${esc(a.bpName)}</a><span class="excerpt">${esc(a.district)}, <time>${fmtDate(a.at)}</time></span></td><td data-l="Exam">${esc(a.testTitle)}</td><td class="num" data-l="Score">${a.status === 'done' ? pctText(a.percent) : '–'}</td><td data-l="Status">${dotStatus(a)}</td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="empty slim">Nothing yet.</p>';
  // Every division together, weighted by how many video answers it has
  const skillBars = Object.entries(T_SKILLS)
    .map(([k, label]) => {
      const rows = d.divisions.filter((r) => typeof r[k] === 'number' && r.answers);
      const n = rows.reduce((s, r) => s + r.answers, 0);
      if (!n) return '';
      const v = Math.round(rows.reduce((s, r) => s + r[k] * r.answers, 0) / n);
      return `<li><span>${label}</span><b class="num">${v}</b><span class="skill-bar" aria-hidden="true"><i style="width:${v}%"></i></span></li>`;
    })
    .join('');
  return `${tiles}
    <div class="dash-grid">
      <section class="panel"><div class="panel-head"><h2>Video answers by skill</h2></div><p class="panel-text">Average out of 100 across all marked video answers.</p>${skillBars ? `<ul class="skill-bars">${skillBars}</ul>` : '<p class="empty slim">No video answers marked yet.</p>'}</section>
      <section class="panel"><div class="panel-head"><h2>Recent attempts</h2><a class="go-link" href="#tests">View all</a></div>${activity}</section>
      <section class="panel dash-wide"><div class="panel-head"><h2>Exams</h2></div>${exams}</section>
      <section class="panel"><div class="panel-head"><h2>Leaderboard</h2><p class="key-status">Best score per exam, averaged</p></div>${leaders}</section>
      <section class="panel"><div class="panel-head"><h2>At risk</h2><p class="key-status">${d.atRisk.length || ''}</p></div><p class="panel-text">Failed twice in a row, dropped 20 points or more, or average below the pass mark, and not passed yet.</p>${risk}</section>
      <section class="panel"><div class="panel-head"><h2>Score spread</h2><p class="key-status">Best score per promoter and exam</p></div>${bars}</section>
      <section class="panel dash-wide"><div class="panel-head"><h2>Skills by division</h2></div>${skills}</section>
    </div>`;
}

const passRateBar = (p) => `<span class="result ${p >= 70 ? 'MATCHED' : p >= 40 ? 'PARTIALLY_MATCHED' : 'NOT_MATCHED'}">${pctText(p)}</span>`;

/** A coloured dot and a word, for the dashboard. */
function dotStatus(s) {
  if (s.status === 'done') return s.passed ? '<span class="st st-done">Passed</span>' : '<span class="st st-bad">Not passed</span>';
  if (s.status === 'needs_review') return '<a class="st st-warn" href="#review">Needs review</a>';
  if (s.status === 'grading') return '<span class="st st-progress">Being marked</span>';
  return '<span class="st st-new">Not sent yet</span>';
}

function statusBadge(s) {
  if (s.status === 'done') return `<span class="result ${s.passed ? 'MATCHED' : 'NOT_MATCHED'}"><b>${pctText(s.percent)}</b> ${s.passed ? 'Passed' : 'Not passed'}</span>`;
  if (s.status === 'needs_review') return '<span class="result needs">Needs review</span>';
  if (s.status === 'grading') return '<span class="result checking">Being marked…</span>';
  return '<span class="result busy">Not sent yet</span>';
}

// ---------- exams and attempts ----------
let subSearchTimer = null;
$('sub-search').oninput = () => {
  clearTimeout(subSearchTimer);
  subSearchTimer = setTimeout(loadSubmissions, 300);
};
$('sub-test').onchange = $('sub-division').onchange = $('sub-status').onchange = () => loadSubmissions();

async function showTests() {
  const el = $('tests');
  try {
    await loadTestOptions();
  } catch (e) {
    el.innerHTML = `<p class="empty">Could not load the exams: ${esc(e.message)}</p>`;
    return;
  }
  const active = testList.filter((t) => t.active).length;
  $('tests-summary').textContent = testList.length ? `${testList.length} exam${testList.length === 1 ? '' : 's'}, ${active} open to brand promoters` : '';
  el.innerHTML = testList.length
    ? `<table><thead><tr><th>Exam</th><th>Questions</th><th class="num">Pass mark</th><th class="num">Attempts</th><th>State</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${testList
        .map((t) => {
          const parts = Object.entries(t.types).filter(([, n]) => n).map(([k, n]) => `${n} ${T_TYPES[k].toLowerCase()}`).join(', ');
          return `<tr><td class="cell-main"><a class="row-title" href="#tests/${esc(t.id)}">${esc(t.title)}</a><span class="excerpt">${t.courseFinal ? `<b>Course exam</b>${t.courseTitle ? `, ${esc(t.courseTitle)}` : ''}` : t.lessonId ? `<b>${t.lessonTitle ? `Lesson test: ${esc(t.lessonTitle)}` : 'Its lesson was deleted'}</b>${t.courseTitle ? `, ${esc(t.courseTitle)}` : ''}` : esc(t.description || '')}</span></td>
            <td data-l="Questions">${t.questionCount ? `${t.questionCount} <span class="muted">(${parts})</span>` : '<span class="muted">None yet</span>'}</td>
            <td class="num" data-l="Pass mark">${t.passMark}%</td><td class="num" data-l="Attempts">${t.attempts}</td>
            <td><span class="state ${t.active ? 'on' : ''}">${t.active ? 'Open' : 'Closed'}</span></td>
            <td class="cell-actions"><a class="link" href="#tests/${esc(t.id)}">Edit</a></td></tr>`;
        })
        .join('')}</tbody></table>`
    : '<p class="empty"><b>No exams yet.</b><br />Make one with multiple-choice, written and video questions.<br /><a class="btn btn-ink" href="#tests/new">New exam</a></p>';
  loadSubmissions();
}

async function loadSubmissions() {
  const el = $('submissions');
  const q = new URLSearchParams({ testId: $('sub-test').value, division: $('sub-division').value, status: $('sub-status').value, search: $('sub-search').value.trim() });
  try {
    const list = await api(`${T_API}/test-submissions?${q}`);
    el.innerHTML = list.length
      ? `<table><thead><tr><th>Brand promoter</th><th>Exam</th><th>Result</th><th>When</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${list
          .map((s) => `<tr><td class="cell-main"><a class="row-title" href="#submissions/${esc(s.id)}">${esc(s.bpName)}</a><span class="excerpt">${esc(s.district)}, ${esc(s.division)}</span></td>
            <td data-l="Exam">${esc(s.testTitle)} <span class="muted">(attempt ${s.attemptNo})</span></td><td data-l="Result">${statusBadge(s)}</td>
            <td class="num" data-l="When">${fmtDate(s.submittedAt || s.createdAt)}</td><td class="cell-actions"><a class="link" href="#submissions/${esc(s.id)}">Open</a></td></tr>`)
          .join('')}</tbody></table>`
      : '<p class="empty slim">No attempts found.</p>';
  } catch (e) {
    el.innerHTML = `<p class="empty">Could not load the attempts: ${esc(e.message)}</p>`;
  }
}

// ---------- exam editor ----------
async function openTest(id) {
  const el = $('test-editor');
  testDirty = false;
  if (id === 'new') {
    // #tests/new, #tests/new/<course>/<lesson> for a lesson's test, #tests/new/<course>/final for the course exam
    const [, , courseId, part] = location.hash.slice(1).split('/');
    const courseFinal = !!courseId && part === 'final';
    editingTest = { title: '', description: '', active: false, passMark: 60, maxAttempts: 3, showResults: 'full', questions: [], courseId, lessonId: courseFinal ? undefined : part, courseFinal };
  } else {
    el.innerHTML = '<p class="empty">Loading…</p>';
    try {
      editingTest = await api(`${T_API}/tests/${encodeURIComponent(id)}`);
    } catch (e) {
      el.innerHTML = `<p class="empty">Could not load the exam: ${esc(e.message)}</p>`;
      return;
    }
  }
  tLesson = null;
  tReviewerDefault = 'ai';
  if (editingTest.lessonId || editingTest.courseFinal) {
    const course = editingTest.courseId && (await api(`${T_API}/courses/${encodeURIComponent(editingTest.courseId)}`).catch(() => null));
    tLesson = { course: course?.title, title: editingTest.courseFinal ? undefined : course?.lessons.find((l) => l.id === editingTest.lessonId)?.title };
    if (!editingTest.id && tLesson.title) editingTest.title = `Test: ${tLesson.title}`.slice(0, 200);
    if (!editingTest.id && editingTest.courseFinal && tLesson.course) editingTest.title = `Course exam: ${tLesson.course}`.slice(0, 200);
  }
  const inCourse = (editingTest.lessonId || editingTest.courseFinal) && tLesson?.course;
  $('test-back').href = inCourse ? `#courses/${editingTest.courseId}` : '#tests';
  $('test-back-text').textContent = inCourse ? 'Back to the course' : 'All exams';
  renderTestEditor();
}

function setTestDirty(on = true) {
  testDirty = on;
  $('test-savebar')?.classList.toggle('show', on);
}

function readTestEditor() {
  const t = editingTest;
  t.title = $('te-title').value;
  t.description = $('te-description').value;
  t.active = $('te-active').checked;
  t.passMark = Number($('te-pass').value);
  t.maxAttempts = Number($('te-attempts').value);
  t.showResults = $('te-show').value;
  t.studyText = $('te-study').value;
  t.questions.forEach((q, i) => {
    const v = (name) => $(`tq-${i}-${name}`)?.value ?? '';
    const lines = (name) => v(name).split('\n').map((x) => x.trim()).filter(Boolean);
    q.prompt = v('prompt');
    q.marks = Number(v('marks'));
    if (q.type === 'mcq') {
      q.options = q.options.map((_, n) => v(`opt-${n}`));
      const checked = document.querySelector(`input[name="tq-${i}-correct"]:checked`);
      q.correct = checked ? Number(checked.value) : undefined;
    } else {
      q.review = v('review') || 'ai';
      q.keyPoints = lines('points');
      if (q.type === 'written') q.modelAnswer = v('model');
      else {
        const ticked = ['posture', 'voice', 'script'].filter((c) => $(`tq-${i}-chk-${c}`)?.checked);
        const old = q;
        const markOf = (c) => ($(`tq-${i}-cm-${c}`) ? Number(v('cm-' + c)) : old.checkMarks?.[c] ?? (old.videoCheck === c ? old.marks : 5));
        delete q.checkMarks;
        q.videoCheck = ticked.length === 1 ? ticked[0] : undefined;
        if (ticked.length === 1) q.marks = markOf(ticked[0]);
        if (ticked.length > 1) {
          q.checkMarks = Object.fromEntries(ticked.map((c) => [c, markOf(c)]));
          q.marks = ticked.reduce((n, c) => n + q.checkMarks[c], 0);
        }
        q.referenceScript = v('script');
        q.showScript = !!$(`tq-${i}-show`)?.checked;
        // Posture and voice questions have no word lists; what was typed before is kept
        if ($(`tq-${i}-keywords`)) {
          q.keywords = v('keywords').split(',').map((x) => x.trim()).filter(Boolean);
          q.bannedWords = v('banned').split(',').map((x) => x.trim()).filter(Boolean);
        }
      }
    }
  });
}

/** Changes the question list and redraws, keeping what was typed. */
function changeTest(fn) {
  readTestEditor();
  fn(editingTest.questions);
  renderTestEditor();
  setTestDirty();
}

window.tAddQuestion = (type) =>
  changeTest((qs) => {
    qs.push(type === 'mcq' ? { id: tId(), type, prompt: '', marks: 1, options: ['', ''], correct: 0 } : { id: tId(), type, prompt: '', marks: 10, review: tReviewer() === 'manual' ? 'manual' : 'ai', keyPoints: [], ...(type === 'video' ? { videoCheck: 'script', referenceScript: '', showScript: true, keywords: [], bannedWords: [] } : { modelAnswer: '' }) });
    setTimeout(() => $(`tq-${qs.length - 1}-prompt`)?.focus(), 0);
  });
/** Who marks the exam: 'ai', 'manual', or 'mixed' when the questions differ. */
let tReviewerDefault = 'ai';
function tReviewer() {
  const all = new Set(editingTest.questions.filter((q) => q.type !== 'mcq').map((q) => q.review || 'ai'));
  return all.size > 1 ? 'mixed' : all.size ? [...all][0] : tReviewerDefault;
}
window.tSetReviewer = (value) => {
  tReviewerDefault = value;
  changeTest((qs) => qs.forEach((q) => q.type !== 'mcq' && (q.review = value)));
};

/** Puts the text of a file in the script box of one video question. */
window.tReadScript = async (input, i) => {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) return toast('The file is too big. The limit is 15 MB.', true);
  if ($(`tq-${i}-script`).value.trim() && !(await confirmAction('Replace the script?', 'The text in the box is replaced with the text of this file.', 'Replace'))) return;
  const id = editingTest.questions[i].id;
  const status = $(`tq-${i}-script-status`);
  status.textContent = 'Reading the file…';
  const form = new FormData();
  form.append('file', file);
  try {
    const res = await fetch(`${T_API}/tests/read-script`, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    if (res.status === 401) showLogin();
    if (!res.ok) throw new Error(res.status === 413 ? 'The file is too big. The limit is 15 MB.' : errorText(data, res.statusText));
    // Questions can be moved or removed while the file is read
    const at = editingTest.questions.findIndex((q) => q.id === id);
    if (at < 0 || !$(`tq-${at}-script`)) return;
    $(`tq-${at}-script`).value = data.text;
    $(`tq-${at}-script-status`).textContent = data.byAi ? 'The AI read this from the PDF. Check it before you save.' : 'Script added. Check it, then save.';
    setTestDirty();
  } catch (e) {
    status.textContent = '';
    toast(e.message, true);
  }
};

/** Another kind of video question or reviewer: draw the fields that go with it. */
window.tRedraw = () => changeTest(() => undefined);
/** Keeps the question's marks box equal to the marks of its checks. */
window.tSumChecks = (i) => {
  const sum = ['posture', 'voice', 'script'].reduce((n, c) => n + (Number($(`tq-${i}-cm-${c}`)?.value) || 0), 0);
  if (sum) $(`tq-${i}-marks`).value = sum;
  setTestDirty();
};
window.tMoveQuestion = (i, d) => changeTest((qs) => qs.splice(i + d, 0, qs.splice(i, 1)[0]));
window.tRemoveQuestion = (i) => changeTest((qs) => qs.splice(i, 1));
window.tAddOption = (i) => changeTest((qs) => qs[i].options.push(''));
window.tRemoveOption = (i, n) =>
  changeTest((qs) => {
    const q = qs[i];
    q.options.splice(n, 1);
    if (q.correct === n) q.correct = 0;
    else if (q.correct > n) q.correct--;
  });

function questionEditor(q, i, count) {
  const id = (name) => `tq-${i}-${name}`;
  const ta = (name, label, value, rows, help = '', placeholder = '') =>
    `<div class="field"><label for="${id(name)}">${label}</label><textarea id="${id(name)}" rows="${rows}" placeholder="${esc(placeholder)}">${esc(value || '')}</textarea>${help ? `<p class="field-help">${help}</p>` : ''}</div>`;
  let extra = '';
  const manual = q.review === 'manual';
  const choice = (name, label, options, value) =>
    `<div class="field"><label for="${id(name)}">${label}</label><select id="${id(name)}" onchange="tRedraw()">${options.map(([v, l]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
  const review = choice('review', 'Who marks it', [['ai', 'AI reviewer'], ['manual', 'Manual reviewer (a trainer)']], manual ? 'manual' : 'ai');
  const manualHelp = manual ? '<p class="field-help">Answers go to the Review page. The result is ready after a trainer sets the marks.</p>' : '';
  if (q.type === 'mcq') {
    extra = `<fieldset class="options"><legend>Options (pick the correct one)</legend>${q.options
      .map((o, n) => `<div class="option-edit"><input type="radio" name="${id('correct')}" value="${n}" ${q.correct === n ? 'checked' : ''} aria-label="Option ${n + 1} is correct" /><input id="${id(`opt-${n}`)}" value="${esc(o)}" placeholder="Option ${n + 1}" maxlength="500" />${q.options.length > 2 ? `<button type="button" class="link link-danger" onclick="tRemoveOption(${i}, ${n})">Remove</button>` : ''}</div>`)
      .join('')}${q.options.length < 8 ? `<button type="button" class="link" onclick="tAddOption(${i})">+ Add option</button>` : ''}</fieldset>`;
  } else if (q.type === 'written') {
    extra =
      `<div class="tx-row">${review}</div>${manualHelp}` +
      ta('model', 'Model answer (never shown to brand promoters)', q.modelAnswer, 4, manual ? 'The trainer sees this next to the answer.' : 'The AI compares the answer with this.') +
      ta('points', 'Key points the answer must cover', (q.keyPoints || []).join('\n'), 3, 'One per line.');
  } else {
    const checks = tChecksOf(q);
    const markOf = (c) => q.checkMarks?.[c] ?? (checks.length === 1 && checks[0] === c ? q.marks : 5);
    const head = `<fieldset class="tx-check-pick"><legend>What is checked: tick one, two or all three</legend>
      ${['posture', 'voice', 'script']
        .map((c) => `<div class="tx-check-row"><label class="check"><input type="checkbox" id="${id('chk-' + c)}" ${checks.includes(c) ? 'checked' : ''} onchange="tRedraw()" /><span><b>${T_CHECKS[c].label}</b><small class="muted">${T_CHECKS[c].help}</small></span></label>${checks.includes(c) ? `<div class="field tx-check-marks"><label for="${id('cm-' + c)}">Marks</label><input id="${id('cm-' + c)}" type="number" min="1" max="100" value="${markOf(c)}" oninput="tSumChecks(${i})" /></div>` : ''}</div>`)
        .join('')}
      <p class="field-help">${checks.length > 1 ? 'Each check is marked on its own. The question is worth the marks of the checks added together.' : checks.length ? '' : `Nothing ticked: everything is checked together. ${T_CHECKS[''].help}`}</p></fieldset>
      <div class="tx-row">${review}</div>${manualHelp}`;
    const check = checks.length === 1 ? checks[0] : '';
    const picture = checks.length > 0 && !checks.includes('script');
    const script = `<div class="field q-script">
      <div class="label-row"><label for="${id('script')}">Script</label><label class="file-btn btn">${icon('plus')}Upload a file<input type="file" accept=".pdf,.docx,.txt,.md" onchange="tReadScript(this, ${i})" /></label></div>
      <textarea id="${id('script')}" rows="6" maxlength="20000" placeholder="Write the script here, or upload a PDF, Word or text file">${esc(q.referenceScript || '')}</textarea>
      <p class="field-help" id="${id('script-status')}" role="status"></p>
      <label class="check"><input type="checkbox" id="${id('show')}" ${q.showScript ? 'checked' : ''} /> Brand promoters can read this script while they answer</label>
      <p class="field-help">${picture ? `Optional. This question is marked on ${tChecksLabel(q)} only, so the script does not change the marks.` : `${manual ? 'The reviewer' : 'The AI'} compares what is said with this script.${checks.includes('script') ? ' Leave it empty to use the reference script above.' : ''}`}</p></div>`;
    if (picture) {
      extra = head + script + ta('points', `What to look for (optional)`, (q.keyPoints || []).join('\n'), 3, 'One per line. The reviewer checks each one.', checks.includes('posture') ? 'Stands straight\nSmiles at the customer' : 'Sounds confident\nGreets warmly');
    } else extra =
      head +
      script +
      ta('points', 'Key points that must be said', (q.keyPoints || []).join('\n'), 3, 'One per line.') +
      `<div class="tx-row"><div class="field"><label for="${id('keywords')}">Brand words to use</label><input id="${id('keywords')}" value="${esc((q.keywords || []).join(', '))}" placeholder="Comma separated" /></div>
       <div class="field"><label for="${id('banned')}">Words that must not be said</label><input id="${id('banned')}" value="${esc((q.bannedWords || []).join(', '))}" placeholder="Comma separated" /></div></div>`;
  }
  return `<li class="edit-item">
    <div class="edit-head"><b>${i + 1}. ${T_TYPES[q.type]}${q.aiDraft ? ' <span class="badge tx-ai">AI draft: check before saving</span>' : ''}</b><span>
      <button type="button" class="link" onclick="tMoveQuestion(${i}, -1)" ${i === 0 ? 'disabled' : ''}>Up</button>
      <button type="button" class="link" onclick="tMoveQuestion(${i}, 1)" ${i === count - 1 ? 'disabled' : ''}>Down</button>
      <button type="button" class="link link-danger" onclick="tRemoveQuestion(${i})">Remove</button></span></div>
    <div class="tx-row tx-row-q">${ta('prompt', 'Question', q.prompt, 2, '', q.type === 'video' ? 'For example: A customer asks why they should pick our phone. Answer them in 1 to 2 minutes.' : '')}
      <div class="field tx-marks"><label for="${id('marks')}">Marks</label><input id="${id('marks')}" type="number" min="1" max="100" value="${q.marks}" ${q.type === 'video' && tChecksOf(q).length ? 'readonly title="The marks of the checks added together"' : ''} /></div></div>
    ${extra}
  </li>`;
}

function renderTestEditor() {
  const t = editingTest;
  const total = t.questions.reduce((n, q) => n + (Number(q.marks) || 0), 0);
  $('test-editor').innerHTML = `
    <div class="view-head"><div><h1>${t.id ? esc(t.title || 'Exam') : t.courseFinal ? 'New course exam' : t.lessonId ? 'New lesson test' : 'New exam'}</h1><p class="view-sub">${t.courseFinal ? `Course exam${tLesson?.course ? ` of ${esc(tLesson.course)}` : ''}, ` : ''}${t.lessonId ? `${tLesson?.title ? `Lesson: ${esc(tLesson.title)}` : 'Its lesson was deleted'}${tLesson?.course ? ` (${esc(tLesson.course)})` : ''}, ` : ''}${t.questions.length} question${t.questions.length === 1 ? '' : 's'}, ${total} marks</p></div>
      ${t.id ? `<a class="btn" href="#tests" onclick="filterAttempts('${esc(t.id)}')">See attempts</a>` : ''}</div>
    <form id="test-form" novalidate>
      <section class="panel">
        <div class="panel-head"><h2>About the exam</h2></div>
        <div class="field"><label for="te-title">Title</label><input id="te-title" maxlength="200" value="${esc(t.title)}" required /></div>
        <div class="field"><label for="te-description">What brand promoters see before they start</label><textarea id="te-description" rows="3" maxlength="5000">${esc(t.description)}</textarea></div>
        <div class="ce-row">
          <div class="field"><label for="te-pass">Pass mark (%)</label><input id="te-pass" type="number" min="0" max="100" value="${t.passMark}" /></div>
          <div class="field"><label for="te-attempts">Attempts allowed</label><input id="te-attempts" type="number" min="0" max="100" value="${t.maxAttempts}" /><p class="field-help">0 = no limit</p></div>
          <div class="field tx-show"><label for="te-show">After marking, brand promoters see</label><select id="te-show">
            <option value="full" ${t.showResults === 'full' ? 'selected' : ''}>Score and feedback per question</option>
            <option value="score" ${t.showResults === 'score' ? 'selected' : ''}>Only the score</option>
            <option value="none" ${t.showResults === 'none' ? 'selected' : ''}>Nothing (only "received")</option></select></div>
        </div>
        <label class="check"><input type="checkbox" id="te-active" ${t.active ? 'checked' : ''} /> Open: brand promoters can take this exam</label>
        <p class="field-help">Changing questions does not change attempts already started.</p>
      </section>
      ${studyPanelHtml(t)}
      <section class="panel">
        <div class="panel-head"><h2>Questions</h2></div>
        <div class="field tx-reviewer"><label for="te-reviewer">Who marks this exam</label><select id="te-reviewer" onchange="tSetReviewer(this.value)">
          ${[['ai', 'AI reviewer'], ['manual', 'Manual reviewer (a trainer)'], ...(tReviewer() === 'mixed' ? [['mixed', 'Mixed: chosen per question']] : [])].map(([v, l]) => `<option value="${v}" ${v === tReviewer() ? 'selected' : ''} ${v === 'mixed' ? 'disabled' : ''}>${l}</option>`).join('')}</select>
          <p class="field-help">Sets every written and video question. You can still change one question below. Multiple choice is always marked by itself.</p></div>
        ${t.questions.length ? `<ol class="edit-list">${t.questions.map((q, i) => questionEditor(q, i, t.questions.length)).join('')}</ol>` : '<p class="empty slim">No questions yet.</p>'}
        <div class="tx-add"><span>Add a question:</span>
          <button type="button" class="btn" onclick="tAddQuestion('mcq')">${icon('plus')}Multiple choice (MCQ)</button>
          <button type="button" class="btn" onclick="tAddQuestion('written')">${icon('plus')}Written (CQ)</button>
          <button type="button" class="btn" onclick="tAddQuestion('video')">${icon('plus')}Video</button></div>
        ${genPanelHtml()}
      </section>
      ${t.id ? `<section class="panel danger-zone"><div class="panel-head"><h2>Delete exam</h2></div><p class="panel-text">Deletes the exam with all its attempts, answers and videos.</p><div><button type="button" class="btn btn-danger" onclick="deleteTest()">Delete exam</button></div></section>` : ''}
      <div id="test-savebar" class="savebar ${testDirty || !t.id ? 'show' : ''}"><span>${t.id ? 'Unsaved changes' : 'New exam'}</span><span id="test-save-error" class="savebar-error"></span><button class="btn btn-mark" id="btn-save-test">Save exam</button></div>
    </form>`;
  $('test-form').oninput = (e) => !e.target.closest('#tx-gen') && setTestDirty();
  $('gen-file').onchange = () => ($('gen-error').textContent = '');
  // Enter in a generator field must not save the exam
  $('tx-gen').onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault();
  };
  $('test-form').onsubmit = saveTest;
}

// ---------- reference script for brand promoters ----------
function studyPanelHtml(t) {
  return `<section class="panel" id="te-study-panel">
    <div class="panel-head"><h2>Reference script</h2><label class="file-btn btn">${icon('plus')}Upload a file<input type="file" id="te-study-file" accept=".pdf,.docx,.txt,.md" onchange="tUploadStudy(this)" /></label></div>
    <p class="panel-text">Brand promoters can read this before and during the test. Type it, or upload it: text from a Word or text file is put in the box, a PDF is shown as a file to open.</p>
    ${t.studyFile ? `<p class="study-file"><a href="${T_API}/tests/${esc(t.id)}/script-file" target="_blank" rel="noopener">${esc(t.studyFile.name)}</a> <button type="button" class="link link-danger" onclick="tRemoveStudy()">Remove</button></p>` : ''}
    <div class="field"><label for="te-study">Script (optional)</label><textarea id="te-study" rows="6" maxlength="50000">${esc(t.studyText || '')}</textarea></div>
  </section>`;
}

/** The test must exist before a file can be put on it, so it is saved first. */
async function tSaveFirst() {
  readTestEditor();
  if (!editingTest.id && !editingTest.title.trim()) {
    toast('Give the test a title first.', true);
    $('te-title').focus();
    return false;
  }
  return !testDirty && editingTest.id ? true : saveTest();
}

window.tUploadStudy = async (input) => {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) return toast('The file is too big. The limit is 15 MB.', true);
  if (editingTest.studyText?.trim() && !/\.pdf$/i.test(file.name) && !(await confirmAction('Replace the script?', 'The text in the box is replaced with the text of this file.', 'Replace'))) return void (input.value = '');
  if (!(await tSaveFirst())) return;
  const form = new FormData();
  form.append('file', file);
  try {
    const res = await fetch(`${T_API}/tests/${editingTest.id}/script-file`, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    if (res.status === 401) showLogin();
    if (!res.ok) throw new Error(res.status === 413 ? 'The file is too big. The limit is 15 MB.' : errorText(data, res.statusText));
    editingTest = data;
    renderTestEditor();
    toast('Script added');
  } catch (e) {
    toast(e.message, true);
  }
};

window.tRemoveStudy = async () => {
  if (!(await confirmAction('Remove this file?', 'Brand promoters can no longer open it.', 'Remove'))) return;
  if (!(await tSaveFirst())) return;
  try {
    editingTest = await api(`${T_API}/tests/${editingTest.id}/script-file`, { method: 'DELETE' });
    renderTestEditor();
    toast('File removed');
  } catch (e) {
    toast(e.message, true);
  }
};

// ---------- AI questions from a file ----------
/** Settings kept between redraws of the editor (the chosen file is not: it is used once). */
const tGen = { mcq: 5, written: 2, video: 1, language: 'auto', focus: '' };

function genPanelHtml() {
  const n = (k, label) => `<div class="field"><label for="gen-${k}">${label}</label><input id="gen-${k}" type="number" min="0" max="20" value="${tGen[k]}" /></div>`;
  return `<div class="tx-gen" id="tx-gen">
    <h3>Make questions from a file</h3>
    <p class="field-help">Upload training material (PDF, Word .docx or text, up to 15 MB). The AI drafts questions from it and adds them below. Nothing is saved until you check them and press Save exam.</p>
    <div class="field"><label for="gen-file">File</label><input id="gen-file" type="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" /></div>
    <div class="ce-row">${n('mcq', 'Multiple choice')}${n('written', 'Written')}${n('video', 'Video')}
      <div class="field"><label for="gen-language">Language</label><select id="gen-language">
        <option value="auto" ${tGen.language === 'auto' ? 'selected' : ''}>Same as the file</option>
        <option value="en" ${tGen.language === 'en' ? 'selected' : ''}>English</option>
        <option value="bn" ${tGen.language === 'bn' ? 'selected' : ''}>Bangla</option></select></div></div>
    <div class="field"><label for="gen-focus">Extra instructions (optional)</label><input id="gen-focus" maxlength="1000" value="${esc(tGen.focus)}" placeholder="For example: focus on the cashback offer and how to sign up" /></div>
    <div class="tx-gen-go"><button type="button" class="btn btn-mark" id="btn-gen" onclick="tGenerate()">Make questions</button><span id="gen-status" role="status" aria-live="polite"></span></div>
    <p id="gen-error" class="field-error" role="alert"></p>
  </div>`;
}

window.tGenerate = async () => {
  const file = $('gen-file').files[0];
  ['mcq', 'written', 'video'].forEach((k) => (tGen[k] = Number($(`gen-${k}`).value) || 0));
  tGen.language = $('gen-language').value;
  tGen.focus = $('gen-focus').value.trim();
  $('gen-error').textContent = '';
  if (!file) return ($('gen-error').textContent = 'Choose a file first.');
  if (file.size > 15 * 1024 * 1024) return ($('gen-error').textContent = 'The file is too big. The limit is 15 MB.');
  const room = 50 - editingTest.questions.length;
  const want = tGen.mcq + tGen.written + tGen.video;
  if (!want) return ($('gen-error').textContent = 'Choose how many questions to make.');
  if (want > room) return ($('gen-error').textContent = `An exam can have at most 50 questions. There is room for ${room} more.`);

  const form = new FormData();
  form.append('file', file);
  for (const k of ['mcq', 'written', 'video', 'language', 'focus']) form.append(k, String(tGen[k]));
  $('btn-gen').disabled = true;
  $('gen-status').textContent = 'Reading the file and writing questions. This can take up to a minute…';
  try {
    const res = await fetch(`${T_API}/tests/generate-questions`, { method: 'POST', body: form });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401) showLogin();
      throw new Error(res.status === 413 ? 'The file is too big. The limit is 15 MB.' : errorText(data, res.statusText));
    }
    readTestEditor();
    const first = editingTest.questions.length;
    const reviewer = tReviewer();
    editingTest.questions.push(...data.questions.map((q) => ({ ...q, id: tId(), aiDraft: true, ...(q.type !== 'mcq' && reviewer === 'manual' ? { review: 'manual' } : {}) })));
    renderTestEditor();
    setTestDirty();
    const made = data.questions.length;
    const note = [made < want ? `${want - made} could not be made` : '', data.cut ? 'the file was long, so only the first part was used' : ''].filter(Boolean).join('; ');
    toast(`Added ${made} question${made === 1 ? '' : 's'}${note ? ` (${note})` : ''}. Check them, then save the exam.`);
    document.querySelectorAll('.edit-item')[first]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    $('gen-error').textContent = e.message;
    $('gen-status').textContent = '';
  } finally {
    if ($('btn-gen')) $('btn-gen').disabled = false;
  }
};

/** Returns true when it was saved. */
async function saveTest(e) {
  e?.preventDefault();
  readTestEditor();
  $('test-save-error').textContent = '';
  $('btn-save-test').disabled = true;
  try {
    const t = editingTest.id ? await api(`${T_API}/tests/${editingTest.id}`, { method: 'PUT', body: editingTest }) : await api(`${T_API}/tests`, { method: 'POST', body: editingTest });
    const isNew = !editingTest.id;
    editingTest = t;
    testDirty = false;
    toast('Exam saved');
    testList = [];
    if (isNew) history.replaceState(null, '', `#tests/${t.id}`), (lastHash = location.hash);
    renderTestEditor();
    loadTestOptions().catch(() => undefined);
    return true;
  } catch (err) {
    $('test-save-error').textContent = err.message;
    return false;
  } finally {
    if ($('btn-save-test')) $('btn-save-test').disabled = false;
  }
}

window.deleteTest = async () => {
  const t = editingTest;
  if (!(await confirmAction('Delete this exam?', `"${t.title}" and every attempt, answer and video are deleted. This cannot be undone.`))) return;
  try {
    await api(`${T_API}/tests/${t.id}`, { method: 'DELETE' });
    testDirty = false;
    toast('Exam deleted');
    location.hash = '#tests';
  } catch (e) {
    toast(e.message, true);
  }
};

window.filterAttempts = (id) => setTimeout(() => {
  $('sub-test').value = id;
  loadSubmissions();
  $('submissions').scrollIntoView({ behavior: 'smooth' });
}, 300);

// ---------- one attempt: answers, AI marks, overrides ----------
async function openSubmission(id) {
  clearTimeout(submissionPoll);
  const el = $('submission');
  if (!el.dataset.id || el.dataset.id !== id) el.innerHTML = '<p class="empty">Loading…</p>';
  el.dataset.id = id;
  let s;
  try {
    s = await api(`${T_API}/test-submissions/${encodeURIComponent(id)}`);
  } catch (e) {
    el.innerHTML = `<p class="empty">Could not load the attempt: ${esc(e.message)}</p>`;
    return;
  }
  if (location.hash !== `#submissions/${id}`) return;
  // Keep what a trainer is typing in an override form
  const typing = el.querySelector('.ov-form:focus-within');
  if (typing) {
    submissionPoll = setTimeout(() => openSubmission(id), 4000);
    return;
  }
  const open = [...el.querySelectorAll('details[open]')].map((d) => d.dataset.key);
  el.innerHTML = submissionHtml(s);
  for (const k of open) el.querySelector(`details[data-key="${k}"]`)?.setAttribute('open', '');
  if (s.status === 'grading') submissionPoll = setTimeout(() => openSubmission(id), 4000);
}

function submissionHtml(s) {
  const result =
    s.status === 'done'
      ? `<div class="rp-result ${s.passed ? 'MATCHED' : 'NOT_MATCHED'}"><p class="rp-score"><b>${Math.round(s.percent)}</b><span>%</span></p>
         <div><p class="rp-verdict">${s.passed ? 'Passed' : 'Not passed'} <small>(pass mark ${s.passMark}%)</small></p><p class="rp-summary">${s.totalMarks} of ${s.maxMarks} marks</p></div>
         <div class="meter" aria-hidden="true"><i style="width:${Math.min(100, Number(s.percent) || 0)}%"></i></div></div>`
      : `<p class="status-line ${s.status === 'needs_review' ? 'warning' : ''}">${
          s.status === 'grading' ? 'The AI is marking the answers. This page updates by itself.' : s.status === 'needs_review' ? '<b>Needs review.</b> A trainer has to set the marks of the answers below.' : 'The brand promoter has not sent this exam yet.'
        } ${s.status !== 'in_progress' ? `<span class="muted">${s.totalMarks} of ${s.maxMarks} marks so far.</span>` : ''}</p>`;
  return `<div class="rp-head"><div><h2>${esc(s.bpName)}</h2><p class="rp-by">${esc(s.testTitle)}, attempt ${s.attemptNo}, ${esc(s.district)}, ${esc(s.division)}, ${s.submittedAt ? `sent ${fmtDate(s.submittedAt)}` : `started ${fmtDate(s.createdAt)}`}</p></div>
      <div class="rp-actions">${s.status === 'done' ? '<button class="btn" onclick="window.print()">Print or save as PDF</button>' : ''}<button class="btn btn-danger" onclick="deleteSubmission('${esc(s.id)}')">Delete attempt</button></div></div>
    ${result}
    <ol class="ans-list">${s.answers.map((x, i) => answerHtml(x.question, x.answer, i)).join('')}</ol>`;
}

/** What the camera saw while the BP recorded: a warning when no face or two faces were seen. */
function cameraHtml(c) {
  if (!c) return '';
  if (c.uploaded) return '<p class="tx-cam tx-cam-info">Uploaded as a file, not recorded on the exam page, so the camera was not checked.</p>';
  const s = (n) => `${n} second${n === 1 ? '' : 's'}`;
  const warn = [];
  if (c.faceChecked === false) warn.push('The face check could not run on this phone');
  else {
    if (c.noFaceSec >= 2) warn.push(`No face for ${s(c.noFaceSec)}`);
    if (c.twoFacesSec >= 1) warn.push(`Two or more faces for ${s(c.twoFacesSec)}`);
  }
  const info = [];
  if (c.darkSec >= 2) info.push(`too dark for ${s(c.darkSec)}`);
  if (c.noisySec >= 2) info.push(`noisy for ${s(c.noisySec)}`);
  const of = ` of ${s(c.seconds)} recorded.`;
  if (warn.length) return `<p class="tx-cam" role="note"><b>Camera warning:</b> ${esc(warn.join('. '))}${of}${info.length ? ' Also ' + esc(info.join(', ')) + '.' : ''}</p>`;
  if (info.length) return `<p class="tx-cam tx-cam-info">Camera: face seen the whole time. ${esc(info.join(', '))[0].toUpperCase() + esc(info.join(', ')).slice(1)}${of}</p>`;
  return '';
}

function answerHtml(q, a, i) {
  if (!a) return '';
  const awarded = a.override ? a.override.marks : a.marks;
  const mark = awarded === undefined || awarded === null ? '–' : Math.round(awarded * 100) / 100;
  const status = a.status === 'queued' && a.queue ? `Waiting for the AI, ${a.queue} ahead` : A_STATUS[a.status] || a.status;
  let body = '';
  if (q.type === 'mcq') {
    body = `<ul class="mcq-review">${q.options
      .map((o, n) => `<li class="${n === q.correct ? 'right' : ''} ${n === a.choice ? 'chosen' : ''}">${n === q.correct ? '✓' : n === a.choice ? '✗' : '·'} ${esc(o)}${n === a.choice ? ' <small>(chosen)</small>' : ''}</li>`)
      .join('')}</ul>${a.choice === undefined || a.choice === null ? '<p class="muted">Not answered.</p>' : ''}`;
  } else if (q.type === 'written') {
    body = a.text ? `<blockquote class="ans-text">${esc(a.text)}</blockquote>` : '<p class="muted">Not answered.</p>';
  } else if (a.video) {
    body = `<div class="ans-media"><video controls preload="metadata" src="${T_API}/test-answers/${esc(a.id)}/video"></video>
      ${a.evaluation?.frames?.length ? `<div class="frames">${a.evaluation.frames.map((f) => `<figure><img src="${T_API}/test-answers/${esc(a.id)}/frames/${Number(f.n)}" alt="Frame at ${fmtTime(f.atSec)}" loading="lazy" /><figcaption>${fmtTime(f.atSec)}</figcaption></figure>`).join('')}</div>` : ''}</div>
      ${cameraHtml(a.camera)}
      ${a.transcript ? `<details data-key="tr-${esc(a.id)}"><summary>Transcript</summary><p class="exam-transcript">${esc(a.transcript)}</p></details>` : ''}`;
  } else body = '<p class="muted">No video was sent.</p>';
  return `<li class="ans">
    <div class="ans-head"><div><p class="tx-type">${i + 1}. ${T_TYPES[q.type]}${tChecksOf(q).length ? `: ${tChecksLabel(q)}` : ''}${q.review === 'manual' ? ', Manual review' : ''}, <span class="ans-status ${esc(a.status)}">${esc(status)}</span></p><h3>${esc(q.prompt)}</h3></div>
      <p class="ans-mark"><b>${mark}</b>/${q.marks}${a.override ? '<small>changed by a trainer</small>' : ''}</p></div>
    ${a.error ? `<div class="error">${esc(a.error)}</div>` : ''}
    ${body}
    ${a.evaluation ? evaluationHtml(q, a.evaluation, a.marks) : q.review === 'manual' ? guideHtml(q) : ''}
    ${q.type !== 'mcq' || a.status === 'done' ? overrideHtml(q, a) : ''}
  </li>`;
}

/** For a trainer who marks by hand: what a good answer is. */
function guideHtml(q) {
  const text = q.modelAnswer || q.referenceScript;
  return text || q.keyPoints?.length
    ? `<div class="ans-guide">${text ? `<h4>${q.type === 'written' ? 'Model answer' : 'Script to compare with'}</h4><p>${esc(text)}</p>` : ''}${q.keyPoints?.length ? `<h4>${tChecksOf(q).length && !tChecksOf(q).includes('script') ? 'What to look for' : 'Key points'}</h4><ul>${q.keyPoints.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}</div>`
    : '';
}

/** A question with several checks: the score and marks of each. */
function checkScoresHtml(q, e) {
  if (!e.checkScores || !q.checkMarks) return '';
  return `<ul class="tx-check-scores">${tChecksOf(q)
    .map((c) => `<li><b>${T_CHECKS[c].label}</b> ${e.checkScores[c] ?? '–'}% <span class="muted">= ${Math.round(((e.checkScores[c] ?? 0) * q.checkMarks[c]) / 10) / 10}/${q.checkMarks[c]} marks</span></li>`)
    .join('')}</ul>`;
}

function evaluationHtml(q, e, aiMarks) {
  const m = e.metrics;
  const skills = e.skills
    ? `<dl class="tx-skills">${Object.entries(T_SKILLS)
        .filter(([k]) => typeof e.skills[k] === 'number')
        .map(([k, label]) => `<div><dt>${label}</dt><dd><span class="mini"><i style="width:${e.skills[k]}%"></i></span><b>${e.skills[k]}</b></dd>${e.notes?.[k] ? `<p class="muted small">${esc(e.notes[k])}</p>` : ''}</div>`)
        .join('')}</dl>`
    : '';
  const metrics = m
    ? `<dl class="rp-stats tx-metrics">
        <div><dt>Words</dt><dd>${m.words}</dd></div>
        ${m.wordsPerMinute ? `<div><dt>Words / minute</dt><dd>${m.wordsPerMinute}</dd></div>` : ''}
        <div><dt>Filler words</dt><dd>${m.fillerCount}${m.fillers?.length ? ` <small class="muted">${esc(m.fillers.join(', '))}</small>` : ''}</dd></div>
        ${m.longPauses !== undefined ? `<div><dt>Pauses ≥ 2 s</dt><dd>${m.longPauses}</dd></div>` : ''}
        ${m.talkRatio !== undefined && m.talkRatio !== null ? `<div><dt>Talking time</dt><dd>${Math.round(m.talkRatio * 100)}%</dd></div>` : ''}
      </dl>`
    : '';
  const kw = m?.keywordHits?.length ? `<p class="small"><b>Brand words:</b> ${m.keywordHits.map((k) => `<span class="${k.said ? 'kw-all' : 'kw-some'}">${k.said ? '✓' : '✗'} ${esc(k.keyword)}</span>`).join(', ')}</p>` : '';
  const banned = m?.bannedFound?.length ? `<p class="small kw-some"><b>Banned words said:</b> ${esc(m.bannedFound.join(', '))}</p>` : '';
  const points = e.keyPoints?.length
    ? `<ul class="kw-list kw-list-col">${e.keyPoints.map((p) => `<li class="${p.covered ? 'yes' : 'no'}"><span class="kw-mark" aria-hidden="true">${p.covered ? '✓' : '✗'}</span><span><b>${esc(p.point)}</b>${p.note ? ` <small>${esc(p.note)}</small>` : ''}</span></li>`).join('')}</ul>`
    : '';
  const wrong = e.wrongClaims?.length ? `<div class="warning"><b>Wrong or risky claims:</b><ul>${e.wrongClaims.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '';
  const present = e.presentation
    ? `<p class="small">${Object.entries(T_PRESENT).map(([k, l]) => `${l} <span class="rating ${esc(e.presentation[k])}">${T_RATING[e.presentation[k]] || ''}</span>`).join(' ')}, Product shown: <b>${e.presentation.productVisible ? 'yes' : 'no'}</b></p>`
    : '';
  return `<div class="ans-eval">
    <p class="ans-ai">AI: <b>${e.percent}%</b>${aiMarks !== undefined && aiMarks !== null ? ` = ${aiMarks}/${q.marks} marks` : ''} <small class="muted">${esc(e.model)}, rubric ${esc(e.rubricVersion)}, ${fmtDate(e.generatedAt)}</small></p>
    ${checkScoresHtml(q, e)}${skills}${metrics}${kw}${banned}${present}${points}${wrong}
    <div class="ans-feedback"><div><h4>For the trainer</h4><p>${esc(e.adminFeedback)}</p></div><div><h4>Shown to the brand promoter</h4><p>${esc(e.studentFeedback)}</p></div></div>
    ${e.notes?.codeScores ? `<p class="muted small">${esc(e.notes.codeScores)}</p>` : ''}
  </div>`;
}

function overrideHtml(q, a) {
  const o = a.override;
  const manual = q.review === 'manual' && !a.evaluation; // no AI marks to compare with
  const who = (() => {
    try {
      return localStorage.getItem('sc_reviewer') || '';
    } catch {
      return '';
    }
  })();
  return `<details class="ov" data-key="ov-${esc(a.id)}" ${a.status === 'needs_review' && !o ? 'open' : ''}>
    <summary>${manual ? (o ? `Marked ${o.marks} by ${esc(o.by)} on ${fmtDate(o.at)}` : 'Set the marks') : o ? `Marks changed to ${o.marks} by ${esc(o.by)} on ${fmtDate(o.at)}` : 'Change the marks'}${q.type !== 'mcq' && a.status !== 'pending' && !manual ? ', Re-run' : ''}</summary>
    ${o?.reason ? `<p class="small">${q.review === 'manual' ? 'Comment' : 'Reason'}: ${esc(o.reason)}</p>` : ''}
    <form class="ov-form" onsubmit="saveOverride(event, '${esc(a.id)}')">
      <div class="field tx-marks"><label>Marks (0–${q.marks})</label><input name="marks" type="number" min="0" max="${q.marks}" step="0.5" value="${o ? o.marks : (a.marks ?? '')}" required /></div>
      <div class="field"><label>${q.review === 'manual' ? 'Comment for the brand promoter' : 'Reason'}</label><input name="reason" maxlength="1000" value="${q.review === 'manual' && o ? esc(o.reason) : ''}" placeholder="${q.review === 'manual' ? 'What was good, what to try next time' : 'Why the marks are different'}" ${q.review === 'manual' ? '' : 'required'} /></div>
      <div class="field"><label>Your name</label><input name="by" maxlength="80" value="${esc(who)}" required /></div>
      <div class="ov-actions"><button class="btn btn-ink">Save marks</button>
        ${o ? `<button type="button" class="btn" onclick="clearOverride('${esc(a.id)}')">${manual ? 'Remove these marks' : 'Use the AI marks again'}</button>` : ''}
        ${q.type !== 'mcq' && a.status !== 'pending' ? `<button type="button" class="btn" onclick="rerunAnswer('${esc(a.id)}')">${icon('redo')}${manual ? 'Let the AI mark it' : 'Re-run the AI'}</button>` : ''}</div>
    </form>
  </details>`;
}

window.saveOverride = async (e, id) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const body = { marks: Number(f.get('marks')), reason: String(f.get('reason')), by: String(f.get('by')) };
  try {
    localStorage.setItem('sc_reviewer', body.by);
  } catch {}
  try {
    await api(`${T_API}/test-answers/${id}/override`, { method: 'POST', body });
    toast('Marks saved');
    e.target.closest('details').removeAttribute('open');
    document.activeElement?.blur();
    openSubmission($('submission').dataset.id);
    updateReviewCount();
  } catch (err) {
    toast(err.message, true);
  }
};

window.clearOverride = async (id) => {
  try {
    await api(`${T_API}/test-answers/${id}/override`, { method: 'DELETE' });
    toast('Marks removed');
    document.activeElement?.blur();
    openSubmission($('submission').dataset.id);
    updateReviewCount();
  } catch (err) {
    toast(err.message, true);
  }
};

window.rerunAnswer = async (id) => {
  try {
    await api(`${T_API}/test-answers/${id}/rerun`, { method: 'POST' });
    toast('Sent to the AI again');
    document.activeElement?.blur();
    openSubmission($('submission').dataset.id);
  } catch (err) {
    toast(err.message, true);
  }
};

window.deleteSubmission = async (id) => {
  if (!(await confirmAction('Delete this attempt?', 'Its answers and videos are deleted, and it no longer counts towards the attempts allowed. This cannot be undone.'))) return;
  try {
    await api(`${T_API}/test-submissions/${id}`, { method: 'DELETE' });
    toast('Attempt deleted');
    location.hash = '#tests';
  } catch (e) {
    toast(e.message, true);
  }
};

// ---------- review queue ----------
async function showReview() {
  const el = $('review');
  const list = await updateReviewCount();
  if (!list) {
    el.innerHTML = '<p class="empty">Could not load the answers to review.</p>';
    return;
  }
  el.innerHTML = list.length
    ? `<table><thead><tr><th>Brand promoter</th><th>Exam</th><th>Why</th><th>Since</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${list
        .map((a) => `<tr><td class="cell-main"><a class="row-title" href="#submissions/${esc(a.submissionId)}">${esc(a.bpName)}</a><span class="excerpt">${esc(a.district)}, ${esc(a.division)}</span></td>
          <td data-l="Exam">${esc(a.testTitle)} <span class="muted">(${T_TYPES[a.type].toLowerCase()})</span></td><td class="ans-why" data-l="Why">${esc(a.error || 'Set to manual review')}</td><td class="num" data-l="Since">${fmtDate(a.updatedAt)}</td>
          <td class="cell-actions"><a class="link" href="#submissions/${esc(a.submissionId)}">Review</a></td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="empty"><b>Nothing to review.</b><br />Answers set to manual review, and answers the AI cannot mark, show up here.</p>';
}
