// Practice: the brand promoter says what to practise, the AI makes the questions.
// Answering and the result are on the exams page (/exams#attempt/<id>).
// Uses $, esc, errorText, fmtDate from report.js and bpReady, goSignIn from bp.js.
const MOST = { mcq: 10, written: 5, video: 3 };
const START = { mcq: 3, written: 1, video: 1 };
let making = false;

async function call(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (res.status === 401) goSignIn();
  if (!res.ok) throw new Error(errorText(data, 'Something went wrong. Try again.'));
  return data;
}

function showError(id, message) {
  $(id).textContent = message || '';
  $(id).classList.toggle('hidden', !message);
}

const STATE = { in_progress: 'Not finished', grading: 'Being marked', needs_review: 'Not marked yet' };

function rowHtml(p) {
  const score = p.best === undefined ? STATE[p.lastStatus] || '' : `Best ${Math.round(p.best)}%`;
  const open = p.lastId ? `/exams#attempt/${esc(p.lastId)}` : `/exams#${esc(p.id)}`;
  return `<li class="panel-card pr-item">
    <div class="ev-head"><h3>${esc(p.title)}</h3>${score ? `<span class="ev-status ${p.best >= 60 ? 'done' : ''}">${score}</span>` : ''}</div>
    <p class="ev-meta">${fmtDate(p.createdAt)} · ${p.questionCount} question${p.questionCount === 1 ? '' : 's'}</p>
    <p class="ev-text">${esc(p.topic)}</p>
    <div class="ev-foot"><a class="btn" href="${open}">${p.lastStatus === 'in_progress' ? 'Go on' : 'See the result'}</a>
      ${p.lastStatus !== 'in_progress' && p.lastStatus !== 'grading' ? `<a class="btn" href="/exams#${esc(p.id)}">Same questions again</a>` : ''}
      <button class="link link-danger" onclick="removePractice('${esc(p.id)}')">Delete</button></div>
  </li>`;
}

async function load() {
  const data = await call('/api/practice');
  $('pr-history').classList.toggle('hidden', !data.practices.length);
  $('pr-list').innerHTML = data.practices.map(rowHtml).join('');
  $('pr-start').disabled = making || !data.left;
  if (!making) $('pr-status').textContent = data.left ? `You can make ${data.left} more today.` : `You made ${data.limit} practice exams today. Try again tomorrow, or repeat one below.`;
}

window.removePractice = async (id) => {
  if (!confirm('Delete this practice exam with your answers and videos?')) return;
  try {
    await call(`/api/practice/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await load();
  } catch (e) {
    showError('load-error', e.message);
  }
};

$('practice-form').onsubmit = async (e) => {
  e.preventDefault();
  showError('pr-error');
  const body = { topic: $('pr-topic').value, language: $('pr-language').value };
  for (const k of Object.keys(MOST)) body[k] = Number($(`pr-${k}`).value);
  if (body.topic.trim().length < 3) {
    showError('pr-error', 'Tell what you want to practise.');
    return $('pr-topic').focus();
  }
  making = true;
  $('pr-start').disabled = true;
  $('pr-status').innerHTML = '<span class="tx-spinner" aria-hidden="true"></span> The AI is writing your questions. This can take up to a minute…';
  try {
    const s = await call('/api/practice', { method: 'POST', body });
    location.href = `/exams#attempt/${s.id}`;
  } catch (err) {
    making = false;
    $('pr-start').disabled = false;
    $('pr-status').textContent = '';
    showError('pr-error', err.message);
  }
};

for (const [k, max] of Object.entries(MOST)) {
  $(`pr-${k}`).innerHTML = Array.from({ length: max + 1 }, (_, n) => `<option ${n === START[k] ? 'selected' : ''}>${n}</option>`).join('');
}
// Coming back with the browser's Back button: the page can still say "writing your questions"
window.addEventListener('pageshow', (e) => e.persisted && location.reload());

bpReady.then((bp) => {
  if (bp.preview) {
    $('pr-start').disabled = true;
    $('pr-status').textContent = 'You are signed in as admin. Sign in as a brand promoter to practise.';
    return;
  }
  load().catch((e) => showError('load-error', e.message));
});
