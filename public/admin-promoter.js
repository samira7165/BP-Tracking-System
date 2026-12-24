// Admin: one brand promoter's profile with everything they did.
// Uses api(), $, esc(), fmtDate(), fmtDays(), fmtTime(), resultCell() from admin.js / report.js, BP_STATE, BPS_API and the account actions from admin-bps.js, testHtml(), EV_STATUS, STEP_LABEL from admin-events.js.
let promoterId = null;

const initialsOf = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('');
const bpPic = (b, cls) => `<span class="${cls}" aria-hidden="true">${b.photo ? `<img src="${BPS_API}/${esc(b.id)}/photo?v=${encodeURIComponent(b.photo)}" alt="" loading="lazy" />` : esc(initialsOf(b.name))}</span>`;
const pct = (n) => (n === undefined || n === null ? '–' : `${Math.round(n)}%`);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Age in whole years from YYYY-MM-DD. */
function ageOf(day) {
  const b = new Date(`${day}T00:00:00`);
  const now = new Date();
  return now.getFullYear() - b.getFullYear() - (now < new Date(now.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
}

async function openPromoter(id) {
  const el = $('promoter');
  // Refreshing the same profile (after Block, for example) keeps it on screen
  if (promoterId !== id || !el.querySelector('.pp-head')) el.innerHTML = '<p class="empty">Loading…</p>';
  promoterId = id;
  let p;
  try {
    p = await api(`${BPS_API}/${encodeURIComponent(id)}/profile`);
  } catch (e) {
    if (promoterId === id) el.innerHTML = `<p class="empty">Could not load this brand promoter: ${esc(e.message)}</p>`;
    return;
  }
  if (promoterId !== id || location.hash !== `#promoters/${id}`) return; // moved on meanwhile
  hideTip();
  el.innerHTML = promoterHtml(p);
  drawPromoterCharts(p);
}

function promoterHtml(p) {
  const b = p.bp;
  const s = p.summary;
  const act = (label, fn, danger) => `<button class="${danger ? 'link link-danger' : 'btn'}" onclick="${fn}('${esc(b.id)}')">${label}</button>`;
  const facts = [
    ['Mobile', `<a href="tel:${esc(b.phone)}">${esc(b.phone)}</a>`],
    ['Territory', `${esc(b.district)}, ${esc(b.division)}`],
    ['Email', b.email ? `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>` : ''],
    ['Date of birth', b.birthDate ? `${new Date(`${b.birthDate}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}, age ${ageOf(b.birthDate)}` : ''],
    ['Education', esc(b.education || '')],
    ['Address', esc(b.address || '')],
    ['Signed up', fmtDate(b.createdAt)],
    ['Last signed in', b.lastLoginAt ? fmtDate(b.lastLoginAt) : 'Never'],
  ].filter(([, v]) => v);
  const tile = (label, value, note = '') => `<div class="tile"><dt>${label}</dt><dd>${value}</dd>${note ? `<p>${note}</p>` : ''}</div>`;
  const filled = b.email || b.birthDate || b.address || b.education || b.bio;
  return `
    <div class="pp-head">
      ${bpPic(b, 'pp-pic')}
      <div class="pp-who">
        <h1>${esc(b.name)}</h1>
        <p><span class="state ${BP_STATE[b.status][1]}">${BP_STATE[b.status][0]}</span></p>
        <div class="pp-actions">${b.status === 'approved' ? act('New password', 'resetBpPassword') + act('Block', 'blockBp') : act(b.status === 'pending' ? 'Approve' : 'Unblock', 'approveBp')}${act('Delete account', 'deleteBp', true)}</div>
      </div>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>Profile</h2></div>
      <dl class="pp-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      ${b.bio ? `<p class="pp-bio">${esc(b.bio)}</p>` : ''}
      ${filled ? '' : '<p class="muted">They have not filled in their profile yet.</p>'}
    </section>
    <dl class="tiles">
      ${tile('Courses done', `${s.coursesDone} / ${s.courses}`, s.courses ? `${pct(s.courseProgress)} average progress` : 'No courses for them yet')}
      ${tile('Exams passed', `${s.examsPassed} / ${s.exams}`, s.exams ? `${pct(s.examAverage)} average score` : 'No marked exams yet')}
      ${tile('Recordings', s.recordings, s.recordingAverage !== undefined ? `${s.recordingAverage} average score` : '')}
      ${tile('Event tasks done', `${s.tasksDone} / ${s.events}`)}
      ${activityTiles(p.activity)}
    </dl>
    ${chartsPanels(p)}
    ${coursesPanel(p.courses)}
    ${examsPanel(p.exams, p.spokenExams)}
    ${recordingsPanel(p.recordings)}
    ${eventsPanel(p.events)}`;
}

function coursesPanel(list) {
  const STATE = { done: ['Completed', 'done'], progress: ['In progress', 'started'], new: ['Not started', ''] };
  const exam = (x, label) => (!x ? '' : `<small class="block">${label}: ${x.passed ? `<b class="ok-text">passed, ${pct(x.best)}</b>` : x.attempts ? `not passed yet${x.best !== undefined ? `, best ${pct(x.best)}` : ''}, ${count(x.attempts, 'try', 'tries')}` : '<span class="muted">not taken</span>'}</small>`);
  const rows = list
    .map(
      (c) => `<tr>
        <td class="cell-main"><a class="row-title" href="#courses/${esc(c.id)}">${esc(c.title)}</a>${c.shown ? '' : '<span class="excerpt">No longer shown to them</span>'}</td>
        <td data-l="Progress"><div class="pp-bar" role="img" aria-label="${c.percent}% done"><span><i style="width:${c.percent}%"></i></span><b>${c.percent}%</b></div><span class="ev-status ${STATE[c.state][1]}">${STATE[c.state][0]}</span></td>
        <td data-l="Lessons read" class="num">${c.lessons ? `${c.lessonsRead} of ${c.lessons}` : '–'}</td>
        <td data-l="Tests and exams">${c.lessonTests ? `<small class="block">Lesson tests: ${c.testsPassed} of ${c.lessonTests} passed</small>` : ''}${exam(c.final, 'Course exam')}${exam(c.quiz, 'Quiz')}${exam(c.spoken, 'Spoken exam')}${c.practice ? `<small class="block muted">${count(c.practice, 'practice exam')}</small>` : ''}${!c.lessonTests && !c.final && !c.quiz && !c.spoken && !c.practice ? '<span class="muted">None</span>' : ''}</td>
      </tr>`,
    )
    .join('');
  return `<section class="panel" id="pp-courses">
    <div class="panel-head"><h2>Courses</h2><p class="key-status">${list.length || ''}</p></div>
    ${list.length ? `<p class="panel-text">Lessons count from when they press Done on a lesson.</p><table class="pp-table"><thead><tr><th>Course</th><th>Progress</th><th>Lessons read</th><th>Tests and exams</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty slim">No courses are shown to them yet.</p>'}
  </section>`;
}

function examsPanel(exams, spoken) {
  const KIND = { lesson: 'Lesson test', course: 'Course exam', exam: 'Exam', practice: 'Practice exam' };
  const result = (status, percent, passed) =>
    status === 'done' ? `<span class="result ${passed ? 'MATCHED' : 'NOT_MATCHED'}"><b>${pct(percent)}</b> ${passed ? 'Passed' : 'Not passed'}</span>` : `<span class="result checking">${esc(T_STATUS[status] || status)}</span>`;
  const rows = [
    ...exams.map((e) => ({ at: e.submittedAt || e.createdAt, html: `<td data-l="Date" class="num">${fmtDate(e.submittedAt || e.createdAt)}</td><td class="cell-main"><a class="row-title" href="#submissions/${esc(e.id)}">${esc(e.title)}</a></td><td data-l="Type">${KIND[e.kind]}${e.attemptNo > 1 ? `, try ${e.attemptNo}` : ''}</td><td data-l="Result">${result(e.status, e.percent, e.passed)}</td><td class="cell-actions"><a class="link" href="#submissions/${esc(e.id)}">View answers</a></td>` })),
    ...spoken.map((e) => ({ at: e.createdAt, html: `<td data-l="Date" class="num">${fmtDate(e.createdAt)}</td><td class="cell-main"><a class="row-title" href="#courses/${esc(e.courseId)}/exam/${esc(e.id)}">${esc(e.title)}</a></td><td data-l="Type">Spoken course exam</td><td data-l="Result">${e.status === 'done' ? result('done', e.score, e.passed) : `<span class="result checking">${e.status === 'failed' ? 'Failed' : 'Being marked'}</span>`}</td><td class="cell-actions"><a class="link" href="#courses/${esc(e.courseId)}/exam/${esc(e.id)}">View video</a></td>` })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  return `<section class="panel" id="pp-exams">
    <div class="panel-head"><h2>Exams</h2><p class="key-status">${rows.length || ''}</p></div>
    ${rows.length ? `<table class="pp-table"><thead><tr><th>Date</th><th>Exam</th><th>Type</th><th>Result</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows.map((r) => `<tr>${r.html}</tr>`).join('')}</tbody></table>` : '<p class="empty slim">No exams taken yet.</p>'}
  </section>`;
}

function recordingsPanel(list) {
  const rows = list
    .map(
      (r) => `<tr><td data-l="Recorded" class="num">${fmtDate(r.createdAt)}</td><td class="cell-main"><a class="row-title" href="#recordings/${esc(r.id)}">${esc(r.title || 'Untitled')}</a></td>
        <td data-l="For">${r.eventId ? `<a class="link" href="#events/${esc(r.eventId)}">${esc(r.eventTitle || 'Event')}</a><small class="muted block">${STEP_LABEL[r.purpose] || 'Practice'}</small>` : r.eventTitle ? esc(r.eventTitle) : '<span class="muted">Practice</span>'}</td>
        <td data-l="Type">${r.mode === 'audio' ? 'Audio' : 'Video'}${r.durationSec ? `, ${fmtTime(r.durationSec)}` : ''}</td>
        <td data-l="Result">${resultCell({ status: r.status, needsRetake: r.needsRetake, verdict: r.verdict, overallScore: r.score })}</td>
        <td class="cell-actions"><a class="link" href="#recordings/${esc(r.id)}">${r.mode === 'audio' ? 'Listen and report' : 'Watch and report'}</a></td></tr>`,
    )
    .join('');
  return `<section class="panel" id="pp-recordings">
    <div class="panel-head"><h2>Recordings</h2><p class="key-status">${list.length || ''}</p></div>
    ${list.length ? `<table class="pp-table"><thead><tr><th>Recorded</th><th>Script</th><th>For</th><th>Type</th><th>Result</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty slim">No recordings yet.</p>'}
  </section>`;
}

function eventsPanel(list) {
  const items = [...list]
    .sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1))
    .map(
      (e) => `<li class="edit-item">
        <div class="edit-head"><b><a class="row-title" href="#events/${esc(e.id)}">${esc(e.title)}</a> <small class="muted">${fmtDays(e.startsOn, e.endsOn)}${e.place ? `, ${esc(e.place)}` : ''}</small></b><span class="ev-status ${e.task.status}">${EV_STATUS[e.task.status]}</span></div>
        <p class="pp-task"><b>Task:</b> ${esc(e.task.task)}</p>
        ${e.task.note ? `<p class="ev-note"><b>Their note:</b> ${esc(e.task.note)}</p>` : ''}
        ${testHtml({ ...e.task, test: e.test })}
        ${e.task.doneAt || e.task.startedAt ? `<p class="muted small">${e.task.startedAt ? `Started ${fmtDate(e.task.startedAt)}` : ''}${e.task.doneAt ? `, Done ${fmtDate(e.task.doneAt)}` : ''}</p>` : ''}
      </li>`,
    )
    .join('');
  return `<section class="panel" id="pp-events">
    <div class="panel-head"><h2>Events and tasks</h2><p class="key-status">${list.length || ''}</p></div>
    ${list.length ? `<ol class="edit-list">${items}</ol>` : '<p class="empty slim">Not on any event yet.</p>'}
  </section>`;
}
