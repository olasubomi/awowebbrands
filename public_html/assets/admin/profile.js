'use strict';
(() => {
  const form = document.getElementById('training-profile');
  const input = document.getElementById('training-interest');
  const button = form.querySelector('button');
  const status = document.getElementById('training-status');
  const url = '/api/workspace/profile';
  const disable = value => { input.disabled = value; button.disabled = value; };
  async function read(response) {
    if (!response.ok) throw Error('Could not save or load your preference. Please try again.');
    return response.json();
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    disable(true);
    try {
      const result = await read(await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trainingInterest: input.checked }) }));
      input.checked = result.trainingInterest;
      status.textContent = 'Preference saved.';
    } catch (error) { status.textContent = error.message; } finally { disable(false); }
  });
  fetch(url).then(read).then(data => { input.checked = data.trainingInterest; disable(false); })
    .catch(() => { status.textContent = 'Could not load your preference. Refresh this page to try again.'; });
})();
