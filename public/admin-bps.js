// Admin: brand promoters' accounts. Uses api(), toast(), confirmAction(), $, esc(), fmtDate() from admin.js / report.js.
const BPS_API = '/api/admin/bps';
const BP_STATE = { pending: ['Waiting', 'pending'], approved: ['Approved', 'on'], blocked: ['Blocked', 'blocked'] };
let bpList = [];

async function loadBps() {
  bpList = await api(BPS_API);
  $('count-promoters').textContent = bpList.filter((b) => b.status === 'pending').length || '';
  return bpList;
}

async function showPromoters() {
  try {
    await loadBps();
  } catch (e) {
    $('promoters').innerHTML = `<p class="empty">Could not load the brand promoters: ${esc(e.message)}</p>`;
    return;
  }
  renderPromoters();
}

function renderPromoters() {
  const text = $('bp-search').value.trim().toLowerCase();
  const status = $('bp-status').value;
  const pending = bpList.filter((b) => b.status === 'pending').length;
  $('promoters-summary').textContent = bpList.length ? `${bpList.filter((b) => b.status === 'approved').length} approved${pending ? `, ${pending} waiting for approval` : ''}` : '';
  const list = bpList.filter((b) => (!status || b.status === status) && (!text || `${b.name} ${b.phone} ${b.district} ${b.division}`.toLowerCase().includes(text)));
  if (!bpList.length) {
    $('promoters').innerHTML = `<div class="empty"><p><b>No accounts yet</b></p><p>Send brand promoters this link. They make an account there, and you approve it here.</p><p><b>${esc(location.origin)}/login</b></p></div>`;
    return;
  }
  const act = (label, fn, id, danger) => `<button class="link${danger ? ' link-danger' : ''}" onclick="${fn}('${esc(id)}')">${label}</button>`;
  $('promoters').innerHTML = list.length
    ? `<table><thead><tr><th>Brand promoter</th><th>Mobile</th><th>Territory</th><th>State</th><th>Signed up</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${list
        .map(
          (b) => `<tr><td class="cell-main cell-bp"><a class="bp-link" href="#promoters/${esc(b.id)}">${bpPic(b, 'bp-avatar')}<b>${esc(b.name)}</b></a></td><td data-l="Mobile" class="num">${esc(b.phone)}</td><td data-l="Territory">${esc(b.district)}, ${esc(b.division)}</td>
            <td data-l="State"><span class="state ${BP_STATE[b.status][1]}">${BP_STATE[b.status][0]}</span></td><td data-l="Signed up" class="num">${fmtDate(b.createdAt)}</td>
            <td class="cell-actions">${b.status === 'approved' ? act('New password', 'resetBpPassword', b.id) + act('Block', 'blockBp', b.id) : act(b.status === 'pending' ? 'Approve' : 'Unblock', 'approveBp', b.id)}${act('Delete', 'deleteBp', b.id, true)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="empty slim">Nobody found.</p>';
}
$('bp-search').oninput = $('bp-status').onchange = renderPromoters;

const bpName = (id) => bpList.find((b) => b.id === id)?.name ?? 'this brand promoter';

async function bpAction(done, fn) {
  try {
    await fn();
    toast(done);
  } catch (e) {
    toast(e.message, true);
  }
  // On a profile: show it again, or go back to the list when it was deleted
  if (/^#promoters\/./.test(location.hash)) {
    loadBps().catch(() => undefined);
    if (done === 'Account deleted') location.hash = '#promoters';
    else openPromoter(promoterId);
  } else showPromoters();
}

window.approveBp = (id) => bpAction(`${bpName(id)} can sign in now`, () => api(`${BPS_API}/${id}/status`, { method: 'PUT', body: { status: 'approved' } }));
window.blockBp = async (id) => {
  if (!(await confirmAction(`Block ${bpName(id)}?`, 'They are signed out and cannot sign in until you unblock them. Their results stay.', 'Block'))) return;
  bpAction(`${bpName(id)} is blocked`, () => api(`${BPS_API}/${id}/status`, { method: 'PUT', body: { status: 'blocked' } }));
};
window.deleteBp = async (id) => {
  if (!(await confirmAction(`Delete ${bpName(id)}?`, 'The account is removed, with its event tasks. Recordings and test results stay under the name. You cannot undo this.'))) return;
  bpAction('Account deleted', () => api(`${BPS_API}/${id}`, { method: 'DELETE' }));
};
window.resetBpPassword = async (id) => {
  if (!(await confirmAction(`New password for ${bpName(id)}?`, 'The old password stops working and they are signed out.', 'Make new password'))) return;
  try {
    const { password } = await api(`${BPS_API}/${id}/reset-password`, { method: 'POST' });
    $('bp-password').textContent = password;
    $('bp-password-text').textContent = `Give this to ${bpName(id)}. It is shown only once.`;
    $('bp-password-dialog').showModal();
  } catch (e) {
    toast(e.message, true);
  }
};
