// A brand promoter's events: where, when, their task, and how far it is.
// Uses $, esc, errorText, fmtDate from report.js and bpReady, goSignIn from bp.js.
const STATUS = { assigned: 'Not started', started: 'Started', done: 'Done' };
const REC_STATUS = { checking: 'Being checked', received: 'Sent', retake: 'Record again' };
let events = [];
let recordings = [];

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
  const section = (title, list, now) => (list.length ? `<h2 class="ev-group">${title}</h2><ul class="ev-list${now ? ' ev-now' : ''}">${list.map(card).join('')}</ul>` : '');
  $('events').innerHTML = events.length
    ? section('Today', running, true) + section('Coming up', coming) + section('Past', past)
    : '<div class="empty"><p><b>No events yet</b></p><p>When your admin puts you on an event, you see it here with your task.</p></div>';
}

/** Every recording of this BP: day and time, event, script, length, and whether it arrived. */
function renderTimetable() {
  $('timetable').classList.remove('hidden');
  $('timetable-list').innerHTML = recordings.length
    ? `<table class="ev-times"><thead><tr><th>Recorded</th><th>Event</th><th>Script</th><th>Length</th><th>Status</th></tr></thead><tbody>${recordings
        .map(
          (r) => `<tr><td data-l="Recorded" class="num">${fmtDate(r.createdAt)}</td><td data-l="Event">${r.eventTitle ? esc(r.eventTitle) : '<span class="muted">No event</span>'}</td>
            <td data-l="Script">${esc(r.title || 'Untitled')}</td><td data-l="Length" class="num">${r.durationSec ? fmtTime(r.durationSec) : '–'}${r.mode === 'audio' ? ' audio' : ''}</td>
            <td data-l="Status"><span class="ev-status ${r.status === 'received' ? 'done' : r.status === 'retake' ? 'retake' : ''}">${REC_STATUS[r.status]}</span>${r.message ? `<small class="ev-why">${esc(r.message)}</small>` : ''}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="empty">You have not recorded anything yet.</p>';
}

/** "2 recordings, last one 21 Dec 2026, 6:42 PM" */
function recordedLine(id) {
  const own = recordings.filter((r) => r.eventId === id);
  return own.length ? `${own.length} recording${own.length === 1 ? '' : 's'}, last one ${fmtDate(own[0].createdAt)}` : 'No recording for this event yet';
}

function card(e) {
  const t = e.task;
  const id = esc(e.id);
  const times = [t.startedAt && `Started ${fmtDate(t.startedAt)}`, t.doneAt && `Done ${fmtDate(t.doneAt)}`].filter(Boolean).join(', ');
  return `<li class="panel-card ev-card" id="ev-${id}">
    <div class="ev-head"><h3>${esc(e.title)}</h3><span class="ev-status ${t.status}">${STATUS[t.status]}</span></div>
    <p class="ev-meta"><b>${fmtDays(e.startsOn, e.endsOn)}</b>${e.place ? `, ${esc(e.place)}` : ''}</p>
    ${e.description ? `<p class="ev-text">${esc(e.description)}</p>` : ''}
    <div class="ev-task"><h4>Your task</h4><p class="ev-text">${esc(t.task)}</p></div>
    <div class="ev-rec"><p class="muted small">${times ? `${times}<br />` : ''}${recordedLine(e.id)}</p>${e.endsOn >= today() ? `<a class="btn" href="/?event=${id}">Record for this event</a>` : ''}</div>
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
    [events, recordings] = await Promise.all([call('/api/events'), call('/api/recordings')]);
    render();
    renderTimetable();
  } catch (e) {
    $('events').innerHTML = '';
    $('load-error').textContent = e.message;
    $('load-error').classList.remove('hidden');
  }
});
