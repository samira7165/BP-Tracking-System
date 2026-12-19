// Admin: spoken exam settings in the course editor, the list of exams, and the AI's exam report.
// Uses api(), toast(), confirmAction(), esc(), fmtDate(), fmtTime(), listSection() and editingCourse.
const ADMIN_EXAMS = '/api/admin/exams';
let examReportPoll = null;

const EXAM_RATING = { good: 'Good', fair: 'Fair', poor: 'Poor' };
const EXAM_DELIVERY = { clarity: 'Clarity', confidence: 'Confidence', pace: 'Pace', fillerWords: 'Filler words' };
const EXAM_BODY = { gestures: 'Gestures', expression: 'Facial expression', posture: 'Posture', eyeContact: 'Eye contact' };

/** The exam panel inside the course editor. */
function examPanel(c, exams) {
  const e = c.exam || { enabled: false, task: '', points: [], passMark: 70, showResults: true };
  const rows = (exams || [])
    .map((a) => {
      const result =
        a.status === 'done'
          ? `<span class="result ${a.passed ? 'MATCHED' : 'NOT_MATCHED'}"><b>${a.score}</b> ${a.passed ? 'Passed' : 'Not passed'}</span>`
          : a.status === 'failed'
            ? `<span class="result NOT_MATCHED">${a.needsRetake ? 'Must record again' : 'Failed'}</span>`
            : '<span class="result checking">Checking…</span>';
      return `<tr><td class="cell-main"><a class="row-title" href="#courses/${c.id}/exam/${a.id}">${esc(a.bpName)}</a></td>
        <td data-l="Result">${result}</td><td data-l="When" class="num">${fmtDate(a.createdAt)}</td>
        <td class="cell-actions"><a class="link" href="#courses/${c.id}/exam/${a.id}">View report</a></td></tr>`;
    })
    .join('');
  return `
    <section class="panel">
      <div class="panel-head"><h2>Spoken exam</h2><p class="key-status ${e.enabled ? 'on' : ''}">${e.enabled ? 'On' : 'Off'}</p></div>
      <p class="panel-text">Brand promoters record a video answer. The AI checks what they say (the points below), how they say it (clarity, confidence, pace, filler words) and their body language, and writes a report.</p>
      <label class="check"><input type="checkbox" id="ex-enabled" ${e.enabled ? 'checked' : ''} /> Brand promoters take a spoken exam</label>
      <div class="field"><label for="ex-task">The task</label><textarea id="ex-task" rows="3" maxlength="2000" placeholder="For example: A customer asks about the new cashback offer. Explain it in 1 to 2 minutes.">${esc(e.task)}</textarea></div>
      <div class="field"><label for="ex-points">Points the answer must cover</label><textarea id="ex-points" rows="4" placeholder="One per line, for example:&#10;10% cashback on every payment&#10;Offer ends on 31 December&#10;How to sign up in the app">${esc(e.points.join('\n'))}</textarea></div>
      <div class="ce-row">
        <div class="field"><label for="ex-pass">Pass mark (out of 100)</label><input id="ex-pass" type="number" min="1" max="100" value="${e.passMark}" /></div>
        <div class="field"><label for="ex-language">Language</label><select id="ex-language"><option value="">English or Bangla</option><option value="en" ${e.language === 'en' ? 'selected' : ''}>English</option><option value="bn" ${e.language === 'bn' ? 'selected' : ''}>Bangla</option></select></div>
        <label class="check"><input type="checkbox" id="ex-show" ${e.showResults !== false ? 'checked' : ''} /> Show the AI's score and feedback to the brand promoter</label>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Exam results</h2><p class="key-status">${exams?.length ? `${new Set(exams.filter((a) => a.passed).map((a) => a.bpName.toLowerCase())).size} passed` : ''}</p></div>
      ${rows ? `<table class="results"><thead><tr><th>Brand promoter</th><th>Result</th><th>When</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty slim">Nobody has taken the spoken exam yet.</p>'}
    </section>`;
}

/** Reads the exam fields into the course before saving. */
function readExam(c) {
  if (!$('ex-enabled')) return;
  c.exam = {
    enabled: $('ex-enabled').checked,
    task: $('ex-task').value,
    points: $('ex-points').value.split('\n').map((p) => p.trim()).filter(Boolean),
    passMark: Number($('ex-pass').value),
    language: $('ex-language').value,
    showResults: $('ex-show').checked,
  };
}

// ---------- the exam report ----------
function examRatings(group, labels) {
  return Object.entries(labels)
    .filter(([k]) => group?.[k])
    .map(([k, label]) => `<div><dt>${label}</dt><dd><span class="rating ${esc(group[k].rating)}">${EXAM_RATING[group[k].rating] || ''}</span> ${esc(group[k].note)}</dd></div>`)
    .join('');
}

async function openExam(courseId, id) {
  clearTimeout(examReportPoll);
  const el = $('exam-report');
  el.innerHTML = '<p class="empty">Loading…</p>';
  $('exam-back').href = `#courses/${courseId}`;
  let a;
  try {
    a = await api(`${ADMIN_EXAMS}/${encodeURIComponent(id)}`);
  } catch (err) {
    el.innerHTML = `<p class="empty">Could not load the exam: ${esc(err.message)}</p>`;
    return;
  }
  if (location.hash !== `#courses/${courseId}/exam/${id}`) return;
  const actions = `<a class="btn" href="${esc(a.videoUrl)}" download="${esc(`${a.courseTitle} - ${a.bpName} - exam`.replace(/[\\/:*?"<>|]+/g, ''))}">${icon('download')}Download video</a>
    <button class="btn" onclick="rerunExam('${a.id}')">${icon('redo')}Re-run</button>
    <button class="btn btn-danger" onclick="deleteExam('${a.id}')">Delete</button>`;
  const head = `<div class="rp-head"><div><h2>${esc(a.bpName)}</h2><p class="rp-by">Spoken exam · ${esc(a.courseTitle)} · ${fmtDate(a.createdAt)}</p></div><div class="rp-actions">${actions}</div></div>`;
  if (a.status !== 'done' && a.status !== 'failed') {
    el.innerHTML = `${head}<p class="status-line">${a.queue?.ahead ? `In the queue, ${a.queue.ahead} ahead.` : 'The AI is checking this exam…'}</p>`;
    examReportPoll = setTimeout(() => openExam(courseId, id), 3000);
    return;
  }
  if (a.status === 'failed') {
    el.innerHTML = `${head}<div class="error"><b>This exam could not be checked.</b> ${esc(a.error)}</div>${a.needsRetake ? '<p class="rp-next">The brand promoter was asked to record again.</p>' : ''}${videoAndTranscript(a)}`;
    return;
  }
  const r = a.report;
  const s = r.stats || {};
  el.innerHTML = `${head}
    <div class="rp-result ${r.passed ? 'MATCHED' : 'NOT_MATCHED'}">
      <p class="rp-score"><b>${r.score}</b><span>/100</span></p>
      <div><p class="rp-verdict">${r.passed ? 'Passed' : 'Not passed'} <small class="muted">(pass mark ${a.exam.passMark})</small></p><p class="rp-summary">${esc(r.summary)}</p></div>
      <div class="meter" aria-hidden="true"><i style="width:${Number(r.score) || 0}%"></i></div>
    </div>
    <section class="rp-keywords">
      <div class="rp-look-head"><h3>Content</h3><p class="rp-look-score"><b>${r.content.score}</b>/100</p></div>
      <p class="exam-task-small"><b>Task:</b> ${esc(a.exam.task)}</p>
      ${r.content.points.length ? `<ul class="kw-list kw-list-col">${r.content.points
        .map((p) => `<li class="${p.covered ? 'yes' : 'no'}"><span class="kw-mark" aria-hidden="true">${p.covered ? '✓' : '✗'}</span><span><b>${esc(p.point)}</b>${p.note ? ` <small>${esc(p.note)}</small>` : ''}</span></li>`)
        .join('')}</ul>` : ''}
    </section>
    <section class="rp-look">
      <div class="rp-look-head"><h3>Speaking style</h3><p class="rp-look-score">${s.wordsPerMinute ? `${s.wordsPerMinute} words/min · ` : ''}${s.fillerCount} filler word${s.fillerCount === 1 ? '' : 's'}</p></div>
      <dl class="rp-aspects">${examRatings(r.delivery, EXAM_DELIVERY)}</dl>
    </section>
    <section class="rp-look">
      <div class="rp-look-head"><h3>Gestures and body language</h3></div>
      <div class="shots">${r.snapshots
        .map((sn) => `<figure><img src="${ADMIN_EXAMS}/${esc(a.id)}/snapshots/${Number(sn.n)}" alt="Snapshot ${Number(sn.n)}" loading="lazy" /><figcaption>At ${fmtTime(sn.atSec)}</figcaption></figure>`)
        .join('')}</div>
      <dl class="rp-aspects">${examRatings(r.bodyLanguage, EXAM_BODY)}</dl>
    </section>
    <div class="rp-lists">${listSection('Did well', r.strengths.map(esc))}${listSection('To improve', r.improvements.map(esc))}</div>
    ${videoAndTranscript(a)}
    <p class="rp-foot">Checked by AI (${esc(r.model)}). Words per minute and filler words are counted by code. ${a.exam.showResults ? 'The brand promoter can see this score and feedback.' : 'The brand promoter cannot see this result.'}</p>`;
}

function videoAndTranscript(a) {
  return `<div class="rp-media">
    <section><h3>Recording</h3><video src="${esc(a.videoUrl)}" controls preload="metadata"></video></section>
    <section><h3>Transcript</h3><p class="exam-transcript">${esc(a.transcript?.text || 'No transcript yet.')}</p></section>
  </div>`;
}

window.rerunExam = async (id) => {
  try {
    await api(`${ADMIN_EXAMS}/${id}/reprocess`, { method: 'POST' });
    toast('The exam is checked again');
    const [, courseId] = location.hash.slice(1).split('/');
    openExam(courseId, id);
  } catch (err) {
    toast(err.message, true);
  }
};

window.deleteExam = async (id) => {
  if (!(await confirmAction('Delete this exam?', 'Its video and report are deleted. You cannot undo this.'))) return;
  try {
    await api(`${ADMIN_EXAMS}/${id}`, { method: 'DELETE' });
    toast('Exam deleted');
    location.hash = `courses/${location.hash.slice(1).split('/')[1]}`;
  } catch (err) {
    toast(err.message, true);
  }
};
