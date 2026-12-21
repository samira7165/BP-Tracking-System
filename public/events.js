// A brand promoter's events: where, when, their task, and how far it is.
// Uses $, esc, errorText, fmtDate from report.js and bpReady, goSignIn from bp.js.
const STATUS = { assigned: 'Not started', started: 'Started', done: 'Done' };
let events = [];

async function call(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (res.status === 401) goSignIn();
  if (!res.ok) throw new Error(errorText(data, 'Something went wrong. Try again.'));
  return data;
}

/** Today on this phone, as 2026-12-31. */
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function render() {
  const now = today();
  const running = events.filter((e) => e.startsOn <= now && e.endsOn >= now);
  const coming = events.filter((e) => e.startsOn > now);
  const past = events.filter((e) => e.endsOn < now).reverse();
  const section = (title, list) => (list.length ? `<h2 class="ev-group">${title}</h2><ul class="ev-list">${list.map(card).join('')}</ul>` : '');
  $('events').innerHTML = events.length
    ? section('Today', running) + section('Coming up', coming) + section('Past', past)
    : '<div class="empty"><p><b>No events yet</b></p><p>When your admin puts you on an event, you see it here with your task.</p></div>';
}

function card(e) {
  const t = e.task;
  const id = esc(e.id);
  const when = t.status === 'done' && t.doneAt ? ` on ${fmtDate(t.doneAt)}` : t.status === 'started' && t.startedAt ? ` on ${fmtDate(t.startedAt)}` : '';
  return `<li class="panel-card ev-card" id="ev-${id}">
    <div class="ev-head"><h3>${esc(e.title)}</h3><span class="ev-status ${t.status}">${STATUS[t.status]}</span></div>
    <p class="ev-meta"><b>${fmtDays(e.startsOn, e.endsOn)}</b>${e.place ? ` · ${esc(e.place)}` : ''}</p>
    ${e.description ? `<p class="ev-text">${esc(e.description)}</p>` : ''}
    <div class="ev-task"><h4>Your task</h4><p class="ev-text">${esc(t.task)}</p></div>
    ${when ? `<p class="muted small">${STATUS[t.status]}${when}</p>` : ''}
    <div class="field"><label for="note-${id}">Note for your admin (optional)</label><textarea id="note-${id}" rows="2" maxlength="1000" placeholder="For example: 40 customers signed up">${esc(t.note || '')}</textarea></div>
    <p class="error hidden" role="alert"></p>
    <div class="ev-foot">${
      t.status === 'assigned'
        ? `<button class="btn btn-ink" onclick="setTask('${id}', 'started', this)">Start my task</button><button class="btn" onclick="setTask('${id}', 'done', this)">Mark as done</button>`
        : t.status === 'started'
          ? `<button class="btn btn-ink" onclick="setTask('${id}', 'done', this)">Mark as done</button><button class="btn" onclick="setTask('${id}', 'started', this)">Save note</button>`
          : `<button class="btn" onclick="setTask('${id}', 'done', this)">Save note</button><button class="link" onclick="setTask('${id}', 'started', this)">Not done yet</button>`
    }</div>
  </li>`;
}

window.setTask = async (id, status, button) => {
  const li = $('ev-' + id);
  const error = li.querySelector('.error');
  const buttons = li.querySelectorAll('button');
  error.classList.add('hidden');
  buttons.forEach((b) => (b.disabled = true));
  const label = button.textContent;
  button.textContent = 'Saving…';
  try {
    const saved = await call(`/api/events/${encodeURIComponent(id)}/status`, { method: 'PUT', body: { status, note: $('note-' + id).value } });
    events = events.map((e) => (e.id === id ? saved : e));
    // Only this card is drawn again, so a note typed in another one is kept
    li.outerHTML = card(saved);
    $('ev-' + id).querySelector('button').focus({ preventScroll: true });
  } catch (err) {
    error.textContent = err.message;
    error.classList.remove('hidden');
    buttons.forEach((b) => (b.disabled = false));
    button.textContent = label;
  }
};

bpReady.then(async () => {
  try {
    events = await call('/api/events');
    render();
  } catch (e) {
    $('events').innerHTML = '';
    $('load-error').textContent = e.message;
    $('load-error').classList.remove('hidden');
  }
});
