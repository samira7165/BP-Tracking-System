// My profile: picture and details the trainer sees. Uses $, esc, errorText from report.js and bpReady, showPhoto from bp.js.
const FIELDS = ['email', 'birthDate', 'address', 'education', 'bio'];
let me = null;

function showProfile(bp) {
  me = bp;
  const initials = bp.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('');
  $('pf-pic').innerHTML = bp.photo ? `<img src="/api/bp/me/photo?v=${encodeURIComponent(bp.photo)}" alt="" />` : esc(initials);
  $('pf-pick-text').textContent = bp.photo ? 'Change picture' : 'Add picture';
  $('pf-remove').hidden = !bp.photo;
  $('pf-account').innerHTML = [['Name', bp.name], ['Mobile', bp.phone || '–'], ['District', bp.district], ['Division', bp.division]].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
  showPhoto(bp);
}

function fillForm(bp) {
  for (const k of FIELDS) $(`pf-${k}`).value = bp[k] || '';
  bioCount();
}

const bioCount = () => ($('pf-bio-count').textContent = $('pf-bio').value.length ? `${$('pf-bio').value.length} / 1000` : '');
$('pf-bio').oninput = bioCount;

/** Phones take big photos: send at most 640 px, as JPEG. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => fail(new Error('This picture could not be opened. Choose a JPG, PNG or WebP picture.'));
      i.src = url;
    });
    const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok) => canvas.toBlob((b) => ok(b || file), 'image/jpeg', 0.86));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function send(method, url, body) {
  const res = await fetch(url, body instanceof FormData ? { method, body } : { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (res.status === 401) goSignIn();
  if (!res.ok) throw new Error(errorText(data, 'Could not save. Check your internet connection and try again.'));
  return data;
}

$('pf-file').onchange = async () => {
  const file = $('pf-file').files[0];
  $('pf-file').value = '';
  if (!file) return;
  $('pf-photo-status').textContent = 'Uploading…';
  $('pf-photo-status').classList.remove('bad-text');
  try {
    const form = new FormData();
    form.append('photo', await shrink(file), 'photo.jpg');
    showProfile(await send('POST', '/api/bp/me/photo', form));
    $('pf-photo-status').textContent = 'Picture saved';
  } catch (e) {
    $('pf-photo-status').textContent = e.message;
    $('pf-photo-status').classList.add('bad-text');
  }
};

$('pf-remove').onclick = async () => {
  try {
    showProfile(await send('DELETE', '/api/bp/me/photo'));
    $('pf-photo-status').textContent = 'Picture removed';
  } catch (e) {
    $('pf-photo-status').textContent = e.message;
  }
};

$('pf-form').onsubmit = async (ev) => {
  ev.preventDefault();
  $('pf-error').classList.add('hidden');
  $('pf-status').textContent = '';
  $('pf-save').disabled = true;
  try {
    const body = Object.fromEntries(FIELDS.map((k) => [k, $(`pf-${k}`).value]));
    const saved = await send('PUT', '/api/bp/me', body);
    showProfile(saved);
    fillForm(saved);
    $('pf-status').textContent = 'Profile saved';
  } catch (e) {
    $('pf-error').textContent = e.message;
    $('pf-error').classList.remove('hidden');
  } finally {
    $('pf-save').disabled = false;
  }
};
$('pf-form').oninput = () => ($('pf-status').textContent = '');

bpReady.then((bp) => {
  showProfile(bp);
  fillForm(bp);
  if (bp.preview) {
    for (const el of document.querySelectorAll('#pf-form input, #pf-form textarea, #pf-form button, #pf-file')) el.disabled = true;
    $('pf-error').textContent = 'You are looking as an admin. Brand promoters fill in their own profile here.';
    $('pf-error').classList.remove('hidden');
  }
});
