'use strict';
(() => {
  const form = document.getElementById('professional-profile');
  if (!form) return;
  const fields = Array.from(form.querySelectorAll('[name]'));
  const button = form.querySelector('button');
  const status = document.getElementById('profile-status');
  const url = '/api/workspace/professional-profile';
  const disable = value => { fields.forEach(field => { field.disabled = value; }); button.disabled = value; };
  const apply = data => fields.forEach(field => { field.value = typeof data[field.name] === 'string' ? data[field.name] : ''; });
  async function read(response) {
    if (!response.ok) throw Error('Could not save or load your profile. Please try again.');
    return response.json();
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const body = Object.fromEntries(fields.map(field => [field.name, field.value]));
    disable(true);
    try {
      apply(await read(await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })));
      status.textContent = 'Profile saved.';
    } catch (error) { status.textContent = error.message; } finally { disable(false); }
  });
  fetch(url, { cache: 'no-store' }).then(read).then(data => { apply(data); disable(false); })
    .catch(() => { status.textContent = 'Could not load your profile. Refresh this page to try again.'; });
})();
