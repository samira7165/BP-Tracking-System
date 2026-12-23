// Admin: courses for brand promoters. Uses api(), toast(), confirmAction(), esc() and fmtDate()
// from admin.js / report.js. route() in admin.js calls showCourses() and openCourse().
const ADMIN_COURSES = '/api/admin/courses';
let editingCourse = null; // the course in the editor
let courseDirty = false;

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// ---------- list ----------
async function showCourses() {
  let list;
  try {
    list = await api(ADMIN_COURSES);
  } catch (err) {
    $('courses').innerHTML = `<p class="empty">Could not load courses: ${esc(err.message)}</p>`;
    return;
  }
  $('count-courses').textContent = list.length || '';
  const shown = list.filter((c) => c.active).length;
  $('courses-summary').textContent = list.length ? `${shown} of ${list.length} shown to brand promoters` : '';
  $('btn-new-course').classList.toggle('hidden', !list.length);
  $('courses').innerHTML = list.length
    ? `<table>
        <thead><tr><th>Course</th><th>Lessons</th><th>Quiz</th><th>Exam</th><th>Passed</th><th>Brand promoters</th><th><span class="sr">Actions</span></th></tr></thead>
        <tbody>${list
          .map(
            (c) => `<tr>
              <td class="cell-main"><a class="row-title" href="#courses/${c.id}">${esc(c.title)}</a><span class="excerpt">${esc(c.description || 'No description')}</span></td>
              <td data-l="Lessons" class="num">${c.lessonCount}</td>
              <td data-l="Quiz" class="num">${c.questionCount ? `${c.questionCount} question${c.questionCount === 1 ? '' : 's'}` : '–'}</td>
              <td data-l="Exam">${c.hasExam ? 'Spoken exam' : '–'}</td>
              <td data-l="Passed" class="num">${c.passedBps} BP${c.passedBps === 1 ? '' : 's'} <span class="result busy">(${c.attempts} tr${c.attempts === 1 ? 'y' : 'ies'})</span></td>
              <td data-l="Brand promoters"><span class="state ${c.active ? 'on' : ''}">${c.active ? (c.audience ? 'Shown to some' : 'Shown to all') : 'Hidden'}</span></td>
              <td class="cell-actions">
                <a class="link" href="#courses/${c.id}">Edit</a>
                <a class="link" href="/learn#${c.id}" target="_blank">Preview</a>
                <button class="link link-danger" onclick="deleteCourse('${c.id}')">Delete</button>
              </td>
            </tr>`,
          )
          .join('')}</tbody></table>`
    : `<div class="empty"><p><b>No courses yet</b></p><p>Add lessons and a quiz so brand promoters can learn about the brand.</p><button class="btn btn-ink" onclick="newCourse()">${icon('plus')}New course</button></div>`;
}

window.newCourse = async () => {
  try {
    const c = await api(ADMIN_COURSES, { method: 'POST', body: { title: 'New course' } });
    location.hash = `courses/${c.id}`;
  } catch (err) {
    toast(err.message, true);
  }
};
$('btn-new-course').onclick = newCourse;

window.deleteCourse = async (id) => {
  if (!(await confirmAction('Delete this course?', 'Its lessons, videos and quiz results are deleted too. You cannot undo this.'))) return;
  try {
    await api(`${ADMIN_COURSES}/${id}`, { method: 'DELETE' });
    toast('Course deleted');
    courseDirty = false;
    if (location.hash === `#courses/${id}`) location.hash = 'courses';
    else showCourses();
  } catch (err) {
    toast(err.message, true);
  }
};

// ---------- editor ----------
async function openCourse(id) {
  $('course-editor').innerHTML = '<p class="empty">Loading…</p>';
  try {
    const [course, attempts, exams, tests] = await Promise.all([api(`${ADMIN_COURSES}/${id}`), api(`${ADMIN_COURSES}/${id}/attempts`), api(`${ADMIN_COURSES}/${id}/exams`), api('/api/admin/tests'), loadBps().catch(() => []), regionsList()]);
    course._exams = exams;
    course._tests = tests.filter((t) => t.courseId === id && t.lessonId);
    course._final = tests.find((t) => t.courseId === id && t.courseFinal);
    // The quiz and spoken exam stay for courses that already use them; new courses use the course exam
    course._legacy = !!(course.quiz.length || attempts.length || course.exam?.enabled || exams.length);
    editingCourse = course;
    courseDirty = false;
    renderEditor(attempts);
  } catch (err) {
    $('course-editor').innerHTML = `<p class="empty">Could not load the course: ${esc(err.message)}</p>`;
  }
}

function setDirty(on = true) {
  courseDirty = on;
  $('course-savebar').classList.toggle('show', on);
}

/** Copies what is typed into editingCourse, so the list can be re-drawn without losing it. */
function readEditor() {
  const c = editingCourse;
  c.title = $('ce-title').value;
  c.description = $('ce-description').value;
  c.passMark = Number($('ce-pass').value);
  c.practiceLimit = $('ce-practice').value === '' ? null : Number($('ce-practice').value);
  c.active = $('ce-active').checked;
  readExam(c);
  document.querySelectorAll('[data-lesson]').forEach((el) => {
    const l = c.lessons[Number(el.dataset.lesson)];
    l.title = el.querySelector('[data-f=title]').value;
    l.body = el.querySelector('[data-f=body]').value;
    l.youtube = el.querySelector('[data-f=youtube]').value;
  });
  document.querySelectorAll('[data-question]').forEach((el) => {
    const q = c.quiz[Number(el.dataset.question)];
    q.question = el.querySelector('[data-f=question]').value;
    q.options = [...el.querySelectorAll('[data-f=option]')].map((o) => o.value);
    const checked = el.querySelector('input[type=radio]:checked');
    q.correct = checked ? Number(checked.value) : -1;
  });
}

function change(fn) {
  readEditor();
  fn(editingCourse);
  setDirty();
  renderEditor();
}

const youtubeLink = (l) => l.youtube ?? (l.youtubeId ? `https://youtu.be/${l.youtubeId}` : '');

function renderEditor(attempts) {
  const c = editingCourse;
  if (attempts) c._attempts = attempts;
  const list = c._attempts || [];
  const passedBps = new Set(list.filter((a) => a.passed).map((a) => a.bpName.toLowerCase())).size;
  const small = (label, act, disabled) => `<button type="button" class="link" ${disabled ? 'disabled' : ''} onclick="${act}">${label}</button>`;

  $('course-editor').innerHTML = `
    <div class="view-head">
      <div><h1>${esc(c.title || 'Untitled course')}</h1><p class="view-sub">${c.lessons.length} lesson${c.lessons.length === 1 ? '' : 's'}, ${c.quiz.length} quiz question${c.quiz.length === 1 ? '' : 's'}${c.exam?.enabled ? ', spoken exam' : ''}</p></div>
      <a class="btn" href="/learn#${c.id}" target="_blank">Preview as brand promoter</a>
    </div>

    <form class="panel" onsubmit="return false">
      <div class="panel-head"><h2>Details</h2></div>
      <div class="field"><label for="ce-title">Title</label><input id="ce-title" maxlength="200" value="${esc(c.title)}" /></div>
      <div class="field"><label for="ce-description">Short description</label><textarea id="ce-description" rows="2" maxlength="2000">${esc(c.description)}</textarea></div>
      <div class="ce-row">
        <div class="field"><label for="ce-pass">Pass mark (%)</label><input id="ce-pass" type="number" min="1" max="100" value="${c.passMark}" /></div>
        <div class="field"><label for="ce-practice">AI practice exams per brand promoter</label><input id="ce-practice" type="number" inputmode="numeric" min="0" max="50" value="${c.practiceLimit ?? ''}" placeholder="3" aria-describedby="ce-practice-help" /><p class="field-help" id="ce-practice-help">0 = no practice. Empty = the usual number (3).</p></div>
        <label class="check"><input type="checkbox" id="ce-active" ${c.active ? 'checked' : ''} /> Show to brand promoters</label>
      </div>
    </form>

    <section class="panel" id="ce-audience" aria-labelledby="aud-title"></section>

    <section class="panel">
      <div class="panel-head"><h2>Lessons</h2><button type="button" class="btn" onclick="addLesson()">${icon('plus')}Add lesson</button></div>
      <p class="panel-text">Text for each lesson, with a video if you like: upload one, or paste a YouTube link. Leave a blank line between paragraphs; start lines with "-" for a list.</p>
      ${c.lessons.length ? '' : '<p class="empty slim">No lessons yet.</p>'}
      <ol class="edit-list">${c.lessons
        .map(
          (l, i) => `<li class="edit-item" data-lesson="${i}">
            <div class="edit-head"><b>Lesson ${i + 1}</b><span>
              ${small('Move up', `moveLesson(${i},-1)`, i === 0)}${small('Move down', `moveLesson(${i},1)`, i === c.lessons.length - 1)}${small('Delete', `removeLesson(${i})`)}
            </span></div>
            <div class="field"><label>Title</label><input data-f="title" maxlength="200" value="${esc(l.title)}" /></div>
            <div class="field"><label>Text</label><textarea data-f="body" rows="6" maxlength="30000">${esc(l.body)}</textarea></div>
            <div class="field"><label>YouTube link (optional)</label><input data-f="youtube" placeholder="https://www.youtube.com/watch?v=…" value="${esc(youtubeLink(l))}" /></div>
            <div class="video-row">${
              l.video
                ? `<span>Uploaded video (${mb(l.video.size)})</span> <a class="link" href="${ADMIN_COURSES}/${c.id}/lessons/${l.id}/video" target="_blank">Watch</a> ${small('Remove video', `removeLessonVideo('${l.id}')`)}`
                : `<label class="file-btn btn">${icon('plus')}Upload a video<input type="file" accept="video/*" onchange="uploadLessonVideo('${l.id}', this)" /></label>`
            }<span class="upload-state" id="up-${l.id}"></span></div>
            ${lessonTestsHtml(c, l)}
          </li>`,
        )
        .join('')}</ol>
    </section>

    ${finalPanel(c)}

    ${c._legacy ? `
    <section class="panel">
      <div class="panel-head"><h2>Quiz</h2><button type="button" class="btn" onclick="addQuestion()">${icon('plus')}Add question</button></div>
      <p class="panel-text">Brand promoters take the quiz after the lessons. Tick the right answer for each question. The right answers are never sent to their browser before they submit.</p>
      ${c.quiz.length ? '' : '<p class="empty slim">No questions yet. A course without questions has no quiz.</p>'}
      <ol class="edit-list">${c.quiz
        .map(
          (q, i) => `<li class="edit-item" data-question="${i}">
            <div class="edit-head"><b>Question ${i + 1}</b><span>
              ${small('Move up', `moveQuestion(${i},-1)`, i === 0)}${small('Move down', `moveQuestion(${i},1)`, i === c.quiz.length - 1)}${small('Delete', `removeQuestion(${i})`)}
            </span></div>
            <div class="field"><label>Question</label><input data-f="question" maxlength="500" value="${esc(q.question)}" /></div>
            <fieldset class="options"><legend>Answers (tick the right one)</legend>${q.options
              .map(
                (o, j) => `<div class="option-edit">
                  <input type="radio" name="right${i}" value="${j}" ${q.correct === j ? 'checked' : ''} aria-label="Answer ${j + 1} is right" />
                  <input data-f="option" maxlength="300" value="${esc(o)}" placeholder="Answer ${j + 1}" />
                  ${q.options.length > 2 ? small('Remove', `removeOption(${i},${j})`) : ''}
                </div>`,
              )
              .join('')}</fieldset>
            ${q.options.length < 6 ? small('+ Add answer', `addOption(${i})`) : ''}
          </li>`,
        )
        .join('')}</ol>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Results</h2><p class="key-status">${list.length ? `${passedBps} brand promoter${passedBps === 1 ? '' : 's'} passed` : ''}</p></div>
      ${
        list.length
          ? `<table class="results"><thead><tr><th>Brand promoter</th><th>Score</th><th>Result</th><th>When</th></tr></thead><tbody>${list
              .map(
                (a) => `<tr><td class="cell-main"><b>${esc(a.bpName)}</b></td><td data-l="Score" class="num">${a.score} of ${a.total} (${a.percent}%)</td>
                  <td data-l="Result"><span class="result ${a.passed ? 'MATCHED' : 'NOT_MATCHED'}">${a.passed ? 'Passed' : 'Not passed'}</span></td>
                  <td data-l="When" class="num">${fmtDate(a.createdAt)}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<p class="empty slim">Nobody has taken the quiz yet.</p>'
      }
    </section>

    ${examPanel(c, c._exams)}` : ''}

    <section class="panel danger-zone">
      <div class="panel-head"><h2>Delete course</h2><button type="button" class="btn btn-danger" onclick="deleteCourse('${c.id}')">Delete course</button></div>
    </section>

    <div id="course-savebar" class="savebar${courseDirty ? ' show' : ''}" role="region" aria-label="Save changes">
      <span>You have unsaved changes</span>
      <div id="course-save-error" class="savebar-error" role="alert"></div>
      <button type="button" class="btn btn-mark" id="btn-save-course" onclick="saveCourse()">Save course</button>
    </div>`;
  $('course-editor').oninput = () => setDirty();
  renderAudience();
}

// ---------- the course exam ----------
/** One exam at the end of the course, made in the exam editor: MCQ, written and video questions. */
function finalPanel(c) {
  const t = c._final;
  const parts = t ? Object.entries(t.types).filter(([, n]) => n).map(([k, n]) => `${n} ${{ mcq: 'multiple choice', written: 'written (CQ)', video: 'video' }[k]}`).join(', ') : '';
  return `<section class="panel" id="ce-final">
      <div class="panel-head"><h2>Course exam</h2>${t ? `<a class="btn" href="#tests/${esc(t.id)}">Edit course exam</a>` : `<a class="btn btn-ink" href="#tests/new/${esc(c.id)}/final">${icon('plus')}Make the course exam</a>`}</div>
      <p class="panel-text">Brand promoters take it at the end of the course. Add multiple choice, written (CQ) and video questions. For a video question, choose what is checked (posture, voice or script) and its marks. Choose whether the AI or a trainer marks the written and video answers.</p>
      ${
        t
          ? `<p class="final-sum"><b>${esc(t.title)}</b> <span class="state ${t.active ? 'on' : ''}">${t.active ? 'Open' : 'Closed'}</span><br /><span class="muted">${t.questionCount ? `${t.questionCount} question${t.questionCount === 1 ? '' : 's'} (${parts}), ${t.totalMarks} marks, pass mark ${t.passMark}%` : 'No questions yet'}${t.maxAttempts ? `, ${t.maxAttempts} attempt${t.maxAttempts === 1 ? '' : 's'}` : ''}, ${t.attempts} taken</span></p>`
          : '<p class="empty slim">No course exam yet.</p>'
      }
    </section>`;
}

// ---------- who can see the course ----------
const audienceOf = () => editingCourse.audience || (editingCourse.audience = { divisions: [], districts: [], bpIds: [] });
const approvedBps = () => bpList.filter((b) => b.status === 'approved');

/** Who sees it with these choices; null audience = everyone. */
function audienceSees(a, b) {
  return !a || a.divisions.includes(b.division) || a.districts.includes(`${b.division}/${b.district}`) || a.bpIds.includes(b.id);
}

function renderAudience() {
  const el = $('ce-audience');
  if (!el) return;
  const c = editingCourse;
  const some = !!c.audience;
  const a = c.audience || { divisions: [], districts: [], bpIds: [] };
  const regions = tRegions || {};
  const chip = (name, value, on, label) => `<label class="aud-chip"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''} /><span>${esc(label)}</span></label>`;
  const people = a.bpIds.map((id) => bpList.find((b) => b.id === id)).filter(Boolean);
  el.innerHTML = `
    <div class="panel-head"><h2 id="aud-title">Who can see this course</h2><p class="key-status" id="aud-count"></p></div>
    <fieldset class="aud-mode"><legend class="sr">Who can see this course</legend>
      <label class="check"><input type="radio" name="aud-mode" value="all" ${some ? '' : 'checked'} /> Every brand promoter</label>
      <label class="check"><input type="radio" name="aud-mode" value="some" ${some ? 'checked' : ''} /> Only the ones I choose</label>
    </fieldset>
    <div class="aud-pick" ${some ? '' : 'hidden'}>
      <p class="panel-text">A brand promoter sees the course when their division, their district or they themselves are chosen.</p>
      <h3>Divisions</h3>
      <div class="aud-chips">${Object.keys(regions).map((d) => chip('aud-division', d, a.divisions.includes(d), d)).join('')}</div>
      <h3>Districts</h3>
      <div class="aud-districts">${Object.entries(regions)
        .map(([d, list]) => {
          const n = list.filter((x) => a.districts.includes(`${d}/${x}`)).length;
          return `<details${n ? ' open' : ''}><summary>${esc(d)}${n ? ` <small class="muted">${n} chosen</small>` : ''}</summary><div class="aud-chips">${list.map((x) => chip('aud-district', `${d}/${x}`, a.districts.includes(`${d}/${x}`), x)).join('')}</div></details>`;
        })
        .join('')}</div>
      <h3>Brand promoters</h3>
      ${people.length ? `<ul class="aud-people">${people.map((b) => `<li><span>${esc(b.name)} <small class="muted">${esc(b.district)}</small></span><button type="button" class="link link-danger" onclick="audiencePerson('${esc(b.id)}', false)">Remove<span class="sr"> ${esc(b.name)}</span></button></li>`).join('')}</ul>` : ''}
      <div class="field"><label for="aud-search">Add a brand promoter</label><input id="aud-search" type="search" autocomplete="off" placeholder="Type a name, mobile or district" /></div>
      <ul id="aud-found" class="ev-found"></ul>
    </div>
    <p class="aud-summary" id="aud-summary" aria-live="polite"></p>`;
  el.onchange = (x) => {
    const t = x.target;
    if (t.name === 'aud-mode') {
      c.audience = t.value === 'some' ? { divisions: [], districts: [], bpIds: [] } : null;
      setDirty();
      renderAudience();
      if (c.audience) el.querySelector('.aud-chip input')?.focus();
      return;
    }
    const key = t.name === 'aud-division' ? 'divisions' : t.name === 'aud-district' ? 'districts' : null;
    if (!key) return;
    const list = audienceOf()[key];
    if (t.checked) list.includes(t.value) || list.push(t.value);
    else list.splice(list.indexOf(t.value), 1);
    setDirty();
    audienceSummary();
  };
  if ($('aud-search')) {
    $('aud-search').oninput = (x) => {
      x.stopPropagation(); // searching is not a change to the course
      findAudiencePeople();
    };
    $('aud-search').onkeydown = (x) => {
      if (x.key === 'Enter') x.preventDefault(); // Enter must not do anything else here
    };
    findAudiencePeople();
  }
  audienceSummary();
}

function findAudiencePeople() {
  const a = editingCourse.audience || { bpIds: [] };
  const text = $('aud-search').value.trim().toLowerCase();
  const free = approvedBps().filter((b) => !a.bpIds.includes(b.id));
  const found = text ? free.filter((b) => `${b.name} ${b.phone} ${b.district} ${b.division}`.toLowerCase().includes(text)) : [];
  $('aud-found').innerHTML = !text
    ? ''
    : found.length
      ? found.slice(0, 6).map((b) => `<li><button type="button" class="btn" onclick="audiencePerson('${esc(b.id)}', true)">${icon('plus')}${esc(b.name)} <small class="muted">${esc(b.district)}</small></button></li>`).join('') + (found.length > 6 ? `<li class="muted">and ${found.length - 6} more: type more to narrow it down</li>` : '')
      : '<li class="muted">Nobody found.</li>';
}

window.audiencePerson = (id, add) => {
  const a = audienceOf();
  if (add) a.bpIds.includes(id) || a.bpIds.push(id);
  else a.bpIds.splice(a.bpIds.indexOf(id), 1);
  setDirty();
  renderAudience();
  if (add) $('aud-search').focus();
};

/** How many approved brand promoters see the course with the current choices. */
function audienceSummary() {
  const all = approvedBps();
  const a = editingCourse.audience;
  const sees = all.filter((b) => audienceSees(a, b));
  const nothing = a && !a.divisions.length && !a.districts.length && !a.bpIds.length;
  $('aud-count').textContent = a ? `${sees.length} of ${all.length}` : '';
  $('aud-summary').innerHTML = nothing
    ? '<span class="bad-text">Choose at least one division, district or brand promoter.</span>'
    : !a
      ? `All ${all.length} brand promoter${all.length === 1 ? '' : 's'} can see this course${editingCourse.active ? '' : ' once you show it'}.`
      : `${sees.length} of ${all.length} brand promoters can see this course${editingCourse.active ? '' : ' once you show it'}${sees.length && sees.length <= 8 ? `: ${sees.map((b) => esc(b.name)).join(', ')}` : ''}. New brand promoters in the chosen places see it too.`;
}

/** The tests of one lesson, with a button to make one. */
function lessonTestsHtml(c, l) {
  const tests = (c._tests || []).filter((t) => t.lessonId === l.id);
  return `<div class="lesson-tests-edit"><b>Test</b>${tests
    .map((t) => `<span><a href="#tests/${esc(t.id)}">${esc(t.title)}</a> <small class="muted">${t.questionCount} question${t.questionCount === 1 ? '' : 's'}, ${t.active ? 'open' : 'closed'}, ${t.attempts} attempt${t.attempts === 1 ? '' : 's'}</small></span>`)
    .join('')}<button type="button" class="link" onclick="newLessonTest('${esc(l.id)}')">+ ${tests.length ? 'Add another test' : 'Make a test for this lesson'}</button></div>`;
}

/** The lesson must be saved before it can have a test. */
window.newLessonTest = async (lessonId) => {
  if (courseDirty && !(await saveCourse())) return toast('Save the course first.', true);
  location.hash = `tests/new/${editingCourse.id}/${lessonId}`;
};

window.addLesson = () => change((c) => c.lessons.push({ id: newId(), title: '', body: '', youtube: '' }));
window.removeLesson = async (i) => {
  if (editingCourse.lessons[i].video && !(await confirmAction('Delete this lesson?', 'Its video is deleted when you save.'))) return;
  change((c) => c.lessons.splice(i, 1));
};
window.moveLesson = (i, d) => change((c) => c.lessons.splice(i + d, 0, ...c.lessons.splice(i, 1)));
window.addQuestion = () => change((c) => c.quiz.push({ question: '', options: ['', ''], correct: -1 }));
window.removeQuestion = (i) => change((c) => c.quiz.splice(i, 1));
window.moveQuestion = (i, d) => change((c) => c.quiz.splice(i + d, 0, ...c.quiz.splice(i, 1)));
window.addOption = (i) => change((c) => c.quiz[i].options.push(''));
window.removeOption = (i, j) =>
  change((c) => {
    const q = c.quiz[i];
    q.options.splice(j, 1);
    if (q.correct === j) q.correct = -1;
    else if (q.correct > j) q.correct -= 1;
  });

/** Sends the whole course. Returns false when it could not be saved. */
window.saveCourse = async () => {
  readEditor();
  const c = editingCourse;
  $('btn-save-course').disabled = true;
  $('course-save-error').textContent = '';
  try {
    const saved = await api(`${ADMIN_COURSES}/${c.id}`, {
      method: 'PUT',
      body: {
        title: c.title,
        description: c.description,
        passMark: c.passMark,
        practiceLimit: c.practiceLimit ?? null,
        active: c.active,
        audience: c.audience || { everyone: true },
        lessons: c.lessons.map((l) => ({ id: l.id, title: l.title, body: l.body, youtube: youtubeLink(l) })),
        quiz: c.quiz,
        exam: c.exam,
      },
    });
    editingCourse = { ...saved, _attempts: c._attempts, _exams: c._exams, _tests: c._tests, _final: c._final, _legacy: c._legacy };
    courseDirty = false;
    renderEditor();
    toast('Course saved');
    return true;
  } catch (err) {
    $('course-save-error').textContent = err.message;
    $('btn-save-course').disabled = false;
    return false;
  }
};

window.uploadLessonVideo = async (lessonId, input) => {
  const file = input.files[0];
  if (!file) return;
  // The lesson must exist on the server first
  if (courseDirty && !(await saveCourse())) return;
  const state = $('up-' + lessonId);
  const form = new FormData();
  form.append('video', file, file.name);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${ADMIN_COURSES}/${editingCourse.id}/lessons/${lessonId}/video`);
  xhr.upload.onprogress = (e) => e.lengthComputable && state && (state.textContent = `Uploading… ${Math.round((e.loaded / e.total) * 100)}%`);
  xhr.onload = () => {
    let body = {};
    try {
      body = JSON.parse(xhr.responseText);
    } catch {}
    if (xhr.status >= 300) return toast(xhr.status === 413 ? 'This video is too big.' : errorText(body, 'The upload did not work.'), true);
    editingCourse = { ...body, _attempts: editingCourse._attempts, _exams: editingCourse._exams, _tests: editingCourse._tests, _final: editingCourse._final, _legacy: editingCourse._legacy };
    courseDirty = false;
    renderEditor();
    toast('Video added');
  };
  xhr.onerror = () => toast('The upload did not go through. Check the connection.', true);
  xhr.send(form);
};

window.removeLessonVideo = async (lessonId) => {
  if (!(await confirmAction('Remove this video?', 'The video file is deleted.', 'Remove'))) return;
  if (courseDirty && !(await saveCourse())) return;
  try {
    editingCourse = { ...(await api(`${ADMIN_COURSES}/${editingCourse.id}/lessons/${lessonId}/video`, { method: 'DELETE' })), _attempts: editingCourse._attempts, _exams: editingCourse._exams, _tests: editingCourse._tests, _final: editingCourse._final, _legacy: editingCourse._legacy };
    renderEditor();
    toast('Video removed');
  } catch (err) {
    toast(err.message, true);
  }
};

window.addEventListener('beforeunload', (e) => {
  if (courseDirty) e.preventDefault();
});
