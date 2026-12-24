// Learn page: brand promoters read lessons, watch videos and take a quiz.
// Progress is remembered on this device. Helpers ($, esc) come from report.js, the account from bp.js.
const COURSES = '/api/courses';
let course = null; // the open course
let quizAnswers = [];
let me = null; // the signed-in brand promoter

// ---------- progress on this device ----------
function loadProgress() {
  try {
    return JSON.parse(localStorage.getItem('sc_learn') || '{}') || {};
  } catch {
    return {};
  }
}
function saveProgress(p) {
  try {
    localStorage.setItem('sc_learn', JSON.stringify(p));
  } catch {}
}
function courseProgress(id) {
  const p = loadProgress();
  return p[id] || { done: [], best: null, passed: false };
}
function updateCourseProgress(id, change) {
  const p = loadProgress();
  p[id] = { ...courseProgress(id), ...change(courseProgress(id)) };
  saveProgress(p);
}

// ---------- loading ----------
async function getJson(url, options) {
  const res = await fetch(url, options);
  if (res.status === 401) goSignIn();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorText(body, 'Something went wrong. Try again.'));
  return body;
}

function showError(message) {
  $('load-error').textContent = message || '';
  $('load-error').classList.toggle('hidden', !message);
}

// ---------- routing: #  |  #<course>  |  #<course>/<lesson>  |  #<course>/quiz, exam or practice ----------
async function route() {
  showError('');
  const [courseId, part] = location.hash.slice(1).split('/');
  if (!courseId) return showList();
  try {
    if (course?.id !== courseId) {
      const id = encodeURIComponent(courseId);
      // The tests are extra: lessons can be read without them
      const [c, tests] = await Promise.all([getJson(`${COURSES}/${id}`), getJson(`/api/tests?courseId=${id}`).catch(() => [])]);
      course = c;
      course.tests = tests;
      // Lessons finished on another phone
      if (c.read?.length) updateCourseProgress(c.id, (p) => ({ done: [...new Set([...p.done, ...c.read])] }));
    }
  } catch (e) {
    course = null;
    showList();
    return showError(e.message);
  }
  showCourse(part);
}
window.addEventListener('hashchange', () => me && route());

async function showList() {
  $('view-course').classList.add('hidden');
  $('view-list').classList.remove('hidden');
  document.title = 'Learn | Promotify';
  let list, exams;
  try {
    // The exams only add numbers to this page: without them it still works
    [list, exams] = await Promise.all([getJson(COURSES), getJson('/api/tests').catch(() => [])]);
  } catch (e) {
    $('course-list').innerHTML = '';
    return showError(e.message);
  }
  const rows = list.map((c) => {
    const p = courseProgress(c.id);
    const done = Math.min(p.done.length, c.lessonCount);
    const complete = p.passed || p.examPassed || (!c.questionCount && c.lessonCount > 0 && done === c.lessonCount);
    return { c, p, done, complete, state: complete ? 'done' : done ? 'progress' : 'new' };
  });
  const finished = rows.filter((r) => r.complete).length;
  const scores = [...rows.map((r) => r.p.best), ...exams.map((t) => t.mine?.best)].filter((n) => typeof n === 'number');
  $('learn-stats').innerHTML = list.length
    ? pageStat('Courses done', `${finished} / ${list.length}`) + pageStat('Exams passed', exams.filter((t) => t.mine?.passed).length) + pageStat('Best score', scores.length ? `${Math.round(Math.max(...scores))}%` : '–')
    : '';
  $('course-count').textContent = list.length ? `${list.length} course${list.length === 1 ? '' : 's'}` : '';

  // Where you left off: a course you started, or else the first one not started
  const next = rows.find((r) => r.state === 'progress') || rows.find((r) => r.state === 'new');
  $('learn-continue').innerHTML = next
    ? `<section class="panel-card continue" aria-labelledby="continue-title">
        <div class="continue-text">
          <p class="lesson-count">${next.done ? 'Continue where you left off' : 'Start here'}</p>
          <h2 id="continue-title">${esc(next.c.title)}</h2>
          <p class="muted">${next.done < next.c.lessonCount ? `Lesson ${next.done + 1} of ${next.c.lessonCount}` : next.c.questionCount ? 'Next: the quiz' : 'All lessons done'}</p>
          ${next.c.lessonCount ? `<div class="progress-line"><span><i style="width:${(next.done / next.c.lessonCount) * 100}%"></i></span><small>${Math.round((next.done / next.c.lessonCount) * 100)}%</small></div>` : ''}
        </div>
        <a class="btn btn-ink" href="#${esc(next.c.id)}">${next.done ? 'Continue lesson' : 'Start course'}</a>
      </section>`
    : '';

  const STATE = { done: 'Completed', progress: 'In progress', new: 'Not started' };
  const ACTION = { done: 'Review', progress: 'Continue', new: 'Start' };
  $('course-list').innerHTML = list.length
    ? `<table class="list-table"><thead><tr><th>Course</th><th>Lessons</th><th>Quiz</th><th>Status</th><th><span class="sr">Open</span></th></tr></thead><tbody>${rows
        .map(({ c, p, done, state }) => `<tr>
          <td class="cell-main"><a class="row-title course-card" href="#${esc(c.id)}">${esc(c.title)}</a>${c.description ? `<span class="excerpt">${esc(c.description)}</span>` : ''}</td>
          <td class="num" data-l="Lessons">${done && state !== 'done' ? `${done} of ${c.lessonCount}` : c.lessonCount}</td>
          <td data-l="Quiz">${!c.questionCount ? '<span class="muted">No quiz</span>' : p.passed ? `Passed, ${Math.round(p.best)}%` : `${c.questionCount} question${c.questionCount === 1 ? '' : 's'}`}${c.hasExam ? `<small class="muted block">${p.examPassed ? 'Spoken exam passed' : 'Spoken exam'}</small>` : ''}</td>
          <td data-l="Status"><span class="st st-${state}">${STATE[state]}</span></td>
          <td class="cell-go"><span class="go" aria-hidden="true">${ACTION[state]}</span></td>
        </tr>`)
        .join('')}</tbody></table>`
    : '<div class="empty"><p><b>No courses yet</b></p><p>Your admin has not added any courses. Check again later.</p></div>';

  // The next exam not passed yet
  const exam = exams.find((t) => !t.mine?.passed);
  $('learn-exam').innerHTML = exam
    ? `<section class="next-exam"><div><h2>Next exam: ${esc(exam.title)}</h2><p class="muted">${exam.questionCount} question${exam.questionCount === 1 ? '' : 's'}, pass mark ${exam.passMark}%${exam.maxAttempts ? `, ${exam.maxAttempts} attempt${exam.maxAttempts === 1 ? '' : 's'}` : ''}</p></div><a class="go-link" href="/exams#${esc(exam.id)}">See exam</a></section>`
    : '';
}

function showCourse(part) {
  $('view-list').classList.add('hidden');
  $('view-course').classList.remove('hidden');
  document.title = `${course.title} | Learn`;
  $('course-title').textContent = course.title;
  const lessons = course.lessons;
  // Default: the first lesson not done yet, or the quiz
  if (!part) {
    const done = courseProgress(course.id).done;
    const next = lessons.find((l) => !done.includes(l.id));
    const final = finalOf(course);
    part = next ? next.id : course.quiz.length && !courseProgress(course.id).passed ? 'quiz' : final && !final.mine.passed ? 'final' : course.exam ? 'exam' : final ? 'final' : course.quiz.length ? 'quiz' : lessons[0]?.id;
    if (part) return history.replaceState(null, '', `#${course.id}/${part}`), showCourse(part);
  }
  renderNav(part);
  for (const id of ['lesson', 'quiz', 'exam', 'practice', 'final', 'course-empty']) $(id).classList.add('hidden');
  if (!lessons.length && !course.quiz.length && !course.exam && !finalOf(course)) return $('course-empty').classList.remove('hidden');
  if (part === 'final' && finalOf(course)) return showFinal();
  if (part === 'practice' && lessons.length && course.practiceLimit !== 0) return showPractice();
  if (part === 'exam' && course.exam) return showExam();
  if (part === 'quiz' && course.quiz.length) return showQuiz();
  const index = Math.max(0, lessons.findIndex((l) => l.id === part));
  showLesson(index);
}

function renderNav(active) {
  const p = courseProgress(course.id);
  const total = course.lessons.length;
  const done = course.lessons.filter((l) => p.done.includes(l.id)).length;
  $('course-bar').style.width = total ? `${(done / total) * 100}%` : '0';
  $('course-progress').textContent = total ? `${done} of ${total} lessons done${p.passed ? ', quiz passed' : ''}` : '';
  const tests = (id) => course.tests.filter((t) => t.lessonId === id);
  /** ", test passed" next to a lesson that has one */
  const testNote = (id) => (tests(id).length ? `<small class="lesson-test-note">${tests(id).every((t) => t.mine.passed) ? 'Test passed ✓' : 'Has a test'}</small>` : '');
  const item = (href, label, state, current) =>
    `<li class="${state}${current ? ' current' : ''}"><a href="${href}"${current ? ' aria-current="step"' : ''}><span class="dot" aria-hidden="true"></span>${label}</a></li>`;
  $('lesson-nav').innerHTML =
    course.lessons.map((l, i) => item(`#${course.id}/${l.id}`, `<span>${i + 1}. ${esc(l.title)}${testNote(l.id)}</span>`, p.done.includes(l.id) ? 'done' : '', l.id === active)).join('') +
    (course.quiz.length ? item(`#${course.id}/quiz`, 'Quiz', p.passed ? 'done' : '', active === 'quiz') : '') +
    (total && course.practiceLimit !== 0 ? item(`#${course.id}/practice`, 'Practice', '', active === 'practice') : '') +
    (finalOf(course) ? item(`#${course.id}/final`, 'Course exam', finalOf(course).mine.passed ? 'done' : '', active === 'final') : '') +
    (course.exam ? item(`#${course.id}/exam`, 'Spoken exam', p.examPassed ? 'done' : '', active === 'exam') : '');
}

// ---------- lessons ----------
/** Lesson text: blank lines start a paragraph, lines starting with "-" become a list. */
function renderBody(text) {
  const bullet = /^\s*[-•*]\s+/;
  let html = '';
  for (const block of text.split(/\n\s*\n/)) {
    // Runs of "- " lines become a list, other lines a paragraph, in the order they come
    let para = [];
    let items = [];
    const flush = () => {
      if (para.length) html += `<p>${para.map(esc).join('<br />')}</p>`;
      if (items.length) html += `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
      para = [];
      items = [];
    };
    for (const line of block.split('\n')) {
      if (bullet.test(line)) {
        if (para.length) flush();
        items.push(line.replace(bullet, ''));
      } else if (line.trim()) {
        if (items.length) flush();
        para.push(line);
      }
    }
    flush();
  }
  return html;
}

function showLesson(index) {
  const lesson = course.lessons[index];
  $('lesson').classList.remove('hidden');
  $('lesson-count').textContent = `Lesson ${index + 1} of ${course.lessons.length}`;
  $('lesson-title').textContent = lesson.title;
  $('lesson-media').innerHTML = lesson.videoUrl
    ? `<video src="${esc(lesson.videoUrl)}" controls preload="metadata" playsinline></video>`
    : lesson.youtubeId
      ? `<div class="yt"><iframe src="https://www.youtube-nocookie.com/embed/${esc(lesson.youtubeId)}" title="${esc(lesson.title)}" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div>`
      : '';
  $('lesson-body').innerHTML = renderBody(lesson.body || '');
  $('lesson-tests').innerHTML = course.tests.filter((t) => t.lessonId === lesson.id).map(lessonTest).join('');
  const last = index === course.lessons.length - 1;
  $('btn-prev').disabled = index === 0;
  $('btn-next').textContent = last ? (course.quiz.length ? 'Done, go to the quiz' : course.exam ? 'Done, go to the exam' : 'Finish course') : 'Done, next lesson';
  $('btn-prev').onclick = () => (location.hash = `${course.id}/${course.lessons[index - 1].id}`);
  $('btn-next').onclick = () => {
    updateCourseProgress(course.id, (p) => ({ done: [...new Set([...p.done, lesson.id])] }));
    // Also on the server, so the trainer sees it and it follows the BP to another phone
    fetch(`${COURSES}/${course.id}/lessons/${encodeURIComponent(lesson.id)}/read`, { method: 'POST' }).catch(() => undefined);
    if (!last) location.hash = `${course.id}/${course.lessons[index + 1].id}`;
    else if (course.quiz.length) location.hash = `${course.id}/quiz`;
    else if (course.exam) location.hash = `${course.id}/exam`;
    else location.hash = '';
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/** The card of a lesson's test: what it is, how it went, and the button to it. */
function lessonTest(t) {
  const m = t.mine;
  const left = t.maxAttempts ? t.maxAttempts - m.attempts : Infinity;
  const open = m.lastStatus === 'in_progress';
  const waiting = ['grading', 'needs_review'].includes(m.lastStatus);
  const state = open
    ? 'You started this test. Your answers are saved.'
    : waiting
      ? 'Sent. Your answers are being checked.'
      : m.best !== undefined
        ? `${m.passed ? '✓ Passed' : 'Not passed yet'}. Your best score is ${Math.round(m.best)}%.`
        : m.attempts
          ? 'Sent.'
          : '';
  const again = left > 0 ? `<a class="btn ${m.passed ? '' : 'btn-ink'}" href="/exams#${esc(t.id)}">${open ? 'Go on with the test' : m.attempts ? 'Take it again' : 'Take the test'}</a>` : '';
  const last = m.lastId && !open ? `<a class="btn" href="/exams#attempt/${esc(m.lastId)}">See my result</a>` : '';
  return `<section class="lesson-test">
    <h3>${esc(t.title)}</h3>
    <p>${t.questionCount} question${t.questionCount === 1 ? '' : 's'}, pass mark ${t.passMark}%${t.hasScript ? '. Read the script before you start' : ''}${t.maxAttempts ? `. ${left > 0 ? `${left} of ${t.maxAttempts} attempts left` : 'No attempts left'}` : ''}.</p>
    ${state ? `<p class="lesson-test-state ${m.passed ? 'ok' : ''}">${state}</p>` : ''}
    <div class="lesson-test-foot">${open || !waiting ? again : ''}${last}</div>
  </section>`;
}

// ---------- the course exam ----------
/** The exam at the end of the course, made by the admin in the exam editor. */
const finalOf = (c) => (c.tests || []).find((t) => t.courseFinal);

function showFinal() {
  const t = finalOf(course);
  $('final').classList.remove('hidden');
  const kinds = Object.entries(t.types || {}).filter(([, n]) => n).map(([k, n]) => `${n} ${{ mcq: 'multiple choice', written: 'written', video: 'video' }[k]}`).join(', ');
  $('final-body').innerHTML = `<h2 class="lesson-title">${esc(t.title)}</h2>${t.description ? `<p>${esc(t.description)}</p>` : ''}${kinds ? `<p class="muted">${kinds}, ${t.totalMarks} marks.</p>` : ''}${lessonTest({ ...t, title: 'Your course exam' })}`;
}

// ---------- quiz ----------
function showQuiz() {
  $('quiz').classList.remove('hidden');
  $('quiz-result').classList.add('hidden');
  $('quiz-form').classList.remove('hidden');
  $('quiz-error').classList.add('hidden');
  $('quiz-intro').textContent = `${course.quiz.length} question${course.quiz.length === 1 ? '' : 's'}. You pass with ${course.passMark}% or more. You can try again as often as you like.`;
  quizAnswers = course.quiz.map(() => null);
  $('questions').innerHTML = course.quiz
    .map(
      (q, i) => `<li class="question">
        <fieldset>
          <legend>${i + 1}. ${esc(q.question)}</legend>
          ${q.options
            .map((o, j) => `<label class="option"><input type="radio" name="q${i}" value="${j}" /> <span>${esc(o)}</span></label>`)
            .join('')}
        </fieldset>
      </li>`,
    )
    .join('');
  $('questions').onchange = (e) => {
    const m = /^q(\d+)$/.exec(e.target.name || '');
    if (m) quizAnswers[Number(m[1])] = Number(e.target.value);
  };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$('quiz-form').onsubmit = async (e) => {
  e.preventDefault();
  const missing = quizAnswers.findIndex((a) => a === null);
  const fail = (message, el) => {
    $('quiz-error').textContent = message;
    $('quiz-error').classList.remove('hidden');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  if (missing >= 0) return fail(`Answer question ${missing + 1} too.`, $('questions').children[missing]);
  $('btn-submit-quiz').disabled = true;
  try {
    const r = await getJson(`${COURSES}/${course.id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bpName: me.name, answers: quizAnswers }),
    });
    updateCourseProgress(course.id, (p) => ({ passed: p.passed || r.passed, best: Math.max(p.best ?? 0, r.percent) }));
    showResult(r);
    if (r.passed) window.celebrate?.($('quiz-result'));
  } catch (err) {
    fail(err.message);
  } finally {
    $('btn-submit-quiz').disabled = false;
  }
};

function showResult(r) {
  $('quiz-form').classList.add('hidden');
  renderNav('quiz');
  $('quiz-result').classList.remove('hidden');
  $('quiz-result').innerHTML = `
    <div class="result-head ${r.passed ? 'pass' : 'fail'}">
      <p class="result-score"><b>${r.percent}%</b> ${r.score} of ${r.total} right</p>
      <p class="result-verdict">${r.passed ? 'You passed. Well done!' : `Not passed yet. You need ${r.passMark}%.`}</p>
    </div>
    <ol class="answers">${course.quiz
      .map((q, i) => {
        const res = r.results[i];
        return `<li class="${res.right ? 'right' : 'wrong'}">
          <p class="answer-q"><span class="mark" aria-hidden="true">${res.right ? '✓' : '✗'}</span> ${esc(q.question)}</p>
          ${res.right ? `<p class="answer-a">${esc(q.options[res.correct])}</p>` : `<p class="answer-a"><del>${esc(q.options[res.chosen])}</del> Right answer: <b>${esc(q.options[res.correct])}</b></p>`}
        </li>`;
      })
      .join('')}</ol>
    <div class="lesson-foot">
      <a class="btn" href="#">All courses</a>
      ${r.passed ? (course.exam ? `<a class="btn btn-ink" href="#${course.id}/exam">Go to the spoken exam</a>` : course.lessons.length ? `<a class="btn btn-ink" href="#${course.id}/practice">Practise this course</a>` : '') : '<button class="btn btn-ink" onclick="showQuiz()">Try again</button>'}
    </div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
window.showQuiz = showQuiz;

// ---------- practice ----------
const PRACTICE_TYPE = { mcq: 'Multiple choice', written: 'Written', video: 'Video' };
const PRACTICE_STATE = { in_progress: 'Not sent yet', grading: 'Being checked', needs_review: 'Not marked yet' };

async function showPractice() {
  const { id } = course;
  $('practice').classList.remove('hidden');
  practiceError('');
  $('pr-start').disabled = true;
  $('pr-start').textContent = 'Start practice';
  $('pr-left').textContent = '';
  $('pr-list').innerHTML = '';
  $('pr-types').classList.add('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (me.preview) return ($('pr-left').textContent = 'Only brand promoters can practise. You are signed in as admin.');
  let p;
  try {
    p = await getJson(`/api/practice?courseId=${encodeURIComponent(id)}`);
  } catch (e) {
    return course?.id === id && practiceError(e.message);
  }
  if (course?.id !== id) return; // another course was opened meanwhile
  const open = p.practices.some((x) => !x.lastId || x.lastStatus === 'in_progress');
  $('pr-start').disabled = !open && !p.left;
  // Nothing to choose while one is unfinished or when all are used
  $('pr-types').classList.toggle('hidden', open || !p.left);
  $('pr-start').textContent = open ? 'Go on with my practice' : p.practices.length ? 'Start the next practice' : 'Start practice';
  $('pr-left').textContent = p.left ? `${p.left} of ${p.limit} practice exams left` : open ? 'This is your last practice exam of this course' : `You have used all ${p.limit} practice exams of this course`;
  $('pr-start').onclick = () => startPractice(id);
  $('pr-list').innerHTML = p.practices.length
    ? `<h3 class="exam-h3">My practice exams</h3><ul class="pr-list">${p.practices
        .map((x, i) => {
          const state = x.lastStatus === 'done' ? `<b>${Math.round(x.percent ?? 0)}%</b>` : PRACTICE_STATE[x.lastStatus] || 'Not started';
          const sent = x.lastId && x.lastStatus !== 'in_progress';
          return `<li><span>Practice ${p.practices.length - i}<small>${x.types.length > 1 ? 'All three' : PRACTICE_TYPE[x.types[0]]}, ${fmtDate(x.createdAt)}</small></span><span>${state}</span>${sent ? `<a class="btn" href="/exams#attempt/${esc(x.lastId)}">See the result</a>` : ''}</li>`;
        })
        .join('')}</ul>`
    : '';
}

function practiceError(message) {
  $('pr-error').textContent = message;
  $('pr-error').classList.toggle('hidden', !message);
}

async function startPractice(courseId) {
  const label = $('pr-start').textContent;
  const left = $('pr-left').textContent;
  practiceError('');
  $('pr-start').disabled = true;
  $('pr-types').disabled = true;
  $('pr-start').textContent = 'One moment…';
  $('pr-left').innerHTML = '<span class="tx-spinner" aria-hidden="true"></span> The AI is preparing your questions. This can take up to a minute.';
  try {
    const s = await getJson('/api/practice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ courseId, type: document.querySelector('[name=pr-type]:checked').value }) });
    location.href = `/exams#attempt/${s.id}`;
  } catch (e) {
    practiceError(e.message);
    $('pr-start').disabled = false;
    $('pr-start').textContent = label;
    $('pr-left').textContent = left;
  } finally {
    $('pr-types').disabled = false;
  }
}

// Coming back with the browser's Back button: show the new state, not the one from before
window.addEventListener('pageshow', (e) => e.persisted && me && route());

bpReady.then((bp) => {
  me = bp;
  route();
});
