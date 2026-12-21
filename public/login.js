// Sign in and sign up for brand promoters. Uses $, esc, errorText from report.js.
async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorText(data, 'Something went wrong. Try again.'));
  return data;
}

function show(id, message) {
  $(id).textContent = message || '';
  $(id).classList.toggle('hidden', !message);
}

function route() {
  const signUp = location.hash === '#signup';
  $('signin-form').classList.toggle('hidden', signUp);
  $('signup-form').classList.toggle('hidden', !signUp);
  document.title = `${signUp ? 'Make an account' : 'Sign in'} · Script Checker`;
}
window.addEventListener('hashchange', route);

/** The page asked for before signing in; only ever a page of this site. */
function nextPage() {
  try {
    const url = new URL(new URLSearchParams(location.search).get('next') || '/events', location.origin);
    // The plain site address is the Record page, but people who just open the site should start at their events
    if (url.origin === location.origin && url.pathname !== '/' && !url.pathname.startsWith('/login')) return url.pathname + url.search + url.hash;
  } catch {}
  return '/events';
}

/** A phone can be shared: what this device remembers belongs to the last person who signed in. */
function rememberAccount(id) {
  try {
    const last = localStorage.getItem('sc_account');
    if (last && last !== id) {
      for (const k of Object.keys(localStorage)) if (/^sc_(learn|takes|take_counts|test_.*)$/.test(k)) localStorage.removeItem(k);
    }
    localStorage.setItem('sc_account', id);
  } catch {}
}

$('signin-form').onsubmit = async (e) => {
  e.preventDefault();
  show('signin-error');
  const button = e.target.querySelector('button');
  const body = { phone: $('in-phone').value, password: $('in-password').value };
  button.disabled = true;
  try {
    const bp = await post('/api/bp/login', body);
    rememberAccount(bp.id);
    location.replace(nextPage());
  } catch (err) {
    // Empty fields are sent too: with TEST_LOGIN=true the server lets them in
    show('signin-error', body.phone.trim() && body.password ? err.message : 'Enter your mobile number and password.');
    button.disabled = false;
  }
};

$('signup-form').onsubmit = async (e) => {
  e.preventDefault();
  show('signup-error');
  const button = e.target.querySelector('button');
  button.disabled = true;
  try {
    await post('/api/bp/signup', { name: $('up-name').value, phone: $('up-phone').value, division: $('up-division').value, district: $('up-district').value, password: $('up-password').value });
    $('in-phone').value = $('up-phone').value;
    e.target.reset();
    fillDistricts();
    show('signin-note', 'Your account was sent to the admin. You can sign in after it is approved.');
    history.replaceState(null, '', location.pathname + location.search);
    route();
  } catch (err) {
    show('signup-error', err.message);
  } finally {
    button.disabled = false;
  }
};

let regions = {};
function fillDistricts() {
  const list = regions[$('up-division').value] || [];
  $('up-district').disabled = !list.length;
  $('up-district').innerHTML = `<option value="">${list.length ? 'Choose…' : 'Choose a division first'}</option>` + list.map((d) => `<option>${esc(d)}</option>`).join('');
}
$('up-division').onchange = fillDistricts;

/** With a test user name on the server, the field also takes letters (a phone would show only numbers). */
async function allowUserName() {
  try {
    const res = await fetch('/api/bp/sign-in-options');
    if (!res.ok || !(await res.json()).userName) return;
    $('in-phone').type = 'text';
    $('in-phone').inputMode = 'text';
    $('in-phone').autocapitalize = 'none';
    $('in-phone-label').textContent = 'Mobile number or user name';
  } catch {}
}
allowUserName();

(async () => {
  route();
  try {
    const res = await fetch('/api/regions');
    if (res.ok) regions = await res.json();
  } catch {}
  $('up-division').innerHTML = '<option value="">Choose…</option>' + Object.keys(regions).map((d) => `<option>${esc(d)}</option>`).join('');
})();
