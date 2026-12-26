'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { googleCalendarConfig, createGoogleCalendarService } = require('../lib/google-calendar-service');
function fixture(overrides = {}) {
  const config = googleCalendarConfig({ SWS_GOOGLE_CALENDAR_ENABLED: 'true', SWS_GOOGLE_CALENDAR_CLIENT_ID: 'client', SWS_GOOGLE_CALENDAR_CLIENT_SECRET: 'private-secret', SWS_GOOGLE_CALENDAR_ENCRYPTION_KEY: randomBytes(32).toString('base64') }, 'https://sws.example.com');
  const states = new Map(), connections = new Map(), held = new Set(), remote = new Map(), calls = [];
  let meetPending = false, uncertain = false;
  const store = {
    async putState(s) { states.set(s._id, s); },
    async consumeState(id, userId, sessionId) { const s = states.get(id); if (!s || s.userId !== userId || s.sessionId !== sessionId || s.expiresAt <= new Date()) return null; states.delete(id); return s; },
    async getConnection(id) { return connections.get(id); },
    async lock(id) { if (held.has(id)) return null; held.add(id); let record = connections.get(id) || {}; return { record, async save(data) { record = { ...record, ...data }; connections.set(id, record); }, async disconnect() { await this.save({ encrypted: null }); }, async release() { held.delete(id); } }; }
  };
  const request = async (url, options) => {
    calls.push({ url, ...options });
    if (overrides.request) { const response = await overrides.request(url, options); if (response) return response; }
    if (url === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600 }));
    if (url.includes('/userinfo')) return new Response(JSON.stringify({ sub: 'google-owner', email: 'organizer@example.com', email_verified: true }));
    if (url.endsWith('/calendars') && options.method === 'POST') { if (uncertain) throw Error('timeout'); return new Response(JSON.stringify({ id: 'sws-calendar', conferenceProperties: { allowedConferenceSolutionTypes: ['hangoutsMeet'] } })); }
    if (url.endsWith('/calendars/sws-calendar')) return new Response(JSON.stringify({ id: 'sws-calendar', conferenceProperties: { allowedConferenceSolutionTypes: ['hangoutsMeet'] } }));
    const id = url.includes('/events/') ? url.split('/events/')[1].split('?')[0] : JSON.parse(options.body || '{}').id;
    if (options.method === 'GET') return remote.has(id) ? new Response(JSON.stringify(remote.get(id))) : new Response('{}', { status: 404 });
    const body = JSON.parse(options.body), value = { ...(remote.get(id) || {}), ...body, id, htmlLink: 'https://calendar.google.com/calendar/event?eid=test', ...(body.conferenceData ? (meetPending ? { conferenceData: { createRequest: { status: { statusCode: 'pending' } } } } : { hangoutLink: 'https://meet.google.com/abc-defg-hij', conferenceData: { createRequest: { status: { statusCode: 'success' } } } }) : {}) };
    remote.set(id, value); return new Response(JSON.stringify(value));
  };
  const service = createGoogleCalendarService(config, store, request);
  async function connect() { const { url } = await service.start('u', 's'); await service.callback('u', 's', new URL(url).searchParams.get('state'), 'code'); }
  const event = { _id: randomUUID(), title: 'Engineering session', description: 'Community', startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000), timezone: 'America/Los_Angeles', status: 'scheduled', meetingUrl: '', version: 0 };
  const data = { async get() { return event; }, async update(id, fields, version) { if (version !== event.version) return null; Object.assign(event, fields, { version: version + 1 }); return event; } };
  return { config, service, store, states, connections, held, remote, calls, connect, data, event, setPending: v => { meetPending = v; }, setUncertain: v => { uncertain = v; } };
}
test('Google config fails closed; OAuth is scoped to app-created calendars with single-use session-bound state and PKCE', async () => {
  assert.equal(googleCalendarConfig({}, 'https://sws.example.com'), null); assert.throws(() => googleCalendarConfig({ SWS_GOOGLE_CALENDAR_ENABLED: 'true' }, 'https://sws.example.com'));
  const f = fixture(), url = new URL((await f.service.start('u', 's')).url), state = url.searchParams.get('state');
  assert.equal(url.origin, 'https://accounts.google.com'); assert.match(url.searchParams.get('scope'), /calendar.app.created/); assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(!JSON.stringify([...f.states.values()]).includes(state));
  await assert.rejects(f.service.callback('other', 's', state, 'code'), { code: 'GOOGLE_STATE' }); await assert.rejects(f.service.callback('u', 'other', state, 'code'), { code: 'GOOGLE_STATE' });
  await f.service.callback('u', 's', state, 'code'); await assert.rejects(f.service.callback('u', 's', state, 'code'), { code: 'GOOGLE_STATE' });
  assert.ok(!JSON.stringify(f.connections.get('u')).includes('private-access')); assert.ok(!JSON.stringify(await f.service.status('u')).includes('private-refresh'));
  const tokenCall = f.calls.find(c => c.url.endsWith('/token')); assert.ok(new URLSearchParams(tokenCall.body).get('code_verifier'));
});
test('business calendar creation is explicit and not repeated; ambiguous failures stop duplicate calendar creation', async () => {
  const f = fixture(); await f.connect(); assert.equal(f.calls.filter(c => c.url.endsWith('/calendars')).length, 0);
  await f.service.createCalendar('u'); await f.service.createCalendar('u'); assert.equal(f.calls.filter(c => c.url.endsWith('/calendars')).length, 1);
  const uncertain = fixture(); await uncertain.connect(); uncertain.setUncertain(true); await assert.rejects(uncertain.service.createCalendar('u'), { code: 'GOOGLE_UNAVAILABLE' });
  assert.equal((await uncertain.service.status('u')).calendarCreationUnknown, true); await assert.rejects(uncertain.service.createCalendar('u'), { code: 'GOOGLE_CALENDAR_UNKNOWN' }); assert.equal(uncertain.calls.filter(c => c.url.endsWith('/calendars')).length, 1);
});
test('Calendar/Meet sync uses stable event ID, creates no attendees, updates SWS link, and does not duplicate on retry', async () => {
  const f = fixture(); await f.connect(); await f.service.createCalendar('u');
  const first = await f.service.sync('u', f.data, f.event._id, 0, true); assert.equal(first.meetStatus, 'success'); assert.equal(f.event.meetingUrl, 'https://meet.google.com/abc-defg-hij'); assert.equal(f.event.googleCalendar.ownerId, 'u'); assert.equal(f.event.googleCalendar.swsVersion, f.event.version);
  const create = f.calls.find(c => c.url.includes('/events?')); const body = JSON.parse(create.body); assert.equal(body.id, 'c' + f.event._id.replace(/-/g, '')); assert.equal(body.attendees, undefined); assert.ok(create.url.includes('conferenceDataVersion=1')); assert.ok(body.conferenceData.createRequest.requestId);
  await f.service.sync('u', f.data, f.event._id, 1, true); assert.equal(f.calls.filter(c => c.url.includes('/events?')).length, 1); assert.equal(f.remote.size, 1);
  const patch = f.calls.find(c => c.method === 'PATCH'); assert.equal(JSON.parse(patch.body).conferenceData, undefined);
  await assert.rejects(f.service.sync('other-user', f.data, f.event._id, f.event.version, true), { code: 'GOOGLE_OWNER' });
  await assert.rejects(f.service.sync('u', f.data, f.event._id, 0, true), { code: 'GOOGLE_EVENT_CHANGED' });
});
test('pending Meet request is reused instead of creating another conference; disconnect keeps remote events', async () => {
  const f = fixture(); await f.connect(); await f.service.createCalendar('u'); f.setPending(true);
  assert.equal((await f.service.sync('u', f.data, f.event._id, 0, true)).meetStatus, 'pending');
  await f.service.sync('u', f.data, f.event._id, f.event.version, true); const patches = f.calls.filter(c => c.method === 'PATCH'); assert.equal(JSON.parse(patches.at(-1).body).conferenceData, undefined);
  await f.service.disconnect('u'); assert.equal((await f.service.status('u')).connected, false); assert.equal(f.remote.size, 1);
  await assert.rejects(f.service.sync('u', f.data, f.event._id, f.event.version, true), { code: 'GOOGLE_RECONNECT' });
});
test('event conflict after Google save preserves remote event and retry reuses it', async () => {
  const f = fixture(); await f.connect(); await f.service.createCalendar('u'); const update = f.data.update; f.data.update = async () => null;
  await assert.rejects(f.service.sync('u', f.data, f.event._id, 0, true), { code: 'GOOGLE_EVENT_CHANGED' }); assert.equal(f.remote.size, 1);
  f.data.update = update; await f.service.sync('u', f.data, f.event._id, 0, true); assert.equal(f.remote.size, 1); assert.equal(f.calls.filter(c => c.url.includes('/events?')).length, 1);
});

test('OAuth failures distinguish client credentials, rejected codes and missing tokens without exposing provider details', async () => {
  for (const [oauth, code] of [['invalid_client', 'GOOGLE_CLIENT'], ['invalid_grant', 'GOOGLE_GRANT'], ['redirect_uri_mismatch', 'GOOGLE_REDIRECT'], ['__proto__', 'GOOGLE_RECONNECT'], ['unknown', 'GOOGLE_RECONNECT']]) {
    const f = fixture({ request: async url => url.endsWith('/token') ? new Response(JSON.stringify({ error: oauth, error_description: 'private-secret private-code private-token' }), { status: 400 }) : null });
    await assert.rejects(f.connect(), e => { assert.equal(e.code, code); assert.equal(e.stage, 'token'); assert.ok(!JSON.stringify(e).includes('private-')); return true; });
    assert.equal((await f.service.status('u')).connected, false);
    assert.equal(f.held.size, 0);
  }
  const missing = fixture({ request: async url => url.endsWith('/token') ? new Response(JSON.stringify({ access_token: 'private-access', expires_in: 3600 })) : null });
  await assert.rejects(missing.connect(), { code: 'GOOGLE_TOKEN_RESPONSE', stage: 'token' });
});
test('callback errors identify profile and database stages; unexpected exception details stay private', async () => {
  const profile = fixture({ request: async url => url.includes('/userinfo') ? new Response(JSON.stringify({ sub: 'owner', email: 'owner@example.com', email_verified: false })) : null });
  await assert.rejects(profile.connect(), { code: 'GOOGLE_PERMISSION', stage: 'profile' });
  const database = fixture(); database.store.consumeState = async () => { throw Error('private database credentials'); };
  await assert.rejects(database.connect(), e => { assert.equal(e.code, 'GOOGLE_UNAVAILABLE'); assert.equal(e.stage, 'state'); assert.ok(!JSON.stringify(e).includes('credentials')); return true; });
});

test('organizer agenda reads only the linked app calendar and excludes private Google fields', async () => {
  let request;
  const f = fixture({ request(url, options) {
    if (options.method !== 'GET' || !url.includes('/events?')) return;
    request = new URL(url);
    return Response.json({ nextPageToken: 'next', items: [
      { summary: 'Team time', start: { date: '2026-11-23' }, end: { date: '2026-11-24' }, htmlLink: 'https://calendar.google.com/calendar/event?eid=test', description: 'private', attendees: [{ email: 'private@example.com' }] },
      { summary: 'Another event', htmlLink: 'https://other.example.com/event' },
      { summary: 'Synced copy', extendedProperties: { private: { swsEventId: 'linked' } } }
    ] });
  } });
  const start = new Date('2026-11-01T07:00:00.000Z'), end = new Date('2026-12-01T08:00:00.000Z');
  await f.connect();
  await assert.rejects(f.service.agenda('u', start, end), { code: 'GOOGLE_CALENDAR_REQUIRED' });
  await assert.rejects(f.service.agenda('other', start, end), { code: 'GOOGLE_RECONNECT' });
  await f.service.createCalendar('u');
  const result = await f.service.agenda('u', start, end, 'page');
  assert.equal(request.pathname, '/calendar/v3/calendars/sws-calendar/events');
  assert.equal(request.searchParams.get('singleEvents'), 'true');
  assert.equal(request.searchParams.get('pageToken'), 'page');
  assert.equal(request.searchParams.get('timeMin'), start.toISOString());
  assert.deepEqual(result.events[0], { title: 'Team time', start: '2026-11-23', end: '2026-11-24', url: 'https://calendar.google.com/calendar/event?eid=test' });
  assert.equal(result.events[1].url, undefined);
  assert.equal(result.events.length, 2);
  assert.equal(result.next, 'next');
});

test('refresh uses the connected calendar and imported occurrences patch only their original Google instance', async () => {
  const f = fixture({ request: url => url.includes('/events?') ? Response.json({ items: [] }) : null });
  await f.connect();
  await f.service.createCalendar('u');
  let args;
  await f.service.refresh('u', { refreshGoogle(...values) { args = values; return { refreshedAt: new Date() }; } }, 'series', ['public']);
  assert.deepEqual(args.slice(1), ['u', 'sws-calendar', 'series', ['public']]);
  const eventId = 'series_20300101T100000Z';
  f.event.googleCalendar = { eventId, masterId: 'series', calendarId: 'sws-calendar', ownerId: 'u', etag: 'v1' };
  f.remote.set(eventId, { id: eventId, recurringEventId: 'series', etag: 'v2' });
  await assert.rejects(f.service.sync('u', f.data, f.event._id, 0, false), { code: 'GOOGLE_EVENT_CHANGED' });
  f.event.googleCalendar.etag = 'v2';
  await f.service.sync('u', f.data, f.event._id, 0, false);
  const write = f.calls.find(c => c.method === 'PATCH');
  assert.ok(write.url.includes('/events/' + eventId + '?'));
  assert.equal(write.headers['If-Match'], 'v2');
  assert.equal(JSON.parse(write.body).description, undefined);
  assert.equal(f.remote.size, 1);
});

test('new weekly SWS series exports a Google rule with inclusive local end and refuses a second publication', async () => {
  const f = fixture();
  await f.connect();
  await f.service.createCalendar('u');
  f.event.recurrence = { frequency: 'weekly', interval: 2, weekdays: [1, 3], until: '2030-04-01' };
  f.event.seriesId = f.event._id;
  f.data.publishable = async event => !event.googleCalendar;
  await f.service.sync('u', f.data, f.event._id, 0, false, true);
  const body = JSON.parse(f.calls.find(c => c.url.includes('/events?')).body);
  assert.deepEqual(body.recurrence, ['RRULE:FREQ=WEEKLY;INTERVAL=2;WKST=MO;BYDAY=MO,WE;UNTIL=20300402T065959Z']);
  assert.equal(f.event.googleCalendar.nativeMaster, true);
  await assert.rejects(f.service.sync('u', f.data, f.event._id, 1, false, true), { code: 'GOOGLE_SERIES' });
});

test('Preview selects only approved calendars and blocks every real event write', async () => {
  const f = fixture({ request(url) {
    if (url.includes('/events?')) return Response.json({ summary: 'Business', items: [] });
    if (url.endsWith('/calendars/business')) return Response.json({ id: 'business', summary: 'Business' });
  } });
  Object.assign(f.config, { preview: true });
  f.config.calendars.push('business', 'sws-calendar');
  await f.connect();
  assert.equal((await f.service.status('u')).calendarId, 'business');
  await assert.rejects(f.service.select('u', 'primary'), { code: 'GOOGLE_OWNER' });
  await assert.rejects(f.service.createCalendar('u'), { code: 'GOOGLE_OWNER' });
  await f.service.select('u', 'sws-calendar');
  assert.equal((await f.service.status('u')).calendarId, 'sws-calendar');
  await f.service.select('u', 'business');
  const data = { refreshGoogle: async (window, user, id) => {
    assert.equal(id, 'business'); return { refreshedAt: new Date() };
  } };
  await f.service.refresh('u', data, undefined, ['public']);
  assert.equal((await f.service.status('u')).calendarName, 'Business');
  for (const visibility of ['public', 'staff', 'members']) {
    f.event.visibility = visibility;
    await assert.rejects(f.service.sync('u', f.data, f.event._id, 0, false), { code: 'PREVIEW_READ_ONLY' });
  }
  assert.ok(!f.calls.some(c => c.url.includes('/calendars/') && c.method !== 'GET'));
});

test('Preview can only insert a single private test copy with no invitations', async () => {
  const f = fixture();
  f.config.preview = true;
  f.config.calendars.push('business');
  await f.connect();
  f.event.visibility = 'test';
  await assert.rejects(f.service.sync('u', f.data, f.event._id, 0, false), { code: 'PREVIEW_READ_ONLY' });
  f.event.createdBy = 'u';
  await assert.rejects(f.service.sync('u', f.data, f.event._id, 0, true), { code: 'PREVIEW_READ_ONLY' });
  await f.service.sync('u', f.data, f.event._id, 0, false);
  await assert.rejects(f.service.sync('u', f.data, f.event._id, 1, false), { code: 'PREVIEW_READ_ONLY' });
  const writes = f.calls.filter(c => c.url.includes('/calendars/') && c.method !== 'GET');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, 'POST');
  assert.match(writes[0].url, /business\/events\?sendUpdates=none/);
  const body = JSON.parse(writes[0].body);
  assert.equal(body.visibility, 'private');
  assert.equal(body.transparency, 'transparent');
  assert.equal(body.attendees, undefined);
  assert.equal(body.description, undefined);
  assert.equal(body.conferenceData, undefined);
});

test('shared organizer agenda includes defaults and rejects stale calendar approvals', async () => {
  const f = fixture({ request(url) {
    if (url.includes('/events?')) return Response.json({ items: [undefined, 'default', 'public', 'private', 'confidential']
      .map((visibility, id) => ({ id: String(id), visibility, start: {}, end: {} })) });
  } });
  f.config.preview = true;
  f.config.calendars.push('business', 'legacy');
  await f.connect();
  const agenda = await f.service.agenda('u', new Date(), new Date(Date.now() + 86400000));
  assert.deepEqual(agenda.events.map(e => e.eventId), ['0', '1', '2']);
  await assert.rejects(f.service.refresh('u', {}, 'master', ['public'], 'legacy'), { code: 'GOOGLE_OWNER' });
  await f.service.refresh('u', { refreshGoogle: async window => {
    assert.equal(window.approveDefault, true);
    return { refreshedAt: new Date() };
  } }, 'master', ['public'], 'business');
});

test('personal busy times have independent consent, credentials and owner-only sanitized results', async () => {
  const start = '2030-01-01T12:00:00.000Z', end = '2030-01-01T13:00:00.000Z';
  const f = fixture({ request(url, options) {
    if (url.endsWith('/freeBusy')) {
      assert.deepEqual(JSON.parse(options.body).items, [{ id: 'primary' }]);
      return Response.json({ calendars: { primary: { busy: [{ start, end, summary: 'Private' }] } } });
    }
  } });
  await f.connect();
  const consent = new URL((await f.service.start('busy:u', 'session', true)).url);
  assert.match(consent.searchParams.get('scope'), /calendar.freebusy$/);
  const state = consent.searchParams.get('state');
  await assert.rejects(f.service.callback('u', 'session', state, 'code'), { code: 'GOOGLE_STATE' });
  await f.service.callback('busy:u', 'session', state, 'code');
  assert.deepEqual(await f.service.availability('other'), { connected: false });
  assert.deepEqual((await f.service.availability('u', new Date(start))).busy, [{ start, end }]);
  await f.service.disconnect('busy:u');
  assert.equal((await f.service.status('u')).connected, true);
  assert.equal((await f.service.availability('u')).connected, false);
});

test('automatic checks refresh both approved calendars independently without changing the selected source', async () => {
  const f = fixture({ request(url) {
    if (url.includes('/events?')) return Response.json({ items: [] });
  } });
  f.config.preview = true;
  f.config.calendars.push('business', 'previous');
  await f.connect();
  const sources = [];
  const data = { async refreshGoogle(window, user, id, publish) {
    sources.push([user, id, window.autoPublic, publish]);
    if (id === 'business') throw Error('source unavailable');
  } };
  await assert.rejects(f.service.refreshSources('u', data, ['public'], 'different'), { code: 'GOOGLE_OWNER' });
  assert.deepEqual(await f.service.refreshSources('u', data, ['public'], 'google-owner'), ['business']);
  assert.deepEqual(sources, [['u', 'business', true, undefined], ['u', 'previous', false, undefined]]);
  assert.equal((await f.service.status('u')).calendarId, 'business');
  assert.ok(f.calls.filter(c => c.url.includes('/calendars/')).every(c => c.method === 'GET'));
});

test('automatic refresh is throttled and stops after access loss or a Google account change', async () => {
  const f = fixture();
  await f.connect();
  let calls = 0;
  const member = { roles: ['admin'], permissions: ['events:manage'] };
  let current = member;
  const sync = require('../lib/calendar-refresh').calendarRefresh({ googleCalendar: f.store },
    { async refreshSources() { calls++; return []; } }, { current: async () => current });
  await sync.check();
  assert.equal(calls, 0);
  await sync.bind('u', 'admin@example.test');
  await Promise.all([sync.check(), sync.check()]);
  await sync.check();
  assert.equal(calls, 1);
  current = null;
  f.connections.get('sws:calendar-refresh').nextCheck = new Date(0);
  await sync.check();
  current = member;
  f.connections.get('sws:calendar-refresh').nextCheck = new Date(0);
  f.connections.get('u').googleSubject = 'other';
  await sync.check();
  assert.equal(calls, 1);
});

test('organizer display reads only the two configured calendars without changing the write destination', async () => {
  const f = fixture({ request(url) {
    if (url.includes('/events?')) return Response.json({ items: [
      { id: 'one', summary: new URL(url).pathname.split('/').at(-2) },
      { id: 'private', visibility: 'private' }, { visibility: 'confidential' },
      { extendedProperties: { private: { swsPreviewTest: 'test' } } }
    ] });
  } });
  f.config.display.push('business', 'team');
  await f.connect();
  const start = new Date(), end = new Date(+start + 86400000);
  for (const [i, name] of ['business', 'team'].entries()) {
    const result = await f.service.agenda('u', start, end, undefined, i);
    assert.deepEqual(result.events.map(e => e.title), [name]);
  }
  await assert.rejects(f.service.agenda('u', start, end, undefined, 2), { code: 'GOOGLE_OWNER' });
  await assert.rejects(f.service.agenda('u', start, end, undefined, 'primary'), { code: 'GOOGLE_OWNER' });
  assert.equal(f.connections.get('u').calendarId, null);
  assert.ok(f.calls.filter(c => c.url.includes('/calendars/')).every(c => c.method === 'GET'));
});

test('production shared sync requires opt-in and never redirects organizer exports to the review source', async () => {
  const env = { VERCEL_ENV: 'production', SWS_GOOGLE_CALENDAR_ENABLED: 'true',
    SWS_GOOGLE_CALENDAR_CLIENT_ID: 'client', SWS_GOOGLE_CALENDAR_CLIENT_SECRET: 'fixture',
    SWS_GOOGLE_CALENDAR_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SWS_GOOGLE_DISPLAY_IDS: 'c_abc@group.calendar.google.com,c_def@group.calendar.google.com' };
  const config = () => googleCalendarConfig(env, 'https://example.test');
  assert.deepEqual(config().calendars, []);
  env.SWS_GOOGLE_SHARED_SYNC_ENABLED = 'true';
  assert.equal(config().preview, false);
  assert.deepEqual(config().calendars, env.SWS_GOOGLE_DISPLAY_IDS.split(','));
  const f = fixture({ request(url) {
    if (url.endsWith('/calendars/team')) return Response.json({ id: 'team' });
    if (url.includes('/events?') && url.includes('/team/')) return Response.json({ items: [] });
  } });
  await f.connect();
  await f.service.createCalendar('u');
  f.config.productionSync = true;
  f.config.calendars.push('sws-calendar', 'team');
  await f.service.select('u', 'team');
  await f.service.refresh('u', { async refreshGoogle(window, user, id) {
    assert.equal(window.autoPublic, false);
    assert.equal(id, 'team');
    return { refreshedAt: new Date() };
  } }, undefined, ['public'], undefined, 'public', true);
  f.event.visibility = 'developers';
  await f.service.sync('u', f.data, f.event._id, 0, false);
  const write = f.calls.find(c => c.method === 'POST' && c.url.includes('/events'));
  assert.match(write.url, /calendars\/sws-calendar\/events/);
  assert.equal(JSON.parse(write.body).visibility, 'private');
  f.event.googleCalendar.external = true;
  await assert.rejects(f.service.sync('u', f.data, f.event._id, f.event.version, false), { code: 'GOOGLE_IMPORTED' });
});
