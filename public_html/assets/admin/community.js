'use strict';
(() => {
  const message = document.getElementById('events-message'), list = document.getElementById('event-list'), form = document.getElementById('event-form');
  let me = null, next = null, busy = false, editing = null, rosterEvent = null, rosterNext = null, google = null;
  const detailId = location.pathname.match(/\/events\/([a-f0-9-]{36})$/i)?.[1];
  const prefix = () => me ? '/api/workspace/events' : '/api/community/events';
  function el(tag, text, parent) { const n = document.createElement(tag); if (text) n.textContent = text; if (parent) parent.append(n); return n; }
  function button(text, parent, fn) { const b = el('button', text, parent); b.type = 'button'; b.addEventListener('click', () => action(fn)); return b; }
  const toast = document.getElementById('events-toast'), formMessage = document.getElementById('event-form-message');
  const fields = { title: 'title', description: 'description', startsAt: 'start', endsAt: 'end', timezone: 'timezone', visibility: 'visibility', meetingUrl: 'link', status: 'status' };
  const originalDescriptions = Object.fromEntries(Object.entries(fields).map(([key, id]) => [key, document.getElementById('event-' + id).getAttribute('aria-describedby')]));
  let toastTimer;
  function notify(text) { message.textContent = text; toast.textContent = text; toast.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, 10000); }
  function clearErrors() {
    formMessage.hidden = true; formMessage.replaceChildren();
    for (const [key, id] of Object.entries(fields)) { const input = document.getElementById('event-' + id); input.removeAttribute('aria-invalid'); if (originalDescriptions[key]) input.setAttribute('aria-describedby', originalDescriptions[key]); else input.removeAttribute('aria-describedby'); document.getElementById('event-' + key + '-error')?.remove(); }
  }
  function showErrors(errors, fallback) {
    clearErrors(); formMessage.hidden = false;
    const texts = Object.values(errors || {}); formMessage.textContent = texts.length ? texts.join(' ') : fallback;
    for (const [key, text] of Object.entries(errors || {})) {
      const id = fields[key]; if (!id) continue;
      const input = document.getElementById('event-' + id), hint = document.createElement('p'); hint.id = 'event-' + key + '-error'; hint.className = 'field-error'; hint.textContent = text;
      input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', hint.id); input.after(hint);
    }
    notify(texts.length ? texts.join(' ') : fallback);
    const first = form.querySelector('[aria-invalid="true"]');
    if (first) { first.focus({ preventScroll: true }); first.scrollIntoView({ block: 'center', behavior: 'smooth' }); } else formMessage.focus({ preventScroll: true });
  }
  async function request(path, method = 'GET', body) {
    const r = await fetch(path, { method, credentials: 'same-origin', headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (r.status === 401 && me) { location.assign('/login'); throw Error('Please sign in again.'); }
    const d = await r.json(); if (!r.ok) { const error = Error(d.message || 'Unable to complete this events request.'); error.errors = d.errors; throw error; } return d;
  }
  async function action(fn, eventForm = false) { if (busy) return; busy = true; byId('source-select').disabled = true; document.querySelectorAll('button').forEach(b => b.disabled = true); try { await fn(); } catch (e) { if (eventForm) showErrors(e.errors, e.message); else notify(e.message); } finally { busy = false; byId('source-select').disabled = false; document.querySelectorAll('button').forEach(b => b.disabled = b.dataset.locked === 'true'); } }
  const managing = () => me?.permissions.includes('events:manage');
  const developer = () => me?.roles.some(r => ['developer', 'admin'].includes(r));
  const staff = () => me && (me.relationship != null || me.roles.includes('admin'));
  const when = e => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: e.timezone }).format(new Date(e.startsAt)) + ' – ' + new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone: e.timezone }).format(new Date(e.endsAt)) + ' (' + e.timezone + ')';
  function render(event, parent) {
    const card = el('article', '', parent); card.className = 'detail-card';
    const title = el('h2', '', card), link = el('a', event.title, title); link.href = (me ? '/workspace/events/' : '/events/') + event.id;
    el('p', when(event), card); el('p', event.description, card).className = 'request-text';
    if (event.recurrence) el('p', 'Repeats every ' + event.recurrence.interval + ' ' +
      ({ daily: 'day', weekly: 'week', monthly: 'month' })[event.recurrence.frequency] +
      (event.recurrence.interval > 1 ? 's' : '') + (event.recurrence.until ? ' through ' + event.recurrence.until : ''), card);
    el('p', event.status === 'cancelled' ? 'Cancelled' : event.visibility === 'test' ? 'Private test · Preview organizers only' : event.visibility === 'developers' ? 'Developers and administrators' : event.visibility === 'staff' ? 'Employees and contractors' : event.visibility === 'members' ? 'Community members' : 'Public event', card);
    if (me) {
      el('p', 'RSVP: ' + (event.rsvp || 'Not answered') + ' · Attendance: ' + (event.attendance || 'unconfirmed'), card);
      if (event.status !== 'cancelled' && new Date(event.endsAt) > new Date()) {
        button('Going', card, async () => { await request(prefix() + '/' + event.id + '/rsvp', 'POST', { rsvp: 'going' }); await load(); notify('RSVP saved. Your attendance will be confirmed after the event.'); });
        button('Not going', card, async () => { await request(prefix() + '/' + event.id + '/rsvp', 'POST', { rsvp: 'not-going' }); await load(); notify('RSVP updated.'); });
      }
      if (event.meetingUrl && event.status !== 'cancelled') {
        const u = new URL(event.meetingUrl);
        if (u.protocol === 'https:' && !u.username && !u.password) { const join = el('a', 'Join meeting', card); join.href = u.href; join.target = '_blank'; join.rel = 'noopener noreferrer'; join.className = 'meeting-link'; }
      }
      if (managing() && google?.calendarReady) {
        const owner = !event.googleCalendar?.ownerId || event.googleCalendar.ownerId === me.id;
        if (google.preview) {
          if (event.visibility === 'test' && !event.googleCalendar && event.status === 'scheduled' && event.ownTest) {
            button('Create private Google test copy', card, async () => {
              if (!window.confirm('Create one private, guest-free copy of this date on ' + google.calendarId + '? Later edits stay in Preview.')) return;
              await request('/api/workspace/google-calendar/events/' + event.id, 'POST', { version: event.version, withMeet: false });
              await load();
              notify('Private test copy created. No guests were invited.');
            });
          }
          if (event.googleCalendar?.test) el('p', 'Private test copy created. Changes stay in Preview.', card);
        } else if (event.googleCalendar?.external) {
          el('p', 'Imported meeting · Edit the original in Google Calendar.', card);
        } else if (google.writeReady === false) {
          el('p', 'This connection can review meetings only.', card);
        } else if (owner) {
          if (event.firstOccurrence && new Date(event.startsAt) > new Date() && !event.googleCalendar && !event.exception && event.status === 'scheduled') {
            button('Publish series to Google', card, async () => {
              if (!window.confirm('Create a recurring event on your SWS Google calendar? Use this on the first date of a new series.')) return;
              await request('/api/workspace/google-calendar/events/' + event.id, 'POST', { version: event.version, withMeet: false, series: true });
              await refreshGoogle();
              await load();
              await loadCalendar();
            });
          }
          button(event.googleCalendar ? 'Refresh Google link / sync event' : 'Create Google Calendar event + Meet', card, async () => {
            if (!event.googleCalendar && event.meetingUrl && !event.meetingUrl.startsWith('https://meet.google.com/') && !window.confirm('Create a Google Meet room and replace the current meeting link?')) return;
            const d = await request('/api/workspace/google-calendar/events/' + event.id, 'POST', { version: event.version, withMeet: true }); await load(); notify(d.message);
          });
          button('Sync Google Calendar without creating Meet', card, async () => { const d = await request('/api/workspace/google-calendar/events/' + event.id, 'POST', { version: event.version, withMeet: false }); await load(); notify(d.message); });
        } else el('p', 'Google sync is managed by the organizer who linked this event.', card);
        if (event.googleCalendar?.url) { const u = new URL(event.googleCalendar.url); if (u.protocol === 'https:' && ['www.google.com', 'calendar.google.com'].includes(u.hostname)) { const a = el('a', 'Open in Google Calendar', card); a.href = u.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; } }
        if (event.googleCalendar?.meetStatus === 'pending') el('p', 'Google Meet is being prepared. Refresh the Google link shortly.', card);
        if (event.googleCalendar?.masterId) el('p', 'Google recurring meeting · edits apply to this date only.', card);
        if (!google.preview && !event.googleCalendar?.external && event.googleCalendar && event.googleCalendar.swsVersion !== event.version) el('p', 'This event changed in SWS. Sync it to update Google Calendar.', card);
      }
      if (managing()) { button('Edit event', card, () => edit(event)); button('RSVP and attendance', card, () => roster(event)); }
    } else el('p', 'Sign in with an approved membership to RSVP and join.', card);
  }
  async function summary() {
    if (!me) return;
    const d = await request('/api/workspace/attendance');
    document.getElementById('attendance-summary').hidden = false;
    const target = document.getElementById('attendance-text'); target.replaceChildren();
    for (const [title, value] of [['First meeting attended', d.firstAttendedAt ? new Date(d.firstAttendedAt).toLocaleDateString(undefined, { timeZone: d.timezone }) : 'Not yet'], ['Participated this week', d.participatedThisWeek ? 'Yes' : 'Not yet'], ['Meetings this month', String(d.thisMonth)]]) { const card = el('div', '', target); el('h3', title, card); el('p', value, card); }
    document.getElementById('attendance-period').textContent = 'Weeks start Monday · ' + d.timezone;
  }
  async function load(cursor) {
    let d;
    if (detailId) d = { events: [(await request(prefix() + '/' + detailId)).event], next: null };
    else { const q = new URLSearchParams({ past: String(document.getElementById('event-period').value === 'past') }); if (cursor) q.set('after', cursor); d = await request(prefix() + '?' + q); }
    if (!cursor || detailId) list.replaceChildren();
    const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
    for (const event of d.events) {
      if (detailId) { render(event, list); continue; }
      const day = dateLabel.format(new Date(event.startsAt));
      let group = list.lastElementChild;
      if (group?.dataset.day !== day) {
        group = el('section', '', list); group.dataset.day = day;
        el('h3', day, group); el('div', '', group).className = 'detail-grid';
      }
      render(event, group.lastElementChild);
    }
    next = d.next; document.getElementById('events-next').hidden = !next;
    if (!list.childElementCount) el('p', 'No events to show yet.', list);
  }
  function localDate(value) { const d = new Date(value); return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
  function repeatOptions() {
    const frequency = document.getElementById('event-frequency').value;
    document.getElementById('repeat-options').hidden = !frequency;
    document.getElementById('repeat-weekdays').hidden = frequency !== 'weekly';
  }
  document.getElementById('event-frequency').onchange = repeatOptions;
  function edit(event) {
    editing = event || null; form.reset(); clearErrors(); form.hidden = false; document.getElementById('event-form-title').textContent = event ? 'Edit event' : 'Create event';
    for (const [id, value] of Object.entries({ title: event?.title || '', description: event?.description || '', start: event ? localDate(event.startsAt) : '', end: event ? localDate(event.endsAt) : '', timezone: event?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, visibility: event?.visibility || 'public', link: event?.meetingUrl || '', status: event?.status || 'scheduled' })) document.getElementById('event-' + id).value = value;
    byId('event-visibility').querySelector('[value="developers"]').hidden = !developer();
    document.getElementById('event-visibility').querySelector('[value="staff"]').hidden = !staff();
    document.getElementById('repeat-settings').hidden = !!event;
    document.getElementById('scope-settings').hidden = !event?.recurrence || event.exception || new Date(event.startsAt) <= new Date();
    repeatOptions();
    form.scrollIntoView({ behavior: 'smooth' });
  }
  async function roster(event, cursor) {
    rosterEvent = event; const d = await request('/api/workspace/events/' + event.id + '/participants' + (cursor ? '?after=' + encodeURIComponent(cursor) : ''));
    const container = document.getElementById('roster-list'); if (!cursor) container.replaceChildren();
    document.getElementById('event-roster').hidden = false; document.getElementById('roster-title').textContent = event.title;
    for (const row of d.responses) {
      const card = el('article', '', container); card.className = 'detail-card'; el('h3', row.email, card); el('p', 'RSVP: ' + row.rsvp, card);
      const label = el('label', 'Attendance ', card), select = el('select', '', label);
      for (const [value, text] of [['unconfirmed', 'Unconfirmed'], ['attended', 'Attended'], ['did-not-attend', 'Did not attend']]) { const option = el('option', text, select); option.value = value; } select.value = row.attendance;
      const save = button('Save attendance', card, async () => { await request('/api/workspace/events/' + event.id + '/attendance', 'PATCH', { userId: row.userId, attendance: select.value, version: row.version }); await roster(event); await summary(); notify('Attendance saved.'); });
      save.dataset.locked = String(event.status === 'cancelled' || new Date(event.endsAt) > new Date()); save.disabled = save.dataset.locked === 'true'; select.disabled = save.disabled;
    }
    if (!container.childElementCount) el('p', 'No RSVPs yet.', container);
    rosterNext = d.next; document.getElementById('roster-next').hidden = !rosterNext;
  }
  form.noValidate = true;
  form.addEventListener('submit', event => { event.preventDefault(); action(async () => {
    clearErrors();
    const value = id => document.getElementById('event-' + id).value;
    const errors = {};
    if (!value('title').trim()) errors.title = 'Enter an event title.';
    for (const [key, id] of [['startsAt', 'start'], ['endsAt', 'end']]) if (!value(id) || !Number.isFinite(new Date(value(id)).getTime())) errors[key] = 'Choose a valid ' + id + ' date and time.';
    if (Object.keys(errors).length) { showErrors(errors); return; }
    const body = { title: value('title'), description: value('description'), startsAt: new Date(value('start')).toISOString(), endsAt: new Date(value('end')).toISOString(), timezone: value('timezone').trim(), visibility: value('visibility'), meetingUrl: value('link').trim(), status: value('status'), ...(editing ? { version: editing.version } : {}) };
    if (!editing && value('frequency')) {
      const weekdays = [...form.querySelectorAll('[name=weekday]:checked')].map(input => Number(input.value));
      body.recurrence = { frequency: value('frequency'), interval: Number(value('interval')),
        ...(value('frequency') === 'weekly' && weekdays.length ? { weekdays } : {}),
        ...(value('until') ? { until: value('until') } : {}) };
    }
    if (editing?.recurrence) body.scope = value('scope');
    if (body.scope === 'series' && !window.confirm('Apply these changes to all upcoming meetings in this series?')) return;
    if (body.status === 'cancelled' && !window.confirm('Cancel this event? It will be excluded from attendance totals.')) return;
    await request('/api/workspace/events' + (editing ? '/' + editing.id : ''), editing ? 'PATCH' : 'POST', body); form.hidden = true; await load(); notify('Event saved. No invitation emails were sent.'); await loadCalendar();
  }, true); });
  document.getElementById('new-event').addEventListener('click', () => edit(null)); document.getElementById('cancel-edit').addEventListener('click', () => { form.hidden = true; });
  document.getElementById('event-filters').addEventListener('submit', e => { e.preventDefault(); action(() => load()); });
  document.getElementById('events-next').addEventListener('click', () => action(() => load(next)));
  document.getElementById('roster-next').addEventListener('click', () => action(() => roster(rosterEvent, rosterNext)));
  document.getElementById('roster-close').addEventListener('click', () => { document.getElementById('event-roster').hidden = true; });
  const byId = id => document.getElementById(id);
  const month = byId('calendar-month'), grid = byId('calendar-grid'), agenda = byId('calendar-agenda');
  const filters = byId('calendar-filters'), calendarStatus = byId('calendar-status');
  const dayKey = d => localDate(d).slice(0, 10);
  month.value = dayKey(new Date()).slice(0, 7);
  byId('calendar-zone').textContent = 'Times shown in ' + Intl.DateTimeFormat().resolvedOptions().timeZone;
  async function monthPages(path, range, googleSource) {
    const events = [];
    let page;
    for (let i = 0; i < 5; i++) {
      const query = new URLSearchParams(range);
      if (page) query.set(googleSource ? 'page' : 'after', page);
      const d = await request(path + '?' + query);
      events.push(...d.events); page = d.next;
      if (!page) break;
    }
    return { events, truncated: !!page };
  }
  const sourceName = i => ['SWS Community Events', 'SWS Team Meetings'][i] || 'SWS calendar';
  let filterOwner = 'visitor';
  const personal = 'My calendar · Busy times';
  const localDates = new Map();
  function calendarFilters(sources) {
    const options = new Map();
    const organizer = managing() && (google?.calendarReady || sources.length);
    if (organizer) {
      sources.forEach((id, i) => options.set('source-' + id, sourceName(i)));
      if (!sources.length) options.set('google', 'Google meetings');
    }
    options.set('community', sourceName(0));
    if (staff() || developer()) options.set('team', sourceName(1));
    if (developer()) options.set('developers', 'Developer Meetings');
    options.set('holidays', 'Holidays');
    if (filterOwner !== 'visitor') {
      options.set('personal', personal);
      options.set('birthdays', 'Birthdays');
    }
    const controls = new Map();
    filters.replaceChildren();
    for (const [key, name] of options) {
      if (controls.has(name)) continue;
      const label = el('label', '', filters);
      const input = el('input', '', label);
      input.type = 'checkbox';
      const storageKey = 'sws.calendar.v1:' + JSON.stringify([filterOwner, name]);
      input.checked = !['personal', 'holidays', 'birthdays'].includes(key);
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved !== null) input.checked = saved === 'true';
      } catch { /* Storage may be disabled. */ }
      input.addEventListener('change', () => {
        try { localStorage.setItem(storageKey, String(input.checked)); } catch {}
      });
      label.append(name);
      controls.set(name, input);
      if (key === 'holidays' || key === 'birthdays') {
        const picker = el('input', '', filters);
        picker.type = 'file';
        picker.accept = '.ics,text/calendar';
        picker.setAttribute('aria-label', name + ' calendar file');
        const update = () => { picker.hidden = !input.checked; };
        input.addEventListener('change', update);
        update();
        picker.onchange = async () => {
          const file = picker.files[0];
          if (!file) return;
          try {
            if (file.size > 1000000) throw Error();
            const dates = [];
            const content = (await file.text()).replace(/\r?\n[ \t]/g, '');
            for (const block of content.split('BEGIN:VEVENT').slice(1)) {
              const event = block.split('END:VEVENT')[0];
              const date = /^DTSTART(?:;VALUE=DATE)?:(\d{4})(\d{2})(\d{2})$/m.exec(event);
              if (!date || /^STATUS:CANCELLED$/m.test(event)) continue;
              const repeat = /^RRULE:(.+)$/m.exec(event)?.[1];
              if (repeat && repeat !== 'FREQ=YEARLY') continue;
              dates.push({ date: date[1] + '-' + date[2] + '-' + date[3], yearly: !!repeat,
                title: /^SUMMARY:(.+)$/m.exec(event)?.[1].slice(0, 150) || name });
              if (dates.length > 2000) throw Error();
            }
            if (!dates.length) throw Error();
            localDates.set(name, dates);
            filters.onchange?.();
          } catch { notify('Choose an ICS file under 1 MB with all-day dates or simple yearly repeats.'); }
        };
      }
    }
    filters.hidden = !controls.size;
    return controls;
  }
  async function loadCalendar() {
    if (detailId) return;
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month.value);
    if (!m || +m[1] < 1000 || +m[1] > 9998) throw Error('Choose a valid month.');
    const year = +m[1], index = +m[2] - 1;
    const first = new Date(year, index, 1), last = new Date(year, index + 1, 1);
    const range = { start: first.toISOString(), end: last.toISOString() };
    grid.replaceChildren(); agenda.replaceChildren();
    filters.onchange = null;
    calendarStatus.textContent = 'Loading calendar…';
    let sws;
    try { sws = await monthPages(prefix(), range, false); }
    catch (e) { calendarStatus.textContent = 'Could not load this month.'; throw e; }
    let remote = { events: [] };
    const sourceErrors = new Map();
    const sources = google?.displaySources || [];
    const controls = calendarFilters(sources);
    if (managing() && (google?.calendarReady || sources.length)) {
      // The two reads share one account lease. Keep them sequential and isolate errors.
      for (let i = 0; i < (sources.length || 1); i++) {
        const name = sources.length ? sourceName(i) : 'Google Calendar';
        try {
          const part = await monthPages('/api/workspace/google-calendar/agenda',
            sources.length ? { ...range, source: String(i) } : range, true);
          remote.events.push(...part.events.map(e => ({ ...e, name, source: sources[i] })));
          remote.truncated ||= part.truncated;
        } catch { sourceErrors.set(name, ' Could not load ' + name + '.'); }
      }
    }
    const linked = new Set(sws.events.filter(e => e.googleCalendar)
      .map(e => JSON.stringify([e.googleCalendar.calendarId, e.googleCalendar.eventId])));
    function eventCalendar(event) {
      const i = sources.indexOf(event.googleCalendar?.calendarId);
      if (event.visibility === 'developers') return 'Developer Meetings';
      if (i >= 0) return sourceName(i);
      return sourceName(event.visibility === 'staff' || event.visibility === 'test' ? 1 : 0);
    }
    const entries = [
      ...sws.events.map(e => ({ category: eventCalendar(e), title: e.title, start: e.startsAt, end: e.endsAt, cancelled: e.status === 'cancelled', href: (me ? '/workspace/events/' : '/events/') + e.id })),
      ...remote.events.filter(e => !linked.has(JSON.stringify([e.source || google?.calendarId, e.eventId]))).map(e => ({ title: e.title, start: e.start, end: e.end, href: e.url, google: e.name }))
    ].filter(e => e.start && Number.isFinite(Date.parse(e.start)));
    let busyDates = [], busyRequested = false;
    async function refreshFilters() {
      renderMonth();
      if (!controls.get(personal)?.checked || busyRequested) return;
      busyRequested = true;
      try {
        const data = await request('/api/workspace/availability');
        if (!data.connected) sourceErrors.set(personal, ' Connect your personal calendar in My Workspace.');
        else {
          busyDates = data.busy.filter(b => Date.parse(b.start) < +last && Date.parse(b.end) > +first)
            .map(b => ({ ...b, title: 'Busy', category: personal }));
          sourceErrors.set(personal, ' Personal busy times cover the next 14 days only.');
        }
      } catch { sourceErrors.set(personal, ' Personal availability could not be verified.'); }
      if (filters.onchange === refreshFilters) renderMonth();
    }
    function renderMonth() {
      grid.replaceChildren();
      agenda.replaceChildren();
      const enabled = name => controls.get(name)?.checked !== false;
      const items = [...entries, ...busyDates].filter(e => enabled(e.category || e.google));
      for (const name of ['Holidays', 'Birthdays']) {
        if (!controls.get(name)?.checked) continue;
        if (!localDates.has(name)) sourceErrors.set(name, ' Choose a ' + name.toLowerCase() + ' ICS file. Dates stay in this tab.');
        else sourceErrors.delete(name);
        for (const entry of localDates.get(name) || []) {
          const start = entry.yearly ? m[1] + entry.date.slice(4) : entry.date;
          if (start.startsWith(m[0]) && start >= entry.date && dayKey(new Date(start + 'T00:00:00')) === start)
            items.push({ title: entry.title, start });
        }
      }
      const googleError = [...sourceErrors].filter(([name]) => enabled(name)).map(([, message]) => message).join('');
      const allDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
      const local = v => new Date(allDay(v) ? v + 'T00:00:00' : v);
      const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
      const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
      const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
      for (let i = 0; i < 7; i++) el('strong', weekday.format(new Date(2024, 0, 7 + i)), grid);
      for (let i = 0; i < first.getDay(); i++) el('div', '', grid).setAttribute('aria-hidden', 'true');
      function item(parent, e, day) {
        const start = local(e.start);
        const label = (allDay(e.start) ? 'All day' : dayKey(start) === day ? timeFormat.format(start) : 'Continues') + ' · ' + e.title + (e.cancelled ? ' (cancelled)' : '') + (e.google ? ' · ' + e.google : '');
        if (!e.href) { el('span', label, parent); return; }
        const link = el('a', label, parent); link.href = e.href;
        if (e.google) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      }
      for (let d = new Date(first); d < last; d.setDate(d.getDate() + 1)) {
        const day = dayKey(d), tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
        const events = items.filter(e => local(e.start) < tomorrow && (dayKey(local(e.start)) === day || local(e.end) > d)).sort((a,b) => local(a.start) - local(b.start));
        const cell = el('div', '', grid); cell.className = 'community-calendar-day'; cell.setAttribute('role', 'group'); cell.setAttribute('aria-label', dateFormat.format(d));
        el('strong', String(d.getDate()), cell);
        events.forEach(e => item(cell, e, day));
        if (events.length) {
          const row = el('li', '', agenda); el('h3', dateFormat.format(d), row);
          const ul = el('ul', '', row); events.forEach(e => item(el('li', '', ul), e, day));
        }
      }
      calendarStatus.textContent = (items.length ? items.length + (items.length === 1 ? ' event shown.' : ' events shown.') : 'No events this month.') + (sws.truncated || remote.truncated ? ' Some events were omitted from this busy month.' : '') + googleError;
    }
    filters.onchange = refreshFilters;
    await refreshFilters();
  }
  byId('calendar-load').addEventListener('click', () => action(loadCalendar));

  for (const [id, offset] of [['calendar-prev', -1], ['calendar-next', 1]]) byId(id).addEventListener('click', () => action(async () => {
    const [y,m] = month.value.split('-').map(Number);
    if (!y || !m) throw Error('Choose a valid month.');
    month.value = dayKey(new Date(y,m - 1 + offset,1)).slice(0,7);
    await loadCalendar();
  }));
  async function refreshGoogle(publish, defaultCalendar, visibility) {
    const status = byId('sync-state');
    const target = byId('google-series');
    target.replaceChildren();
    status.textContent = 'Checking the next 180 days…';
    try {
      const result = await request('/api/workspace/google-calendar/refresh', 'POST', publish ? { publish, defaultCalendar, visibility } : {});
      google = { ...google, calendarName: result.calendarName, lastRefresh: result.refreshedAt };
      showSource(google);
      const total = rows => rows.reduce((sum, row) => sum + row.count, 0);
      const pending = total(result.candidates);
      const published = total(result.published);
      const found = pending + published;
      status.textContent = (found
        ? found + ' recurring ' + (found === 1 ? 'date' : 'dates') + ' found · ' + published + ' published · ' + pending + ' awaiting approval'
        : 'No eligible recurring meetings in the next 180 days. Check the calendar above or choose another source.') +
        (result.conflicts ? ' Meetings needing review: ' + result.conflicts + '.' : '');
      if (found) el('p', 'Next 180 days · Times shown in your local time zone', target);
      function card(series, label) {
        const row = el('article', '', target);
        el('strong', label, row);
        el('h3', series.title, row);
        el('p', series.count + (series.count === 1 ? ' date' : ' dates') + ' · Next ' +
          new Date(series.next).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), row);
        return row;
      }
      const labels = { public: 'Public', members: 'Community members', staff: 'Employees and contractors', developers: 'Developers and administrators' };
      for (const series of result.candidates) {
        const row = card(series, 'Awaiting approval');
        const source = series.defaultVisibility ? google.calendarId : undefined;
        if (series.defaultVisibility) el('p', 'Google visibility · Default', row);
        const select = el('select', '', el('label', 'SWS audience', row));
        for (const [key, label] of Object.entries(labels)) {
          if ((key === 'developers' && !developer()) || (key === 'staff' && !staff())) continue;
          select.add(new Option(label, key));
        }
        button('Publish ' + series.title, row, async () => {
          if (!window.confirm('Publish upcoming titles and dates for “' + series.title + '” for this audience? ' + labels[select.value] + '.' + (source ? ' This includes future dates with default Google visibility. Private dates stay hidden.' : ''))) return;
          await refreshGoogle(series.id, source, select.value);
          await load();
          await loadCalendar();
        });
      }
      for (const series of result.published) card(series, 'Published · ' + labels[series.visibility]);
    } catch (error) {
      status.textContent = 'Google refresh failed. ' + error.message;
    }
  }
  byId('google-refresh').onclick = () => action(async () => {
    await refreshGoogle();
    await load();
    await loadCalendar();
  });
  function showSource(info) {
    byId('calendar-source').hidden = !info.connected || !info.choices?.length;
    if (byId('calendar-source').hidden) return;
    byId('source-name').textContent = sourceName(info.choices.indexOf(info.calendarId));
    byId('source-id').textContent = 'Calendar ID · ' + info.calendarId;
    byId('source-time').textContent = info.lastRefresh ? 'Last successful refresh · ' + new Date(info.lastRefresh).toLocaleString() : 'No successful refresh recorded';
    const select = byId('source-select');
    select.replaceChildren();
    info.choices.forEach((id, i) => {
      const label = sourceName(i);
      select.add(new Option(label + ' · …' + id.split('@')[0].slice(-12), id));
    });
    select.value = info.calendarId;
  }
  byId('source-select').onchange = () => action(async () => {
    const calendarId = byId('source-select').value;
    byId('google-series').replaceChildren();
    byId('sync-state').textContent = 'Loading selected calendar…';
    try {
      await request('/api/workspace/google-calendar/calendar', 'POST', { calendarId });
      google = { ...google, calendarId, calendarName: null, lastRefresh: null };
      showSource(google);
    } catch (error) {
      showSource(google);
      byId('sync-state').textContent = 'Could not switch calendars. ' + error.message;
      return;
    }
    await refreshGoogle();
    await load();
    await loadCalendar();
  });
  async function googleStatus() {
    if (!managing()) return;
    google = await request('/api/workspace/google-calendar');
    document.getElementById('google-calendar-state').textContent = !google.configured ? 'Google Calendar is awaiting administrator setup. You can save SWS events without a meeting link.' : !google.connected ? 'Connect your Google account to access your SWS calendar.' : !google.calendarReady ? (google.calendarCreationUnknown ? 'Calendar creation could not be confirmed. Contact an administrator before creating another.' : 'Connected as ' + google.email + '. Create your SWS business calendar next.') : 'Connected as ' + google.email + '. Ready to link events and request Google Meet rooms.';
    showSource(google);
    if (!google.preview && google.connected && google.calendarReady && !google.writeReady)
      byId('google-calendar-state').textContent = 'Connected as ' + google.email + '. Calendar imports only.';
    if (google.preview && google.connected && google.calendarReady)
      byId('google-calendar-state').textContent = 'Connected as ' + google.email + '. Real Google meetings are read-only in Preview.';
    document.getElementById('google-connect').hidden = !google.configured;
    document.getElementById('google-connect').textContent = google.connected ? 'Reconnect Google Calendar' : 'Connect Google Calendar';
    document.getElementById('google-create-calendar').hidden = !google.connected || google.calendarReady || google.calendarCreationUnknown;
    document.getElementById('google-disconnect').hidden = !google.connected;
    byId('google-refresh').hidden = !google.calendarReady;
    if (!google.calendarReady) {
      byId('google-series').replaceChildren();
      byId('sync-state').textContent = '';
    }

  }
  document.getElementById('google-connect').addEventListener('click', () => action(async () => { const d = await request('/api/workspace/google-calendar/connect', 'POST', {}), u = new URL(d.url); if (u.origin !== 'https://accounts.google.com') throw Error('Invalid Google connection address.'); location.assign(u.href); }));
  document.getElementById('google-create-calendar').addEventListener('click', () => action(async () => { await request('/api/workspace/google-calendar/calendar', 'POST', {}); await googleStatus(); await load(); notify('Your SWS Google calendar is ready. Link an event using its Google Calendar button.'); }));
  document.getElementById('google-disconnect').addEventListener('click', () => action(async () => { if (!window.confirm('Disconnect this website from your Google account? Existing Google events will remain.')) return; await request('/api/workspace/google-calendar', 'DELETE', {}); await googleStatus(); await load(); notify('Google connection removed from this website.'); await loadCalendar(); }));
  // Keep open calendars current without resetting an active form or an audience choice.
  if (!detailId) setInterval(() => {
    if (document.hidden || busy || !form.hidden || !byId('event-roster').hidden ||
        byId('event-period').value === 'past' || list.querySelector(':focus') ||
        list.querySelectorAll('.detail-card').length > 20) return;
    action(async () => {
      await load();
      await loadCalendar();
    });
  }, 5 * 60 * 1000);
  const googleQuery = new URLSearchParams(location.search), googleResult = googleQuery.get('google');
  const googleFailures = {
    GOOGLE_DENIED: 'Google permission was declined. Connect again and allow the requested Calendar access.',
    GOOGLE_CALLBACK: 'Google returned an incomplete connection response. Start a new connection from this page.',
    GOOGLE_CLIENT: 'Google rejected the OAuth client credentials. An administrator must check that the Vercel client ID and secret belong to the same Google Web application client.',
    GOOGLE_GRANT: 'Google rejected the authorization code. Start a fresh connection. If this repeats, an administrator must check the callback URI and OAuth client settings.',
    GOOGLE_REDIRECT: 'The Google callback URI does not match. An administrator must register the exact callback URI on the Google OAuth client.',
    GOOGLE_TOKEN_RESPONSE: 'Google did not return the credentials needed for a lasting connection. Reconnect and approve the requested access.',
    GOOGLE_RECONNECT: 'Google authorization could not be completed. Start a fresh connection.',
    GOOGLE_PERMISSION: 'Google did not allow access or did not provide a verified email. Check that this Google account is a listed test user and approve the requested permissions.',
    GOOGLE_STATE: 'This connection request expired or belongs to another sign-in. Start again in the same browser tab and stay signed in.',
    GOOGLE_BUSY: 'Another Google connection request is in progress. Wait a minute, then connect again.',
    GOOGLE_RATE_LIMIT: 'Google is temporarily limiting requests. Wait a minute, then connect again.',
    GOOGLE_UNAVAILABLE: 'The Google connection could not be completed. Retry once; if it repeats, share the support reference with us.'
  };
  const googleReference = /^[a-f0-9]{12}$/.test(googleQuery.get('reference') || '') ? ' Support reference: SWS-GOOGLE / ' + googleQuery.get('reference') + '.' : '';
  if (googleResult) history.replaceState(null, '', location.pathname);
  action(async () => {
    const response = await fetch('/api/workspace/me', { credentials: 'same-origin' });
    if (response.ok) {
      const account = await response.json();
      filterOwner = account.id || 'visitor';
      if (!account.publicAccount) me = account;
    }
    document.getElementById('organizer').hidden = !managing();
    const login = document.getElementById('member-login');
    if (me && login) { login.textContent = 'My workspace'; login.href = '/workspace'; }
    try { await googleStatus(); } catch (e) { notify(e.message); }
    if (google?.calendarReady && location.pathname === '/workspace/events') await refreshGoogle();
    if (!detailId) byId('calendar-section').hidden = false;
    await load();
    if (!detailId) await loadCalendar();
    await summary();
    if (googleResult && googleResult !== 'connected') notify((Object.hasOwn(googleFailures, googleQuery.get('reason')) ? googleFailures[googleQuery.get('reason')] : googleFailures.GOOGLE_UNAVAILABLE) + googleReference);
  });
})();
