// Admin promoter profile: activity calendar, time of day, scores over time. Plain HTML and SVG, no library.
// Uses $, esc() from report.js. Drawn after admin-promoter.js puts the profile on the page.
const ACT_KIND = { recording: ['recording', 'recordings'], exam: ['exam', 'exams'], lesson: ['lesson read', 'lessons read'], task: ['event step', 'event steps'] };
const WEEKS = 26;
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const hourName = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
let chartData = null;

/** Days that had anything, and what. */
function activityByDay(activity) {
  const days = new Map();
  for (const a of activity) {
    const k = dayKey(new Date(a.at));
    const d = days.get(k) || { total: 0 };
    d[a.kind] = (d[a.kind] || 0) + 1;
    d.total++;
    days.set(k, d);
  }
  return days;
}

const kindsText = (d) => Object.keys(ACT_KIND).filter((k) => d[k]).map((k) => `${d[k]} ${ACT_KIND[k][d[k] === 1 ? 0 : 1]}`);

/** The new tiles: active days in the last 30 days and the last time anything happened. */
function activityTiles(activity) {
  const since = Date.now() - 30 * 864e5;
  const recent = new Set(activity.filter((a) => new Date(a.at).getTime() >= since).map((a) => dayKey(new Date(a.at))));
  const last = activity.reduce((m, a) => (a.at > m ? a.at : m), '');
  const ago = last ? Math.floor((Date.now() - new Date(last).getTime()) / 864e5) : null;
  const tile = (label, value, note = '') => `<div class="tile"><dt>${label}</dt><dd>${value}</dd>${note ? `<p>${note}</p>` : ''}</div>`;
  return (
    tile('Active days', recent.size, 'in the last 30 days') +
    tile('Last active', ago === null ? '–' : ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : `${ago} days ago`, last ? new Date(last).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Nothing yet')
  );
}

/** The two chart panels, empty; drawn by drawPromoterCharts once they are on the page. */
function chartsPanels(p) {
  return `<section class="panel pp-charts">
      <div class="panel-head"><h2>When they are active</h2></div>
      <p class="panel-text">Recordings, exams, lessons read and event steps, by day for the last ${WEEKS} weeks.</p>
      <div class="pp-heat-wrap" id="pp-heat"></div>
      <h3 class="pp-sub">Time of day</h3>
      <div id="pp-hours"></div>
      <details class="pp-table-view"><summary>Show as a table</summary><div id="pp-act-table"></div></details>
    </section>
    <section class="panel pp-charts">
      <div class="panel-head"><h2>Scores over time</h2></div>
      <div id="pp-scores"></div>
      <details class="pp-table-view"><summary>Show as a table</summary><div id="pp-score-table"></div></details>
    </section>`;
}

function drawPromoterCharts(p) {
  chartData = p;
  drawHeat(p.activity);
  drawHours(p.activity);
  drawScores(p);
}

// ---------- tooltip (text only: names come from the database) ----------
function chartTip() {
  let tip = $('pp-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'pp-tip';
    tip.className = 'pp-tip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.append(tip);
  }
  return tip;
}
/** lines: [strong value, ...quieter lines]; key: a series color for a short line key. */
function showTip(target, lines, key) {
  const tip = chartTip();
  tip.replaceChildren();
  lines.forEach((text, i) => {
    const row = document.createElement(i ? 'span' : 'b');
    if (!i && key) {
      const k = document.createElement('i');
      k.className = `pp-key ${key}`;
      row.append(k);
    }
    row.append(document.createTextNode(text));
    tip.append(row);
  });
  tip.hidden = false;
  const r = target.getBoundingClientRect();
  const w = tip.offsetWidth;
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + window.scrollX}px`;
  tip.style.top = `${r.top + window.scrollY - tip.offsetHeight - 8}px`;
}
const hideTip = () => {
  const tip = $('pp-tip');
  if (tip) tip.hidden = true;
};
/** Hover and keyboard focus show the same tip. */
function tipOn(el, lines, key) {
  el.addEventListener('pointerenter', () => showTip(el, lines, key));
  el.addEventListener('focus', () => showTip(el, lines, key));
  el.addEventListener('pointerleave', hideTip);
  el.addEventListener('blur', hideTip);
}

// ---------- calendar: one square per day, darker = more ----------
function drawHeat(activity) {
  const el = $('pp-heat');
  if (!el) return;
  const days = activityByDay(activity);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // Start on the Monday WEEKS-1 weeks before this week's Monday
  const start = new Date(today);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - (WEEKS - 1) * 7);
  const counts = [...days.values()].map((d) => d.total);
  const max = Math.max(1, ...counts);
  const level = (n) => (!n ? 0 : Math.min(4, Math.ceil((n / max) * 4)));
  const cells = [];
  const months = [];
  for (let w = 0; w < WEEKS; w++) {
    for (let d = 0; d < 7; d++) {
      const day = new Date(start);
      day.setDate(start.getDate() + w * 7 + d);
      // A month name where it starts; the first column only when its month has 3+ weeks left, so names never touch
      if (d === 0 && (w === 0 ? day.getDate() <= 14 : day.getDate() <= 7)) months.push({ w, name: day.toLocaleDateString(undefined, { month: 'short' }) });
      const future = day > today;
      const x = days.get(dayKey(day));
      cells.push({ w, d, day, future, x, n: x?.total || 0 });
    }
  }
  el.innerHTML = `<div class="pp-heat" style="--weeks:${WEEKS}">
      <div class="pp-heat-months" aria-hidden="true">${months.map((m) => `<span style="grid-column:${m.w + 1}">${esc(m.name)}</span>`).join('')}</div>
      <div class="pp-heat-days" aria-hidden="true"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div>
      <div class="pp-heat-grid" role="img" aria-label="Activity by day for the last ${WEEKS} weeks: ${days.size} active days. The table below lists them."></div>
    </div>
    <div class="pp-heat-legend" aria-hidden="true">Less <i class="lv0"></i><i class="lv1"></i><i class="lv2"></i><i class="lv3"></i><i class="lv4"></i> More</div>`;
  const grid = el.querySelector('.pp-heat-grid');
  for (const c of cells) {
    const sq = document.createElement('span');
    sq.className = c.future ? 'future' : `lv${level(c.n)}`;
    sq.style.gridColumn = c.w + 1;
    sq.style.gridRow = c.d + 1;
    if (!c.future) {
      sq.tabIndex = c.n ? 0 : -1;
      tipOn(sq, c.n ? [`${c.n} ${c.n === 1 ? 'thing' : 'things'} done`, fmtDay(c.day), ...kindsText(c.x)] : ['Nothing', fmtDay(c.day)]);
    }
    grid.append(sq);
  }
  const rows = [...days.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  $('pp-act-table').innerHTML = rows.length
    ? `<table class="pp-table"><thead><tr><th>Day</th><th>Total</th>${Object.values(ACT_KIND).map((k) => `<th>${k[1][0].toUpperCase() + k[1].slice(1)}</th>`).join('')}</tr></thead><tbody>${rows
        .map(([k, d]) => `<tr><td>${fmtDay(new Date(`${k}T00:00:00`))}</td><td class="num">${d.total}</td>${Object.keys(ACT_KIND).map((x) => `<td class="num">${d[x] || 0}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`
    : '<p class="empty slim">Nothing done yet.</p>';
}

// ---------- time of day: 24 columns ----------
function drawHours(activity) {
  const el = $('pp-hours');
  if (!el) return;
  const hours = Array.from({ length: 24 }, () => 0);
  for (const a of activity) hours[new Date(a.at).getHours()]++;
  const max = Math.max(...hours);
  if (!max) {
    el.innerHTML = '<p class="empty slim">Nothing done yet.</p>';
    return;
  }
  const top = hours.indexOf(max);
  el.innerHTML = `<p class="pp-chart-note">Busiest around <b>${hourName(top)}</b>.</p>
    <div class="pp-hours" role="img" aria-label="Things done by hour of the day. Busiest around ${hourName(top)}."><div class="pp-hours-plot"></div><div class="pp-hours-axis" aria-hidden="true">${[0, 6, 12, 18].map((h) => `<span style="left:${((h + 0.5) / 24) * 100}%">${hourName(h)}</span>`).join('')}</div></div>`;
  const plot = el.querySelector('.pp-hours-plot');
  hours.forEach((n, h) => {
    const col = document.createElement('span');
    col.className = 'pp-hour';
    col.tabIndex = n ? 0 : -1;
    col.innerHTML = `${h === top ? `<small>${n}</small>` : ''}<i style="height:${(n / max) * 100}%"></i>`;
    tipOn(col, [`${n} ${n === 1 ? 'thing' : 'things'} done`, `${hourName(h)} to ${hourName((h + 1) % 24)}`]);
    plot.append(col);
  });
}

// ---------- scores over time: two series on one 0-100 axis ----------
function scorePoints(p) {
  const rec = p.recordings.filter((r) => r.status === 'done' && typeof r.score === 'number').map((r) => ({ at: r.createdAt, score: r.score, title: r.title, what: r.eventTitle ? `${r.eventTitle}, ${STEP_LABEL[r.purpose] || 'practice'}` : 'Practice recording', href: `#recordings/${r.id}` }));
  const exams = [
    ...p.exams.filter((e) => e.status === 'done' && typeof e.percent === 'number').map((e) => ({ at: e.submittedAt || e.createdAt, score: e.percent, title: e.title, what: `${{ lesson: 'Lesson test', course: 'Course exam', exam: 'Exam', practice: 'Practice exam' }[e.kind]}, ${e.passed ? 'passed' : 'not passed'}`, href: `#submissions/${e.id}` })),
    ...p.spokenExams.filter((e) => e.status === 'done' && typeof e.score === 'number').map((e) => ({ at: e.createdAt, score: e.score, title: e.title, what: `Spoken course exam, ${e.passed ? 'passed' : 'not passed'}`, href: `#courses/${e.courseId}/exam/${e.id}` })),
  ];
  const byTime = (a, b) => (a.at < b.at ? -1 : 1);
  return { rec: rec.sort(byTime), exams: exams.sort(byTime) };
}

function drawScores(p) {
  const el = $('pp-scores');
  if (!el) return;
  const { rec, exams } = scorePoints(p);
  const all = [...rec, ...exams];
  if (!all.length) {
    el.innerHTML = '<p class="empty slim">No marked recordings or exams yet.</p>';
    $('pp-score-table').innerHTML = '';
    return;
  }
  const W = Math.max(280, el.clientWidth || 600);
  const H = 240;
  const m = { l: 36, r: 14, t: 14, b: 30 };
  const times = all.map((x) => new Date(x.at).getTime());
  let t0 = Math.min(...times);
  let t1 = Math.max(...times);
  if (t1 - t0 < 2 * 864e5) (t0 -= 864e5), (t1 += 864e5); // one day only: some room either side
  const x = (at) => m.l + ((new Date(at).getTime() - t0) / (t1 - t0)) * (W - m.l - m.r);
  const y = (s) => m.t + (1 - s / 100) * (H - m.t - m.b);
  const ticks = [0, 25, 50, 75, 100];
  const nX = W < 480 ? 3 : 5;
  const xTicks = Array.from({ length: nX }, (_, i) => t0 + ((t1 - t0) * i) / (nX - 1));
  const line = (pts) => (pts.length > 1 ? `<path class="pp-line" d="${pts.map((q, i) => `${i ? 'L' : 'M'}${x(q.at).toFixed(1)},${y(q.score).toFixed(1)}`).join('')}" />` : '');
  const avg = (pts) => (pts.length ? Math.round(pts.reduce((s, q) => s + q.score, 0) / pts.length) : null);
  el.innerHTML = `<div class="pp-legend">${rec.length ? `<span><i class="pp-dot rec"></i>Recordings <small>${rec.length}, average ${avg(rec)}</small></span>` : ''}${exams.length ? `<span><i class="pp-dot exam"></i>Exams <small>${exams.length}, average ${avg(exams)}%</small></span>` : ''}</div>
    <svg class="pp-score-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Scores out of 100 over time: ${rec.length} recordings and ${exams.length} exams. The table below lists them.">
      ${ticks.map((t) => `<line class="pp-grid" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" /><text class="pp-tick" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join('')}
      ${xTicks.map((t, i) => (i && dayKey(new Date(t)) === dayKey(new Date(xTicks[i - 1])) ? '' : `<text class="pp-tick" x="${x(new Date(t))}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}">${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</text>`)).join('')}
      <g class="rec">${line(rec)}</g><g class="exam">${line(exams)}</g>
      <g class="pp-points"></g>
    </svg>`;
  const g = el.querySelector('.pp-points');
  const NS = 'http://www.w3.org/2000/svg';
  const mark = (q, kind) => {
    const a = document.createElementNS(NS, 'a');
    a.setAttribute('href', q.href);
    a.setAttribute('class', `pp-pt ${kind}`);
    a.setAttribute('aria-label', `${q.title}: ${Math.round(q.score)}, ${fmtDay(new Date(q.at))}`);
    const hit = document.createElementNS(NS, 'circle'); // bigger than the dot, easy to point at
    hit.setAttribute('class', 'pp-hit');
    hit.setAttribute('cx', x(q.at));
    hit.setAttribute('cy', y(q.score));
    hit.setAttribute('r', 12);
    a.append(hit);
    // Recordings are dots, exams are squares: not only the color tells them apart
    const dot = document.createElementNS(NS, kind === 'rec' ? 'circle' : 'rect');
    if (kind === 'rec') {
      dot.setAttribute('cx', x(q.at));
      dot.setAttribute('cy', y(q.score));
      dot.setAttribute('r', 4.5);
    } else {
      dot.setAttribute('x', x(q.at) - 4.5);
      dot.setAttribute('y', y(q.score) - 4.5);
      dot.setAttribute('width', 9);
      dot.setAttribute('height', 9);
      dot.setAttribute('rx', 1.5);
    }
    dot.setAttribute('class', 'pp-mark');
    a.append(dot);
    tipOn(a, [`${Math.round(q.score)}${kind === 'exam' ? '%' : ''}`, q.title, q.what, fmtDay(new Date(q.at))], kind);
    g.append(a);
  };
  rec.forEach((q) => mark(q, 'rec'));
  exams.forEach((q) => mark(q, 'exam'));
  const rows = [...rec.map((q) => ({ ...q, kind: 'Recording' })), ...exams.map((q) => ({ ...q, kind: 'Exam' }))].sort((a, b) => (a.at < b.at ? 1 : -1));
  $('pp-score-table').innerHTML = `<table class="pp-table"><thead><tr><th>Date</th><th>Type</th><th>Name</th><th>Score</th></tr></thead><tbody>${rows
    .map((q) => `<tr><td>${fmtDay(new Date(q.at))}</td><td>${q.kind}<small class="muted block">${esc(q.what)}</small></td><td><a class="link" href="${esc(q.href)}">${esc(q.title)}</a></td><td class="num">${Math.round(q.score)}${q.kind === 'Exam' ? '%' : ''}</td></tr>`)
    .join('')}</tbody></table>`;
}

// Redraw the scores at the new width
let ppResize = null;
window.addEventListener('resize', () => {
  clearTimeout(ppResize);
  ppResize = setTimeout(() => chartData && $('pp-scores') && !$('view-promoter').classList.contains('hidden') && drawScores(chartData), 150);
});
