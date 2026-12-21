// Admin: events, who works on them and how far they are.
// Uses api(), toast(), confirmAction(), $, esc(), fmtDate(), fmtDays(), icon() and loadBps(), bpList from the other admin scripts.
const EV_API = '/api/admin/events';
const EV_STATUS = { assigned: 'Not started', started: 'Started', done: 'Done' };
let editingEvent = null;
let eventDirty = false;

// ---------- list ----------
async function showEvents() {
  let list;
  try {
    list = await api(EV_API);
  } catch (e) {
    $('events').innerHTML = `<p class="empty">Could not load the events: ${esc(e.message)}</p>`;
    return;
  }
  $('events-summary').textContent = list.length ? `${list.length} event${list.length === 1 ? '' : 's'}` : '';
  $('events').innerHTML = list.length
    ? `<table><thead><tr><th>Event</th><th>When</th><th>Brand promoters</th><th>Progress</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${list
        .map(
          (e) => `<tr><td class="cell-main"><a class="row-title" href="#events/${esc(e.id)}">${esc(e.title)}</a><span class="excerpt">${esc(e.place)}</span></td>
            <td data-l="When" class="num">${fmtDays(e.startsOn, e.endsOn)}</td><td data-l="Brand promoters" class="num">${e.people || '–'}</td>
            <td data-l="Progress">${e.people ? `${e.done} of ${e.people} done${e.started ? `, ${e.started} started` : ''}` : '<span class="muted">Nobody assigned</span>'}</td>
            <td class="cell-actions"><a class="link" href="#events/${esc(e.id)}">Open</a></td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<div class="empty"><p><b>No events yet</b></p><p>Make an event, put brand promoters on it and give each one a task.</p><a class="btn btn-ink" href="#events/new">New event</a></div>';
}

// ---------- one event ----------
async function openEvent(id) {
  const el = $('event-editor');
  eventDirty = false;
  el.innerHTML = '<p class="empty">Loading…</p>';
  try {
    const [event] = await Promise.all([id === 'new' ? { title: '', place: '', description: '', startsOn: '', endsOn: '', tasks: [] } : api(`${EV_API}/${encodeURIComponent(id)}`), loadBps()]);
    editingEvent = event;
  } catch (e) {
    el.innerHTML = `<p class="empty">Could not load the event: ${esc(e.message)}</p>`;
    return;
  }
  renderEvent();
}

function setEventDirty(on = true) {
  eventDirty = on;
  $('event-savebar')?.classList.toggle('show', on || !editingEvent.id);
}

function readEvent() {
  const e = editingEvent;
  for (const k of ['title', 'place', 'description', 'startsOn', 'endsOn']) e[k] = $(`ev-${k}`).value;
  e.tasks.forEach((t, i) => (t.task = $(`ev-task-${i}`).value));
}

function renderEvent() {
  const e = editingEvent;
  const done = e.tasks.filter((t) => t.status === 'done').length;
  $('event-editor').innerHTML = `
    <div class="view-head"><div><h1>${e.id ? esc(e.title || 'Event') : 'New event'}</h1><p class="view-sub">${e.id ? `${fmtDays(e.startsOn, e.endsOn)} · ${done} of ${e.tasks.length} done` : ''}</p></div></div>
    <form id="event-form" novalidate>
      <section class="panel">
        <div class="panel-head"><h2>About the event</h2></div>
        <div class="field"><label for="ev-title">Name</label><input id="ev-title" maxlength="200" value="${esc(e.title)}" placeholder="For example: Cashback week, Gazipur" /></div>
        <div class="field"><label for="ev-place">Place</label><input id="ev-place" maxlength="300" value="${esc(e.place)}" /></div>
        <div class="ce-row ev-days">
          <div class="field"><label for="ev-startsOn">First day</label><input id="ev-startsOn" type="date" value="${esc(e.startsOn)}" /></div>
          <div class="field"><label for="ev-endsOn">Last day</label><input id="ev-endsOn" type="date" value="${esc(e.endsOn)}" /><p class="field-help">Empty = one day</p></div>
        </div>
        <div class="field"><label for="ev-description">Details for everyone (optional)</label><textarea id="ev-description" rows="3" maxlength="5000">${esc(e.description)}</textarea></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Brand promoters and tasks</h2><p class="key-status">${e.tasks.length || ''}</p></div>
        <div class="field"><label for="ev-search">Add a brand promoter</label><input id="ev-search" type="search" autocomplete="off" placeholder="Type a name, mobile or district" /></div>
        <ul id="ev-found" class="ev-found"></ul>
        ${e.tasks.length ? `<ol class="edit-list">${e.tasks.map(personHtml).join('')}</ol>` : '<p class="empty slim">Nobody is on this event yet.</p>'}
      </section>
      ${e.id ? '<section class="panel"><div class="panel-head"><h2>Timetable</h2><p class="key-status" id="ev-rec-count"></p></div><p class="panel-text">Every recording made for this event, newest first.</p><div id="ev-recordings"><p class="empty slim">Loading…</p></div></section>' : ''}
      ${e.id ? '<section class="panel danger-zone"><div class="panel-head"><h2>Delete event</h2><button type="button" class="btn btn-danger" onclick="deleteEvent()">Delete event</button></div></section>' : ''}
      <div id="event-savebar" class="savebar ${eventDirty || !e.id ? 'show' : ''}"><span>${e.id ? 'Unsaved changes' : 'New event'}</span><span id="event-save-error" class="savebar-error" role="alert"></span><button class="btn btn-mark" id="btn-save-event">Save event</button></div>
    </form>`;
  $('event-form').oninput = (x) => (x.target.id === 'ev-search' ? findPeople() : setEventDirty());
  // Enter in the search box must not save the event
  $('ev-search').onkeydown = (x) => {
    if (x.key === 'Enter') x.preventDefault();
  };
  $('event-form').onsubmit = saveEvent;
  findPeople();
  if (e.id) showEventRecordings(e.id);
}

/** Who recorded what and when for this event. */
async function showEventRecordings(id) {
  let list;
  let error = '';
  try {
    list = await api(`/api/admin/recordings?eventId=${encodeURIComponent(id)}`);
  } catch (e) {
    error = e.message;
  }
  if (editingEvent?.id !== id || !$('ev-recordings')) return; // moved on meanwhile
  $('ev-rec-count').textContent = list?.length || '';
  $('ev-recordings').innerHTML = error
    ? `<p class="empty slim">Could not load the recordings: ${esc(error)}</p>`
    : list.length
      ? `<table class="ev-times"><thead><tr><th>Recorded</th><th>Brand promoter</th><th>Script</th><th>Length</th><th>Result</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${list
          .map(
            (r) => `<tr><td data-l="Recorded" class="num">${fmtDate(r.createdAt)}</td><td data-l="Brand promoter">${esc(r.speaker || 'No name given')}</td><td data-l="Script">${esc(r.title || 'Untitled')}</td>
              <td data-l="Length" class="num">${r.durationSec ? fmtTime(r.durationSec) : '–'}${r.mode === 'audio' ? ' audio' : ''}</td><td data-l="Result">${resultCell(r)}</td><td class="cell-actions"><a class="link" href="#recordings/${esc(r.id)}">View</a></td></tr>`,
          )
          .join('')}</tbody></table>`
      : '<p class="empty slim">Nobody has recorded for this event yet.</p>';
}

function personHtml(t, i) {
  return `<li class="edit-item">
    <div class="edit-head"><b>${esc(t.bpName)} <small class="muted">${esc(t.phone)} · ${esc(t.district)}${t.blocked ? ' · account blocked' : ''}</small></b><span>
      ${t.status ? `<span class="ev-status ${t.status}">${EV_STATUS[t.status]}</span>` : ''}<button type="button" class="link link-danger" onclick="removePerson(${i})">Remove</button></span></div>
    <div class="field"><label for="ev-task-${i}">Task</label><textarea id="ev-task-${i}" rows="2" maxlength="2000" placeholder="What this person has to do">${esc(t.task)}</textarea></div>
    ${t.note ? `<p class="ev-note"><b>Note:</b> ${esc(t.note)}</p>` : ''}
    ${t.doneAt || t.startedAt ? `<p class="muted small">${t.startedAt ? `Started ${fmtDate(t.startedAt)}` : ''}${t.doneAt ? ` · Done ${fmtDate(t.doneAt)}` : ''}</p>` : ''}
  </li>`;
}

/** Approved people who are not on the event yet. */
function findPeople() {
  const text = $('ev-search').value.trim().toLowerCase();
  const free = bpList.filter((b) => b.status === 'approved' && !editingEvent.tasks.some((t) => t.bpId === b.id));
  const found = free.filter((b) => !text || `${b.name} ${b.phone} ${b.district} ${b.division}`.toLowerCase().includes(text));
  $('ev-found').innerHTML = found.length
    ? found.slice(0, 6).map((b) => `<li><button type="button" class="btn" onclick="addPerson('${esc(b.id)}')">${icon('plus')}${esc(b.name)} <small class="muted">${esc(b.district)}</small></button></li>`).join('') + (found.length > 6 ? `<li class="muted">and ${found.length - 6} more: type to search</li>` : '')
    : `<li class="muted">${free.length ? 'Nobody found.' : bpList.some((b) => b.status === 'approved') ? 'Everyone is on this event.' : 'No approved brand promoters yet. Approve them on the Promoters page.'}</li>`;
}

window.addPerson = (id) => {
  readEvent();
  const b = bpList.find((x) => x.id === id);
  // Often several people do the same: start from the last task
  editingEvent.tasks.push({ bpId: b.id, bpName: b.name, phone: b.phone, district: b.district, division: b.division, task: editingEvent.tasks.at(-1)?.task ?? '' });
  setEventDirty();
  renderEvent();
  $(`ev-task-${editingEvent.tasks.length - 1}`).focus();
};

window.removePerson = async (i) => {
  const t = editingEvent.tasks[i];
  if (t.status && t.status !== 'assigned' && !(await confirmAction(`Take ${t.bpName} off this event?`, 'Their progress and note are deleted when you save.', 'Remove'))) return;
  readEvent();
  editingEvent.tasks.splice(i, 1);
  setEventDirty();
  renderEvent();
};

async function saveEvent(x) {
  x.preventDefault();
  readEvent();
  const e = editingEvent;
  $('event-save-error').textContent = '';
  $('btn-save-event').disabled = true;
  try {
    const body = { title: e.title, place: e.place, description: e.description, startsOn: e.startsOn, endsOn: e.endsOn, tasks: e.tasks.map(({ bpId, task }) => ({ bpId, task })) };
    const saved = await api(e.id ? `${EV_API}/${e.id}` : EV_API, { method: e.id ? 'PUT' : 'POST', body });
    if (!e.id) history.replaceState(null, '', `#events/${saved.id}`), (lastHash = location.hash);
    editingEvent = saved;
    eventDirty = false;
    renderEvent();
    toast('Event saved');
  } catch (err) {
    $('event-save-error').textContent = err.message;
    $('btn-save-event').disabled = false;
  }
}

window.deleteEvent = async () => {
  if (!(await confirmAction('Delete this event?', 'Brand promoters no longer see it, and their tasks and notes are deleted. Recordings stay, but no longer say which event they were for. You cannot undo this.'))) return;
  try {
    await api(`${EV_API}/${editingEvent.id}`, { method: 'DELETE' });
    eventDirty = false;
    toast('Event deleted');
    location.hash = '#events';
  } catch (e) {
    toast(e.message, true);
  }
};

window.addEventListener('beforeunload', (x) => {
  if (eventDirty) x.preventDefault();
});
