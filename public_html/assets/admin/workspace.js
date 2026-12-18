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
  populate('upcoming', path === '/events' ? '/api/community/events' : '/api/workspace/events', (target, data) => {
    const upcoming = data.events.filter(e => e.status === 'scheduled' && Date.parse(e.startsAt) > Date.now());
    if (!upcoming.length) target.textContent = 'No upcoming events to show.';
    for (const event of upcoming.slice(0, 3)) {
      const link = document.createElement('a');
      link.href = path + '/' + encodeURIComponent(event.id);
      link.textContent = event.title;
      const date = document.createElement('p');
      date.textContent = new Date(event.startsAt).toLocaleString() + (event.rsvp === 'going' ? ' · Going' : '');
      target.append(link, date);
    }
  }, 'Events could not be loaded.');

  populate('attendance', '/api/workspace/attendance', (target, data) => {
    if (!Number.isInteger(data.total) || data.total < 0) throw Error();
    target.textContent = data.total ? 'Events attended: ' + data.total : 'No attendance recorded yet.';
  }, 'Attendance could not be loaded.');
})();
