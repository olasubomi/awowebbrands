'use strict';
const { randomBytes, createHash, randomUUID } = require('node:crypto');
const { googleRule } = require('./recurrence');
const { readWindow } = require('./google-occurrences');
const { seal, unseal } = require('./jira-service');
const digest = s => createHash('sha256').update(s).digest('hex');
class GoogleCalendarError extends Error { constructor(code, status = 503, uncertain = false) { super(code); this.code = code; this.status = status; this.uncertain = uncertain; } }
function googleCalendarConfig(env, origin) {
  if (env.SWS_GOOGLE_CALENDAR_ENABLED !== 'true') return null;
  const key = Buffer.from(env.SWS_GOOGLE_CALENDAR_ENCRYPTION_KEY || '', 'base64');
  if (!origin?.startsWith('https://') || !env.SWS_GOOGLE_CALENDAR_CLIENT_ID || !env.SWS_GOOGLE_CALENDAR_CLIENT_SECRET || key.length !== 32 || key.toString('base64') !== env.SWS_GOOGLE_CALENDAR_ENCRYPTION_KEY) throw new GoogleCalendarError('SETUP_REQUIRED');
  const preview = env.VERCEL_ENV === 'preview';
  const display = ((preview ? env.SWS_GOOGLE_CALENDAR_IDS : env.SWS_GOOGLE_DISPLAY_IDS) || '').split(',').filter(Boolean);
  const productionSync = env.VERCEL_ENV === 'production' && env.SWS_GOOGLE_SHARED_SYNC_ENABLED === 'true';
  const calendars = preview || productionSync ? display : [];
  if (display.some(id => !/^c_[a-f0-9]+@group\.calendar\.google\.com$/.test(id))) throw new GoogleCalendarError('SETUP_REQUIRED');
  return { preview, productionSync, display, calendars, key, clientId: env.SWS_GOOGLE_CALENDAR_CLIENT_ID, clientSecret: env.SWS_GOOGLE_CALENDAR_CLIENT_SECRET, callback: origin + '/api/workspace/google-calendar/callback' };
}
function createGoogleCalendarService(config, store, request = fetch) {
  const display = config.display || config.calendars || [];
  const aad = user => 'google-calendar:' + user;
  async function call(url, options = {}) {
    let r; try { r = await request(url, { ...options, signal: AbortSignal.timeout(10000), redirect: 'error' }); } catch (_) { throw new GoogleCalendarError('GOOGLE_UNAVAILABLE', 503, true); }
    if (!r.ok) {
      // Classify only documented OAuth error names. Never surface provider bodies,
      // authorization codes, tokens, credentials or error_description values.
      if (url === 'https://oauth2.googleapis.com/token' && [400, 401].includes(r.status)) {
        let oauth; try { const body = await r.text(); if (body.length <= 16384) oauth = JSON.parse(body).error; } catch (_) {}
        const codes = { invalid_client: 'GOOGLE_CLIENT', unauthorized_client: 'GOOGLE_CLIENT', invalid_grant: 'GOOGLE_GRANT', redirect_uri_mismatch: 'GOOGLE_REDIRECT' };
        throw new GoogleCalendarError(Object.hasOwn(codes, oauth) ? codes[oauth] : 'GOOGLE_RECONNECT', 409);
      }
      if (r.status === 412) throw new GoogleCalendarError('GOOGLE_EVENT_CHANGED', 409);
      const code = r.status === 401 || (url.endsWith('/token') && r.status === 400) ? 'GOOGLE_RECONNECT' : r.status === 403 ? 'GOOGLE_PERMISSION' : r.status === 404 ? 'GOOGLE_NOT_FOUND' : r.status === 409 ? 'GOOGLE_CONFLICT' : r.status === 429 ? 'GOOGLE_RATE_LIMIT' : 'GOOGLE_UNAVAILABLE';
      throw new GoogleCalendarError(code, code === 'GOOGLE_RECONNECT' || code === 'GOOGLE_CONFLICT' ? 409 : r.status === 403 || r.status === 404 || r.status === 429 ? r.status : 503, r.status >= 500);
    }
    if (r.status === 204) return {};
    let text; try { text = await r.text(); } catch (_) { throw new GoogleCalendarError('GOOGLE_UNAVAILABLE', 503, true); }
    if (text.length > 2e6) throw new GoogleCalendarError('GOOGLE_UNAVAILABLE');
    try { return JSON.parse(text); } catch (_) { throw new GoogleCalendarError('GOOGLE_UNAVAILABLE', 503, true); }
  }
  async function exchange(body, previousRefresh) {
    const t = await call('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...body }).toString() });
    if (typeof t.access_token !== 'string' || !t.access_token || typeof (t.refresh_token || previousRefresh) !== 'string' || !Number.isFinite(t.expires_in) || t.expires_in < 60 || t.expires_in > 86400) throw new GoogleCalendarError('GOOGLE_TOKEN_RESPONSE', 409);
    return { access: t.access_token, refresh: t.refresh_token || previousRefresh, expiresAt: new Date(Date.now() + t.expires_in * 1000) };
  }
  async function locked(key, fn) { const lease = await store.lock(key); if (!lease) throw new GoogleCalendarError('GOOGLE_BUSY', 409); try { return await fn(lease); } finally { await lease.release(); } }
  async function withConnection(user, fn) {
    return locked(user, async lease => {
      let token; try { token = unseal(config.key, aad(user), lease.record.encrypted); } catch (_) { throw new GoogleCalendarError('GOOGLE_RECONNECT', 409); }
      if (!(new Date(token.expiresAt).getTime() > Date.now() + 60000)) {
        token = await exchange({ grant_type: 'refresh_token', refresh_token: token.refresh }, token.refresh);
        await lease.save({ encrypted: seal(config.key, aad(user), token), expiresAt: token.expiresAt });
      }
      const api = (path, method = 'GET', body, etag) => call('https://www.googleapis.com/calendar/v3' + path, { method, headers: { ...(etag ? { 'If-Match': etag } : {}), Authorization: 'Bearer ' + token.access, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return fn(api, lease);
    });
  }
  const choices = config.calendars || [];
  const selected = record => choices.length ?
    (choices.includes(record.selectedCalendar) ? record.selectedCalendar : choices[0]) : record.calendarId;
  function summary(record) {
    const connected = !!record?.encrypted;
    const calendarId = connected ? selected(record) : null;
    const meta = calendarId && record?.calendarInfo?.id === calendarId ? record.calendarInfo : null;
    return { configured: true, connected, email: connected ? record.googleEmail : null,
      writeReady: connected && !!record.calendarId, calendarReady: !!calendarId, calendarId, preview: !!config.preview,
      choices: connected ? choices : [], displaySources: connected ? display : [], calendarName: meta?.name, lastRefresh: meta?.at,
      supportsMeet: !!record?.supportsMeet, calendarCreationUnknown: ['unknown','pending'].includes(record?.calendarCreation) };
  }
  return {
    sharedSources: choices.length > 0,
    async status(user) { return summary(await store.getConnection(user)); },
    async availability(user, now = new Date()) {
      const key = 'busy:' + user;
      const record = await store.getConnection(key);
      if (!record?.encrypted) return { connected: false };
      return withConnection(key, async api => {
        const timeMin = now.toISOString(), timeMax = new Date(+now + 14 * 86400000).toISOString();
        const result = await api('/freeBusy', 'POST', { timeMin, timeMax, items: [{ id: 'primary' }] });
        const calendar = result.calendars?.primary;
        if (calendar?.errors?.length || !Array.isArray(calendar?.busy)) throw new GoogleCalendarError('GOOGLE_PERMISSION', 403);
        const busy = calendar.busy.map(({ start, end }) => {
          if (!(Date.parse(start) < Date.parse(end))) throw new GoogleCalendarError('GOOGLE_UNAVAILABLE');
          return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
        });
        return { connected: true, email: record.googleEmail, timeMin, timeMax, busy };
      });
    },
    async select(user, id) {
      if (!choices.includes(id)) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
      return withConnection(user, async (api, lease) => {
        const info = await api('/calendars/' + encodeURIComponent(id));
        if (info.id !== id) throw new GoogleCalendarError('GOOGLE_PERMISSION', 403);
        await lease.save({ selectedCalendar: id, calendarInfo: { id, name: info.summary } });
        return { calendarReady: true };
      });
    },
    async start(user, session, personal = false) {
      const state = (personal ? 'busy.' : '') + randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url');
      await store.putState({ _id: digest(state), userId: user, sessionId: digest(session), verifier: seal(config.key, aad(user), { verifier }), expiresAt: new Date(Date.now() + 600000) });
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.callback, response_type: 'code', scope: personal ? 'openid email https://www.googleapis.com/auth/calendar.freebusy' : 'openid email https://www.googleapis.com/auth/calendar.app.created', access_type: 'offline', prompt: 'consent', state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString();
      return { url: url.toString() };
    },
    async callback(user, session, state, code) {
      let stage = 'state';
      try {
        const record = await store.consumeState(digest(state), user, digest(session)); if (!record) throw new GoogleCalendarError('GOOGLE_STATE', 400);
        stage = 'connection';
        return await locked(user, async lease => {
          stage = 'verifier';
          const { verifier } = unseal(config.key, aad(user), record.verifier);
          stage = 'token';
          const token = await exchange({ grant_type: 'authorization_code', code, redirect_uri: config.callback, code_verifier: verifier });
          stage = 'profile';
          const profile = await call('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + token.access } });
          if (typeof profile.sub !== 'string' || !profile.sub || typeof profile.email !== 'string' || profile.email_verified !== true) throw new GoogleCalendarError('GOOGLE_PERMISSION', 403);
          const sameAccount = lease.record.googleSubject === profile.sub;
          stage = 'save';
          await lease.save({ encrypted: seal(config.key, aad(user), token), expiresAt: token.expiresAt, googleSubject: profile.sub, googleEmail: profile.email, ...(!sameAccount ? { calendarId: null, selectedCalendar: null, calendarInfo: null, supportsMeet: false, calendarCreation: null } : {}) });
          stage = 'release';
        });
      } catch (e) {
        const safe = e instanceof GoogleCalendarError ? e : new GoogleCalendarError('GOOGLE_UNAVAILABLE');
        safe.stage = stage;
        throw safe;
      }
    },
    async refreshSources(user, data, audience, subject) {
      if (!(config.preview || config.productionSync) || !choices.length || !subject) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
      return withConnection(user, async (api, lease) => {
        if (lease.record.googleSubject !== subject) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
        const failed = [];
        for (const id of new Set(choices)) {
          try {
            const window = await readWindow(api, id);
            window.shared = true;
            window.autoPublic = id === choices[0];
            await data.refreshGoogle(window, user, id, undefined, audience);
          } catch { failed.push(id); }
        }
        return failed;
      });
    },
    async refresh(user, data, publish, audience, defaultCalendar, visibility = 'public', admin = false) {
      return withConnection(user, async (api, lease) => {
        const calendarId = selected(lease.record);
        if (!calendarId) throw new GoogleCalendarError('GOOGLE_CALENDAR_REQUIRED', 409);
        if (defaultCalendar !== undefined && (!choices.length || defaultCalendar !== calendarId))
          throw new GoogleCalendarError('GOOGLE_OWNER', 403);
        const window = await readWindow(api, calendarId);
        window.shared = choices.length > 0;
        window.visibility = visibility;
        window.autoPublic = admin && !publish && (config.preview || config.productionSync) && calendarId === choices[0];
        window.approveDefault = defaultCalendar === calendarId;
        const result = await data.refreshGoogle(window, user, calendarId, publish, audience);
        await lease.save({ calendarInfo: { id: calendarId, name: window.name, at: result.refreshedAt } });
        const defaultDates = window.items.filter(item => item.status !== 'cancelled' &&
          item.recurringEventId && item.start?.dateTime && (!item.visibility || item.visibility === 'default')).length;
        return { ...result, calendarName: window.name, defaultDates };
      });
    },
    async agenda(user, start, end, pageToken, source) {
      return withConnection(user, async (api, lease) => {
        if (source !== undefined && (!Number.isInteger(source) || !display[source]))
          throw new GoogleCalendarError('GOOGLE_OWNER', 403);
        const calendarId = source === undefined ? selected(lease.record) : display[source];
        if (!calendarId) throw new GoogleCalendarError('GOOGLE_CALENDAR_REQUIRED', 409);
        const query = new URLSearchParams({ timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '50', fields: 'nextPageToken,items(id,visibility,summary,start(date,dateTime),end(date,dateTime),htmlLink,extendedProperties/private)' });
        if (pageToken) query.set('pageToken', pageToken);
        const result = await api('/calendars/' + encodeURIComponent(calendarId) + '/events?' + query);
        return {
          events: (result.items || []).filter(e => e.visibility == null || ['public', 'default'].includes(e.visibility)).filter(e => !e.extendedProperties?.private?.swsPreviewTest &&
            (choices.length || !e.extendedProperties?.private?.swsEventId)).map(e => {
            let url;
            try { const u = new URL(e.htmlLink); if (u.origin === 'https://calendar.google.com' || u.origin === 'https://www.google.com') { if (!u.username && !u.password) url = u.href; } } catch (_) {}
            return { ...(e.id ? { eventId: e.id } : {}), title: typeof e.summary === 'string' ? e.summary.slice(0, 250) : 'Untitled event', start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date, url };
          }),
          next: typeof result.nextPageToken === 'string' ? result.nextPageToken : null
        };
      });
    },
    async disconnect(user) { await locked(user, async lease => { await lease.disconnect(); }); },
    async recoverCalendar(user, calendarId) {
      if (choices.length) return this.select(user, calendarId);
      return withConnection(user, async (api, lease) => {
        if (lease.record.calendarId && lease.record.calendarId !== calendarId) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
        const result = await api('/calendars/' + encodeURIComponent(calendarId));
        if (result.id !== calendarId) throw new GoogleCalendarError('GOOGLE_PERMISSION', 403);
        await lease.save({ calendarId, calendarCreation: 'complete', supportsMeet: result.conferenceProperties?.allowedConferenceSolutionTypes?.includes('hangoutsMeet') || false });
        return { calendarReady: true };
      });
    },
    async createCalendar(user) {
      if (choices.length) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
      return withConnection(user, async (api, lease) => {
        if (lease.record.calendarId) return { calendarReady: true };
        if (['unknown', 'pending'].includes(lease.record.calendarCreation)) throw new GoogleCalendarError('GOOGLE_CALENDAR_UNKNOWN', 409);
        await lease.save({ calendarCreation: 'pending' });
        let result;
        try { result = await api('/calendars', 'POST', { summary: 'SWS Community Events', description: 'Events created through Soft Web Services.' }); }
        catch (e) { await lease.save({ calendarCreation: e.uncertain ? 'unknown' : null }); throw e; }
        if (typeof result.id !== 'string' || !result.id) { await lease.save({ calendarCreation: 'unknown' }); throw new GoogleCalendarError('GOOGLE_CALENDAR_UNKNOWN', 409); }
        await lease.save({ calendarId: result.id, calendarCreation: 'complete', supportsMeet: result.conferenceProperties?.allowedConferenceSolutionTypes?.includes('hangoutsMeet') || false });
        return { calendarReady: true };
      });
    },
    async sync(user, data, id, version, withMeet, series = false) {
      const initial = await data.get(id);
      return locked('event:' + (initial?.seriesId || id), async () => {
        const event = await data.get(id);
        if (!event || event.version !== version) throw new GoogleCalendarError('GOOGLE_EVENT_CHANGED', 409);
        if (config.preview) {
          if (event.visibility !== 'test' || event.createdBy !== user || event.googleCalendar ||
              event.status !== 'scheduled' || withMeet || series)
            throw new GoogleCalendarError('PREVIEW_READ_ONLY', 403);
          return withConnection(user, async (api, lease) => {
            const calendarId = selected(lease.record);
            if (!calendarId) throw new GoogleCalendarError('GOOGLE_CALENDAR_REQUIRED', 409);
            // Insert only. Never PATCH, invite guests, or create conferencing in Preview.
            const eventId = 'f' + digest('preview:' + calendarId + ':' + user + ':' + id).slice(0, 48);
            const path = '/calendars/' + encodeURIComponent(calendarId) + '/events';
            const body = { id: eventId, summary: '[SWS TEST] ' + event.title, visibility: 'private',
              transparency: 'transparent', reminders: { useDefault: false },
              start: { dateTime: event.startsAt.toISOString(), timeZone: event.timezone },
              end: { dateTime: event.endsAt.toISOString(), timeZone: event.timezone },
              extendedProperties: { private: { swsPreviewTest: id } } };
            try { await api(path + '?sendUpdates=none', 'POST', body); }
            catch (error) {
              if (error.code !== 'GOOGLE_CONFLICT') throw error;
              const prior = await api(path + '/' + eventId);
              if (prior.extendedProperties?.private?.swsPreviewTest !== id || prior.visibility !== 'private')
                throw new GoogleCalendarError('GOOGLE_OWNER', 403);
            }
            const saved = await data.update(id, { googleCalendar: { calendarId, eventId, ownerId: user,
              test: true, syncedAt: new Date(), swsVersion: version + 1 } }, version, user);
            if (!saved) throw new GoogleCalendarError('GOOGLE_EVENT_CHANGED', 409);
            return { event: saved, meetStatus: 'none' };
          });
        }
        if (event.googleCalendar?.external) throw new GoogleCalendarError('GOOGLE_IMPORTED', 403);
        if (event.visibility === 'test') throw new GoogleCalendarError('PREVIEW_READ_ONLY', 403);
        if ((series && !await data.publishable(event)) ||
            (event.seriesId && !event.googleCalendar && !series && await data.hasGoogleSeries(event.seriesId)))
          throw new GoogleCalendarError('GOOGLE_SERIES', 409);
        if (event.googleCalendar?.ownerId && event.googleCalendar.ownerId !== user) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
        return withConnection(user, async (api, lease) => {
          const calendarId = lease.record.calendarId; if (!calendarId) throw new GoogleCalendarError('GOOGLE_CALENDAR_REQUIRED', 409);
          if (event.googleCalendar && event.googleCalendar.calendarId !== calendarId) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
          const calendarData = await api('/calendars/' + encodeURIComponent(calendarId));
          const supportsMeet = calendarData.conferenceProperties?.allowedConferenceSolutionTypes?.includes('hangoutsMeet') || false;
          await lease.save({ supportsMeet });
          if (withMeet && !supportsMeet && event.status !== 'cancelled') throw new GoogleCalendarError('GOOGLE_MEET_UNAVAILABLE', 422);
          const googleId = event.googleCalendar?.eventId || 'c' + id.replace(/-/g, ''), path = '/calendars/' + encodeURIComponent(calendarId) + '/events/' + encodeURIComponent(googleId);
          let previous;
          try { previous = await api(path); } catch (e) { if (e.code !== 'GOOGLE_NOT_FOUND') throw e; }
          const instance = !!event.googleCalendar?.masterId;
          if (event.googleCalendar && (!previous || previous.status === 'cancelled' || previous.recurrence ||
              (event.googleCalendar.etag && event.googleCalendar.etag !== previous.etag) ||
              (instance && previous.recurringEventId !== event.googleCalendar.masterId)))
            throw new GoogleCalendarError('GOOGLE_EVENT_CHANGED', 409);
          if (previous && !instance && (previous.extendedProperties?.private?.swsEventId !== id || previous.extendedProperties?.private?.swsOwnerId !== user)) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
          if (!previous && event.status === 'cancelled') throw new GoogleCalendarError('GOOGLE_CANCELLED_UNLINKED', 409);
          const oldMeet = previous?.conferenceData?.createRequest?.status?.statusCode;
          const pending = oldMeet === 'pending';
          const hasMeet = previous?.hangoutLink || previous?.conferenceData?.entryPoints?.some(e => e.entryPointType === 'video');
          const body = { summary: event.title, ...(event.visibility && event.visibility !== 'public' ? { visibility: 'private' } : {}), description: event.description, start: { dateTime: new Date(event.startsAt).toISOString(), timeZone: event.timezone }, end: { dateTime: new Date(event.endsAt).toISOString(), timeZone: event.timezone }, status: event.status === 'cancelled' ? 'cancelled' : 'confirmed', extendedProperties: { private: { swsEventId: id, swsOwnerId: user } }, ...(withMeet && !pending && !hasMeet && event.status !== 'cancelled' ? { conferenceData: { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } } : {}) };
          if (series) body.recurrence = [googleRule(event)];
          if (instance) {
            delete body.extendedProperties;
            delete body.description;
          }
          let remote;
          try { remote = await api(previous ? path + '?conferenceDataVersion=1&sendUpdates=none' : '/calendars/' + encodeURIComponent(calendarId) + '/events?conferenceDataVersion=1&sendUpdates=none', previous ? 'PATCH' : 'POST', { ...body, ...(!previous ? { id: googleId } : {}) }, previous?.etag); }
          catch (e) {
            if (previous || e.code !== 'GOOGLE_CONFLICT') throw e;
            remote = await api(path);
            if (remote.extendedProperties?.private?.swsEventId !== id || remote.extendedProperties?.private?.swsOwnerId !== user) throw new GoogleCalendarError('GOOGLE_OWNER', 403);
            const { conferenceData, ...currentFields } = body;
            remote = await api(path + '?conferenceDataVersion=1&sendUpdates=none', 'PATCH', currentFields);
          }
          const meetCandidate = remote.hangoutLink || remote.conferenceData?.entryPoints?.find(e => e.entryPointType === 'video')?.uri;
          let meetingUrl = event.meetingUrl, calendarUrl = null;
          if (typeof meetCandidate === 'string') { try { const u = new URL(meetCandidate); if (u.protocol === 'https:' && u.hostname === 'meet.google.com' && !u.username && !u.password) meetingUrl = u.href; } catch (_) {} }
          if (typeof remote.htmlLink === 'string') { try { const u = new URL(remote.htmlLink); if (u.protocol === 'https:' && ['calendar.google.com', 'www.google.com'].includes(u.hostname) && !u.username && !u.password) calendarUrl = u.href; } catch (_) {} }
          const meetStatus = remote.conferenceData?.createRequest?.status?.statusCode || (remote.hangoutLink ? 'success' : 'none');
          const result = await data.update(id, { meetingUrl, googleCalendar: { ...event.googleCalendar, ...(series ? { nativeMaster: true } : {}), etag: remote.etag || null, ownerId: user, calendarId, eventId: googleId, url: calendarUrl, meetStatus, swsVersion: version + 1, syncedAt: new Date() } }, version, user);
          if (!result) throw new GoogleCalendarError('GOOGLE_EVENT_CHANGED', 409);
          return { event: result, meetStatus };
        });
      });
    }
  };
}
module.exports = { googleCalendarConfig, createGoogleCalendarService, GoogleCalendarError };
