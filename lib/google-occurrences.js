'use strict';
const { randomUUID } = require('node:crypto');
const { validateEvent } = require('./community-model');
const { horizon } = require('./recurrence');

// Shared Preview calendars require separate approval for default visibility. Existing SWS
// links keep their original audience. Never trust a provider-supplied SWS ID.
async function readWindow(api, calendarId, now = new Date()) {
  const end = new Date(+now + horizon);
  const query = new URLSearchParams({ timeMin: now.toISOString(), timeMax: end.toISOString(),
    singleEvents: 'true', showDeleted: 'true', maxResults: '500',
    fields: 'summary,nextPageToken,items(id,etag,recurringEventId,originalStartTime,start,end,status,visibility,organizer(email),summary,hangoutLink,extendedProperties/private)' });
  const items = [];
  for (let page = 0; page < 10; page++) {
    const remote = await api('/calendars/' + encodeURIComponent(calendarId) + '/events?' + query);
    if (!Array.isArray(remote.items)) throw Error('Incomplete calendar');
    items.push(...remote.items);
    if (!remote.nextPageToken) return { items, now, end, name: remote.summary };
    query.set('pageToken', remote.nextPageToken);
  }
  throw Error('Calendar window too large');
}

function reconcile({ items, now, end, approveDefault = false, autoPublic = false, visibility = 'public' }, linked, user, calendarId, publish, unbound = [], itemsFromSharedCalendar = false) {
  const changes = [], candidates = new Map(), seen = new Set();
  const byId = new Map(linked.map(e => [e.googleCalendar.eventId, e]));
  const masters = new Map();
  const approved = new Set(linked.filter(e => e.googleCalendar.defaultApproved).map(e => e.googleCalendar.masterId));
  const native = new Map(unbound.map(e => [e.seriesId + ':' + +e.startsAt, e]));
  for (const e of linked) {
    const g = e.googleCalendar;
    const key = g.masterId || g.eventId;
    if (!masters.has(key) || g.nativeMaster) masters.set(key, e);
  }
  let conflicts = 0;
  function withdraw(e) {
    if (!e || e.startsAt <= now || e.googleHidden) return;
    changes.push({ current: e, fields: { googleHidden: true, status: 'cancelled' } });
  }
  for (const item of items) {
    if (!item.id || item.extendedProperties?.private?.swsPreviewTest || seen.has(item.id)) continue;
    seen.add(item.id);
    const master = item.recurringEventId;
    const source = masters.get(master);
    let current = byId.get(item.id);
    // A single linked Google meeting may have been turned into a series.
    if (!current && master && source?.googleCalendar.eventId === master &&
        Date.parse(item.originalStartTime?.dateTime) === +source.startsAt) {
      current = source;
      seen.add(master);
    }
    if (!current && source?.googleCalendar.nativeMaster) {
      const key = source.seriesId + ':' + Date.parse(item.originalStartTime?.dateTime);
      current = native.get(key);
      native.delete(key);
    }
    if (current && !current.googleCalendar && (current.exception || current.status === 'cancelled') && !current.googleHidden) {
      conflicts++;
      continue;
    }
    const seed = current?.googleCalendar ? current : source;
    const external = seed ? seed.googleCalendar.external : true;
    const isDefault = itemsFromSharedCalendar && !!master &&
      (item.visibility == null || item.visibility === 'default');
    const defaultApproved = itemsFromSharedCalendar && !!master &&
      (approved.has(master) || (approveDefault && master === publish));
    if (item.status === 'cancelled' || ['private', 'confidential'].includes(item.visibility) ||
        (external && item.visibility !== 'public' && !isDefault)) {
      withdraw(current);
      continue;
    }
    const automatic = autoPublic && itemsFromSharedCalendar && item.visibility === 'public' &&
      item.status === 'confirmed' && item.organizer?.email === calendarId &&
      !item.extendedProperties?.private?.swsEventId;
    if (!seed && ((!master && !automatic) || (item.extendedProperties?.private?.swsEventId && !itemsFromSharedCalendar))) continue;
    // A native series might be approaching the edge of its rolling window.
    // Don't create detached copies that the next local expansion would duplicate.
    if (!current && source?.googleCalendar.nativeMaster) {
      conflicts++;
      continue;
    }
    if (current && current.startsAt <= now) continue;
    const start = item.start?.dateTime;
    const meetingUrl = /^https:\/\/meet\.google\.com\//.test(item.hangoutLink || '') ? item.hangoutLink : '';
    const value = validateEvent({ title: item.summary, startsAt: start, endsAt: item.end?.dateTime,
      timezone: item.start?.timeZone || seed?.timezone || 'UTC', visibility: seed?.visibility || visibility,
      description: current?.description || '', status: 'scheduled',
      meetingUrl: meetingUrl || current?.meetingUrl || '' }, +now);
    if (!value) {
      if (current && current.startsAt > now) withdraw(current);
      continue;
    }
    const needsDefault = external && isDefault && !defaultApproved;
    if (needsDefault || (!seed && !automatic && master !== publish)) {
      if (needsDefault) withdraw(current);
      const series = candidates.get(master) || { id: master, title: value.title, count: 0, next: value.startsAt };
      if (needsDefault) series.defaultVisibility = true;
      series.count++;
      if (value.startsAt < series.next) series.next = value.startsAt;
      candidates.set(master, series);
      continue;
    }
    if (current?.googleCalendar && current.googleCalendar.swsVersion !== current.version && !current.googleHidden) {
      conflicts++;
      continue;
    }
    if (current && !current.googleHidden && item.etag && current.googleCalendar?.etag === item.etag) continue;
    const googleCalendar = { ...current?.googleCalendar, ownerId: user, calendarId, eventId: item.id,
      masterId: master || null, defaultApproved: !!external && defaultApproved, external: !!external, etag: item.etag || null, syncedAt: now,
      swsVersion: current ? current.version + 1 : 0 };
    changes.push({ current, fields: { ...value, googleCalendar, googleHidden: false } });
  }
  // Only a complete provider window can retire missing future instances.
  for (const event of native.values()) withdraw(event);
  for (const event of linked) {
    if (event.startsAt > now && event.startsAt < end && !seen.has(event.googleCalendar.eventId)) withdraw(event);
  }
  // Count the resulting public dates, including unchanged meetings on repeat refreshes.
  const projected = new Map(linked.map(row => [row.googleCalendar.eventId, row]));
  for (const { current, fields } of changes) {
    const row = { ...current, ...fields };
    if (row.googleCalendar) projected.set(row.googleCalendar.eventId, row);
  }
  const published = new Map();
  for (const [id, row] of projected) {
    if (!seen.has(id) || row.googleHidden || row.status !== 'scheduled' || row.visibility === 'test' ||
        row.startsAt <= now || row.startsAt >= end || !row.googleCalendar.masterId) continue;
    const key = row.googleCalendar.masterId;
    const series = published.get(key) || { visibility: row.visibility, title: row.title, next: row.startsAt, count: 0 };
    series.count++;
    if (row.startsAt < series.next) series.next = row.startsAt;
    published.set(key, series);
  }
  const byNext = (a, b) => a.next - b.next;
  return { changes, conflicts, candidates: [...candidates.values()].sort(byNext),
    published: [...published.values()].sort(byNext) };
}

async function applyWindow(c, window, user, calendarId, publish, audience) {
  return c.client.withSession(session => session.withTransaction(async () => {
    const records = await c.events.find({ 'googleCalendar.calendarId': calendarId }, { session }).toArray();
    let linked = records.filter(e => e.googleCalendar.ownerId === user && e.visibility !== 'test' && audience.includes(e.visibility));
    // Never re-import another organizer's restricted series as a new public event.
    const own = new Set(linked);
    const excluded = new Set(records.filter(e => !own.has(e)).map(e => e.googleCalendar.masterId || e.googleCalendar.eventId));
    if (excluded.size) {
      linked = linked.filter(e => !excluded.has(e.googleCalendar.masterId || e.googleCalendar.eventId));
      window = { ...window, items: window.items.filter(e => !excluded.has(e.recurringEventId || e.id)) };
    }
    const ids = linked.filter(e => e.googleCalendar.nativeMaster).map(e => e.seriesId);
    const unbound = ids.length ? await c.events.find({ seriesId: { $in: ids }, googleCalendar: { $exists: false },
      startsAt: { $gt: window.now, $lt: window.end } }, { session }).toArray() : [];
    const { changes, ...summary } = reconcile(window, linked, user, calendarId, publish, unbound, window.shared);
    const at = new Date();
    const writes = changes.map(({ current, fields }) => {
      const entry = { action: 'google-refresh', at, actor: user };
      if (!current) return { insertOne: { document: { ...fields, _id: randomUUID(), createdAt: at,
        createdBy: user, updatedAt: at, version: 0, history: [entry] } } };
      return { updateOne: { filter: { _id: current._id, version: current.version },
        update: { $set: { ...fields, updatedAt: at }, $inc: { version: 1 },
          $push: { history: { $each: [entry], $slice: -50 } } } } };
    });
    if (writes.length) await c.events.bulkWrite(writes, { session });
    return { ...summary, changed: writes.length, refreshedAt: at };
  }));
}
module.exports = { readWindow, reconcile, applyWindow };
