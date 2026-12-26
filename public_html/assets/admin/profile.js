'use strict';
(() => {
  const url = '/api/workspace/professional-profile';
  const load = document.getElementById('profile-load');

  function bind(section, saved) {
    const edit = section.querySelector('button');
    const form = section.querySelector('form');
    const view = section.querySelector('dl');
    const cancel = form.querySelector('[type=button]');
    const status = section.querySelector('[role=status]');
    const fields = [...form.querySelectorAll('[name]')];
    const value = field => field.type === 'checkbox' ? field.checked : field.value;

    function show(message) {
      for (const field of fields) {
        const data = saved[field.name];
        const output = view.querySelector('[data-value="' + field.name + '"]');
        if (field.type === 'checkbox') {
          field.checked = data === true;
          output.textContent = field.checked ? 'Allowed' : 'Off';
        } else {
          field.value = data || '';
          output.textContent = data || 'Not set';
        }
      }
      form.hidden = true;
      edit.hidden = view.hidden = false;
      status.textContent = message;
      if (message) edit.focus();
    }

    show('');
    edit.disabled = false;
    edit.onclick = () => {
      status.textContent = '';
      edit.hidden = view.hidden = true;
      form.hidden = false;
      fields[0].focus();
    };
    cancel.onclick = () => show('Changes cancelled.');
    form.onsubmit = async event => {
      event.preventDefault();
      const body = Object.fromEntries(fields.map(field => [field.name, value(field)]));
      for (const control of form.elements) control.disabled = true;
      status.textContent = 'Saving…';
      try {
        const response = await fetch(url, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
        if (!response.ok) {
          status.textContent = response.status === 400 ? (await response.json()).message :
            'Could not save. Check your sign-in and try again.';
          return;
        }
        Object.assign(saved, await response.json());
        show('Changes saved.');
      } catch {
        status.textContent = 'Could not confirm the save. Please try again.';
      } finally {
        for (const control of form.elements) control.disabled = false;
      }
    };
  }

  fetch(url, { cache: 'no-store' }).then(async response => {
    if (!response.ok) throw Error();
    const saved = await response.json();
    document.querySelectorAll('[data-profile]').forEach(section => bind(section, saved));
    load.textContent = '';
  }).catch(() => { load.textContent = 'Could not load your profile. Refresh to try again.'; });
})();
