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

/** Attendance: the button, when it opens, or when it was done; then the way to the event test. */
function checkInHtml(e) {
  const t = e.task;
  const test = e.test ? `<a class="btn btn-ink" href="/exams#event/${esc(e.id)}">${e.test.liveSent ? 'See my event test' : 'Take my event test'}</a>` : '';
  if (t.checkedInAt) {
    return `<div class="ev-checkin done"><p><b>Checked in</b> ${fmtDate(t.checkedInAt)}${typeof t.checkInDistanceM === 'number' ? `, ${t.checkInDistanceM} m from the place` : ''}</p>${test}</div>`;
  }
  if (!e.checkIn || e.endsOn < today()) return '';
  if (!e.checkIn.open) return `<div class="ev-checkin"><p class="muted">${esc(e.checkIn.reason)}</p></div>`;
  return `<div class="ev-checkin"><p>${e.checkIn.needsPlace ? `Check in when you are at the event place (within ${e.checkIn.radiusM} m). Your phone shares its location once.` : 'Check in when you arrive. Your phone shares its location once.'}${e.test ? ' Then take your event test.' : ''}</p>
    <button class="btn btn-ink" onclick="checkIn('${esc(e.id)}', this)">Check in here</button></div>`;
}

/** The phone's location, once. */
function where() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This phone cannot share its location. Try another browser.'));
    navigator.geolocation.getCurrentPosition(resolve, (err) => reject(new Error(err.code === 1 ? 'Location is blocked for this site. Allow location in your browser settings, then press Check in again.' : 'Your location could not be found. Go outside or near a window, then press Check in again.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}

window.checkIn = async (id, button) => {
  const li = $('ev-' + id);
  const error = li.querySelector('.error');
  error.classList.add('hidden');
  button.disabled = true;
  button.textContent = 'Finding your location…';
  try {
    const pos = await where();
    button.textContent = 'Checking in…';
    const saved = await call(`/api/events/${encodeURIComponent(id)}/check-in`, { method: 'POST', body: { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy } });
    events = events.map((e) => (e.id === id ? saved : e));
    li.outerHTML = card(saved);
    window.celebrate?.($('ev-' + id).querySelector('.ev-checkin'));
    $('ev-' + id).querySelector('.ev-checkin a, .ev-checkin button, button')?.focus({ preventScroll: true });
  } catch (err) {
    error.textContent = err.message;
    error.classList.remove('hidden');
    button.disabled = false;
    button.textContent = 'Check in here';
  }
};

function card(e) {
  const t = e.task;
  const id = esc(e.id);
  const times = [t.startedAt && `Started ${fmtDate(t.startedAt)}`, t.doneAt && `Done ${fmtDate(t.doneAt)}`].filter(Boolean).join(', ');
  return `<li class="panel-card ev-card" id="ev-${id}">
    <div class="ev-head"><h3>${esc(e.title)}</h3><span class="ev-status ${t.status}">${STATUS[t.status]}</span></div>
    <p class="ev-meta"><b>${fmtDays(e.startsOn, e.endsOn)}${e.startsAt ? `, from ${esc(e.startsAt)}` : ''}</b>${e.place ? `, ${esc(e.place)}` : ''}${e.location ? ` <a class="go-link" href="https://www.google.com/maps/dir/?api=1&destination=${e.location.lat},${e.location.lng}" target="_blank" rel="noopener">Directions</a>` : ''}</p>
    ${checkInHtml(e)}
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
