'use strict';
(() => {
  async function populate(id, url, render, error) {
    const target = document.getElementById(id);
    if (!target) return;
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw Error();
      target.replaceChildren();
      render(target, await response.json());
    } catch { target.textContent = error; }
  }

  populate('summary', '/api/workspace/professional-profile', (target, profile) => {
    const labels = { occupation: 'Occupation', industry: 'Industry', languages: 'Languages',
      skills: 'Skills', targetRoles: 'Target roles', careerGoals: 'Goals' };
    for (const [key, label] of Object.entries(labels)) {
      if (!profile[key]) continue;
      const row = document.createElement('p');
      const title = document.createElement('strong');
      title.textContent = label + ': ';
      row.append(title, profile[key]);
      target.append(row);
    }
    if (!target.childElementCount) target.textContent = 'Add your occupation, skills or goals to introduce yourself.';
  }, 'Your profile could not be loaded.');

  const path = document.getElementById('upcoming')?.dataset.path;
  const upcomingReady = populate('upcoming', path === '/events' ? '/api/community/events' : '/api/workspace/events', (target, data) => {
    const upcoming = data.events.filter(e => e.status === 'scheduled' && Date.parse(e.startsAt) > Date.now());
    if (!upcoming.length) target.textContent = 'No upcoming events to show.';
    for (const event of upcoming.slice(0, 3)) {
      const link = document.createElement('a');
      link.href = path + '/' + encodeURIComponent(event.id);
      link.textContent = event.title;
      const date = document.createElement('p');
      date.dataset.start = event.startsAt;
      date.dataset.end = event.endsAt;
      date.textContent = new Date(event.startsAt).toLocaleString() + (event.rsvp === 'going' ? ' · Going' : '');
      target.append(link, date);
    }
  }, 'Events could not be loaded.');

  populate('attendance', '/api/workspace/attendance', (target, data) => {
    if (!Number.isInteger(data.total) || data.total < 0) throw Error();
    target.textContent = data.total ? 'Events attended: ' + data.total : 'No attendance recorded yet.';
  }, 'Attendance could not be loaded.');

  const panel = document.getElementById('busy-state');
  if (!panel) return;
  const actions = document.getElementById('busy-actions');
  const url = '/api/workspace/availability';
  function button(label, method) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => check(method);
    actions.append(button);
  }
  async function check(method) {
    actions.replaceChildren();
    panel.textContent = 'Checking availability…';
    document.querySelectorAll('#upcoming [data-conflict]').forEach(n => n.remove());
    try {
      const response = await fetch(url, method === 'GET' ? { cache: 'no-store' } :
        { method, headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (method === 'POST') return location.assign(data.url);
      if (!data.connected) {
        panel.textContent = location.search.includes('availability=failed') ? 'Google connection failed. Try again.' : '';
        button('Connect personal calendar', 'POST');
        return;
      }
      panel.textContent = data.email + ' · ' + (data.busy.length ? 'Busy times in your local time zone' : 'No busy times in the next 14 days.');
      const list = document.createElement('ul');
      for (const range of data.busy) {
        const item = document.createElement('li');
        item.textContent = new Date(range.start).toLocaleString() + ' – ' + new Date(range.end).toLocaleString();
        list.append(item);
      }
      panel.append(list);
      function markConflicts() {
        for (const date of document.querySelectorAll('#upcoming [data-start]')) {
          if (!data.busy.some(b => Date.parse(b.start) < Date.parse(date.dataset.end) && Date.parse(b.end) > Date.parse(date.dataset.start))) continue;
          const warning = document.createElement('strong');
          warning.dataset.conflict = 'true';
          warning.textContent = ' · Calendar busy';
          date.append(warning);
        }
      }
      await upcomingReady;
      markConflicts();
      button('Refresh busy times', 'GET');
    } catch {
      panel.textContent = 'Could not verify availability. Retry or reconnect Google.';
      button('Retry', 'GET');
      button('Reconnect', 'POST');
    }
    button('Disconnect personal calendar', 'DELETE');
  }
  check('GET');
})();
