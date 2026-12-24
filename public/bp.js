// The signed-in brand promoter, on every BP page. Uses $, esc from report.js.
// bpReady gives { name, division, district, phone } or sends the browser to the sign-in page.

function goSignIn() {
  location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
}

const bpReady = (async () => {
  let message = 'Your account could not be loaded. Check your internet connection, then reload the page.';
  try {
    const res = await fetch('/api/bp/me');
    if (res.status === 401) {
      goSignIn();
      return new Promise(() => undefined); // the page is about to be replaced
    }
    const body = await res.json().catch(() => null);
    if (res.ok) {
      showAccount(body);
      return body;
    }
    message = errorText(body, message);
  } catch {}
  document.querySelector('main').insertAdjacentHTML('afterbegin', `<p class="error" role="alert">${esc(message)}</p>`);
  return new Promise(() => undefined);
})();

/** The profile picture in the round avatar, or the initials. */
function showPhoto(bp) {
  const el = $('bp-avatar');
  if (!el) return;
  const initials = bp.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('');
  el.innerHTML = bp.photo ? `<img src="/api/bp/me/photo?v=${encodeURIComponent(bp.photo)}" alt="" />` : esc(initials);
}

function showAccount(bp) {
  const initials = bp.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'bp-who';
  button.id = 'who';
  button.setAttribute('aria-label', `${bp.name}. Your account`);
  button.innerHTML = `<span class="bp-who-text"><b>${esc(bp.name)}</b><small>${bp.preview ? 'Signed in as admin' : esc(bp.district)}</small></span><span class="bp-avatar" id="bp-avatar" aria-hidden="true">${esc(initials)}</span>`;
  document.querySelector('header').append(button);

  const dialog = document.createElement('dialog');
  dialog.className = 'confirm';
  dialog.setAttribute('aria-labelledby', 'account-title');
  dialog.innerHTML = `<h2 id="account-title">${esc(bp.name)}</h2>
    <p>${bp.preview ? 'You are looking at this page as an admin. Brand promoters see their own name here.' : `${esc(bp.phone)}<br />${esc(bp.district)}, ${esc(bp.division)}`}</p>
    <div class="confirm-foot"><button type="button" class="btn" id="account-close">Close</button>${bp.preview ? '' : '<a class="btn" href="/profile">My profile</a>'}${bp.preview ? '<a class="btn btn-ink" href="/admin">Back to admin</a>' : '<button type="button" class="btn btn-ink" id="account-signout">Sign out</button>'}</div>`;
  document.body.append(dialog);
  showPhoto(bp);
  button.onclick = () => dialog.showModal();
  $('account-close').onclick = () => dialog.close();
  if ($('account-signout')) {
    $('account-signout').onclick = async () => {
      await fetch('/api/bp/logout', { method: 'POST' }).catch(() => undefined);
      location.replace('/login');
    };
  }
}
