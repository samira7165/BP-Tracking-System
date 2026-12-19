// Spoken exam on the learning page: the BP records an answer, the AI checks it.
// Uses course, courseProgress(), updateCourseProgress(), renderNav(), getJson() from learn.js.
let examStream = null;
let examRecorder = null;
let examChunks = [];
let examBlob = null;
let examPoll = null;
let examTimer = null;

const RATING_LABEL = { good: 'Good', fair: 'Fair', poor: 'Poor' };
const DELIVERY = { clarity: 'Clarity', confidence: 'Confidence', pace: 'Pace', fillerWords: 'Filler words' };
const BODY = { gestures: 'Gestures', expression: 'Facial expression', posture: 'Posture', eyeContact: 'Eye contact' };

function examMime() {
  const types = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}

function setExamState(state) {
  // off | ready | recording | review | sending | waiting | result
  $('exam').dataset.state = state;
  $('exam-record').disabled = state !== 'ready';
  $('exam-stop').disabled = state !== 'recording';
  $('exam-send').disabled = state !== 'review';
  $('exam-retake').disabled = !['review', 'result', 'waiting'].includes(state) || state === 'waiting';
}

function showExam() {
  $('exam').classList.remove('hidden');
  const e = course.exam;
  $('exam-task').textContent = e.task;
  $('exam-points').innerHTML = e.points.map((p) => `<li>${esc(p)}</li>`).join('');
  $('exam-points-wrap').classList.toggle('hidden', !e.points.length);
  $('exam-pass').textContent = `You pass with ${e.passMark} out of 100 or more.`;
  try {
    $('exam-name').value ||= localStorage.getItem('sc_speaker') || '';
  } catch {}
  $('exam-error').classList.add('hidden');
  $('exam-result').classList.add('hidden');
  // The last exam from this device: still being checked, or its result. "Record again" starts a new one.
  const last = courseProgress(course.id).exam;
  if (last) return watchExam(last.id);
  setExamState(examStream ? 'ready' : 'off');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function examError(message) {
  $('exam-error').textContent = message;
  $('exam-error').classList.toggle('hidden', !message);
}

$('exam-camera').onclick = async () => {
  examError('');
  try {
    examStream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: true });
    const v = $('exam-video');
    v.srcObject = examStream;
    v.muted = true;
    v.controls = false;
    setExamState('ready');
  } catch (e) {
    examError(e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow the camera and microphone for this site, then try again.' : 'Could not open the camera: ' + e.message);
  }
};

$('exam-record').onclick = () => {
  examChunks = [];
  const mimeType = examMime();
  examRecorder = new MediaRecorder(examStream, mimeType ? { mimeType } : undefined);
  examRecorder.ondataavailable = (e) => e.data.size && examChunks.push(e.data);
  examRecorder.onstop = () => {
    const type = (examRecorder.mimeType || 'video/webm').split(';')[0];
    examBlob = new File(examChunks, type.includes('mp4') ? 'exam.mp4' : 'exam.webm', { type });
    const v = $('exam-video');
    v.srcObject = null;
    v.src = URL.createObjectURL(examBlob);
    v.muted = false;
    v.controls = true;
    setExamState('review');
  };
  examRecorder.start(1000);
  const started = Date.now();
  $('exam-time').textContent = '00:00';
  examTimer = setInterval(() => ($('exam-time').textContent = fmtTime((Date.now() - started) / 1000)), 500);
  setExamState('recording');
};

$('exam-stop').onclick = () => {
  examRecorder?.stop();
  clearInterval(examTimer);
};

$('exam-file').onchange = (e) => {
  const f = e.target.files[0];
  if (!f) return;
  examBlob = f;
  const v = $('exam-video');
  v.srcObject = null;
  v.src = URL.createObjectURL(f);
  v.muted = false;
  v.controls = true;
  setExamState('review');
};

$('exam-retake').onclick = () => {
  examBlob = null;
  $('exam-file').value = '';
  $('exam-result').classList.add('hidden');
  examError('');
  const v = $('exam-video');
  v.removeAttribute('src');
  v.controls = false;
  v.muted = true;
  v.srcObject = examStream;
  setExamState(examStream ? 'ready' : 'off');
};

$('exam-send').onclick = () => {
  const name = $('exam-name').value.trim();
  if (!name) {
    examError('Enter your name first.');
    return $('exam-name').focus();
  }
  try {
    localStorage.setItem('sc_speaker', name);
  } catch {}
  examError('');
  const form = new FormData();
  form.append('bpName', name);
  form.append('video', examBlob, examBlob.name || 'exam.webm');
  setExamState('sending');
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${COURSES}/${course.id}/exam`);
  xhr.upload.onprogress = (e) => e.lengthComputable && ($('exam-status').textContent = `Sending… ${Math.round((e.loaded / e.total) * 100)}%`);
  xhr.onload = () => {
    let body = {};
    try {
      body = JSON.parse(xhr.responseText);
    } catch {}
    if (xhr.status >= 300) {
      setExamState('review');
      $('exam-status').textContent = '';
      return examError(xhr.status === 413 ? 'This video is too big. Record a shorter answer.' : errorText(body, 'Sending did not work. Try again.'));
    }
    updateCourseProgress(course.id, () => ({ exam: { id: body.id, finished: false } }));
    watchExam(body.id);
  };
  xhr.onerror = () => {
    setExamState('review');
    examError('Sending did not work. Check your internet connection, then try again.');
  };
  xhr.send(form);
};

/** Asks the server every few seconds until the exam has been checked. */
function watchExam(id) {
  clearTimeout(examPoll);
  setExamState('waiting');
  const courseId = course.id;
  const tick = async () => {
    if (course?.id !== courseId || $('exam').classList.contains('hidden')) return;
    let r;
    try {
      r = await getJson(`${COURSES}/${courseId}/exam/${encodeURIComponent(id)}`);
    } catch (e) {
      if (/does not exist/.test(e.message)) {
        updateCourseProgress(courseId, () => ({ exam: null }));
        return setExamState(examStream ? 'ready' : 'off');
      }
      $('exam-status').textContent = 'Lost the connection. Trying again…';
      examPoll = setTimeout(tick, 4000);
      return;
    }
    if (r.status === 'checking') {
      $('exam-status').textContent = r.queue?.ahead
        ? `Sent. ${r.queue.ahead} ahead of you in the queue, then the AI checks your answer.`
        : 'Sent. The AI is checking what you said, how you said it and your body language…';
      examPoll = setTimeout(tick, 3000);
      return;
    }
    updateCourseProgress(courseId, (p) => ({
      exam: { id, finished: true },
      examPassed: p.examPassed || r.result?.passed === true,
      examBest: Math.max(p.examBest ?? 0, r.result?.score ?? 0),
    }));
    $('exam-status').textContent = '';
    renderNav('exam');
    if (r.status === 'retake') {
      setExamState('result');
      return examError(r.message);
    }
    showExamResult(r);
  };
  tick();
}

function ratingRows(group, labels) {
  return Object.entries(labels)
    .filter(([k]) => group?.[k])
    .map(([k, label]) => `<div><dt>${label}</dt><dd><span class="rating ${esc(group[k].rating)}">${RATING_LABEL[group[k].rating] || ''}</span> ${esc(group[k].note)}</dd></div>`)
    .join('');
}

function showExamResult(r) {
  setExamState('result');
  const el = $('exam-result');
  el.classList.remove('hidden');
  if (r.status !== 'done') {
    el.innerHTML = '<div class="result-head"><p class="result-verdict">Your exam was sent. Your trainer will look at the result.</p></div>';
    return;
  }
  const x = r.result;
  const s = x.stats || {};
  el.innerHTML = `
    <div class="result-head ${x.passed ? 'pass' : 'fail'}">
      <p class="result-score"><b>${x.score}</b> out of 100</p>
      <p class="result-verdict">${x.passed ? 'You passed the exam. Well done!' : `Not passed yet. You need ${x.passMark}.`}</p>
      <p>${esc(x.summary)}</p>
    </div>
    ${x.content?.points?.length ? `<h3 class="exam-h3">What you covered</h3><ul class="answers">${x.content.points
      .map((p) => `<li class="${p.covered ? 'right' : 'wrong'}"><p class="answer-q"><span class="mark" aria-hidden="true">${p.covered ? '✓' : '✗'}</span> ${esc(p.point)}</p>${p.note ? `<p class="answer-a">${esc(p.note)}</p>` : ''}</li>`)
      .join('')}</ul>` : ''}
    <h3 class="exam-h3">How you spoke</h3>
    <p class="exam-stats">${s.wordsPerMinute ? `${s.wordsPerMinute} words per minute · ` : ''}${s.fillerCount} filler word${s.fillerCount === 1 ? '' : 's'}${s.durationSec ? ` · ${fmtTime(s.durationSec)} long` : ''}</p>
    <dl class="rp-aspects">${ratingRows(x.delivery, DELIVERY)}</dl>
    <h3 class="exam-h3">Your body language</h3>
    <dl class="rp-aspects">${ratingRows(x.bodyLanguage, BODY)}</dl>
    <div class="rp-lists rp-lists-look">${listSection('You did well', (x.strengths || []).map(esc))}${listSection('Next time', (x.improvements || []).map(esc))}</div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.showExam = showExam;
