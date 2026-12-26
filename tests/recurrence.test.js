'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateEvent, eventView } = require('../lib/community-model');
const { occurrences, day } = require('../lib/recurrence');
const { reconcile, readWindow } = require('../lib/google-occurrences');

const now = new Date('2030-01-01T00:00:00Z');
function meeting(recurrence, startsAt = '2030-03-08T17:00:00Z') {
  return validateEvent({ title: 'Workshop', startsAt, endsAt: new Date(Date.parse(startsAt) + 3600000).toISOString(),
    timezone: 'America/Los_Angeles', visibility: 'public', status: 'scheduled', recurrence }, +now);
}

test('weekly meetings preserve Pacific wall time across DST and include final day', () => {
  const input = meeting({ frequency: 'weekly', weekdays: [5, 1], interval: 1, until: '2030-03-15' });
  const rows = occurrences(input, now, new Date('2030-04-01'));
  assert.deepEqual(rows.map(e => e.startsAt.toISOString()), [
    '2030-03-08T17:00:00.000Z', '2030-03-11T16:00:00.000Z', '2030-03-15T16:00:00.000Z']);
  assert.ok(rows.every(e => e.endsAt - e.startsAt === 3600000));
  assert.equal(occurrences(input, new Date(+rows[1].startsAt + 1), new Date('2030-04-01')).length, 1);
});

test('skip impossible month days and spring-forward gaps, support custom intervals', () => {
  const monthly = meeting({ frequency: 'monthly', interval: 1 }, '2030-01-31T18:00:00Z');
  assert.deepEqual(occurrences(monthly, now, new Date('2030-05-01')).map(e => e.startsAt.getUTCMonth()), [0, 2]);
  const daily = meeting({ frequency: 'daily', interval: 1 }, '2030-03-09T10:30:00Z');
  assert.deepEqual(occurrences(daily, now, new Date('2030-03-12')).map(e => e.startsAt.getUTCDate()), [9, 11]);
  const weekly = meeting({ frequency: 'weekly', interval: 2 });
  assert.equal(occurrences(weekly, now, new Date(+weekly.startsAt + 28 * day)).length, 3);
});

test('invalid frequencies, dates and weekdays are rejected before writing', () => {
  const rule = { frequency: 'weekly', interval: 1 };
  for (const bad of [{ interval: 0 }, { interval: 1.5 }, { frequency: 'hourly' }, { until: '2030-02-30' },
    { until: '2029-01-01' }, { weekdays: [5, 5] }, { weekdays: [6] }, { weekdays: [5, 7] }, { owner: true }])
    assert.equal(meeting({ ...rule, ...bad }), null);
});

const item = { id: 'instance', recurringEventId: 'master', summary: 'Session', etag: 'one',
  visibility: 'public', status: 'confirmed', description: 'secret', attendees: ['private'],
  start: { dateTime: '2030-02-04T10:00:00Z' }, end: { dateTime: '2030-02-04T11:00:00Z' } };
function refresh(items, rows = [], publish) {
  return reconcile({ items, now, end: new Date('2030-06-01') }, rows, 'owner', 'cal', publish);
}
test('Google import requires explicit publication, preserves identity, retracts private and cancelled occurrences', () => {
  assert.equal(refresh([item]).changes.length, 0);
  assert.equal(refresh([item]).candidates[0].id, 'master');
  for (const visibility of ['private', 'confidential', 'default'])
    assert.equal(refresh([{ ...item, visibility }], [], 'master').changes.length, 0);
  const result = refresh([item, item], [], 'master');
  assert.equal(result.changes.length, 1);
  const row = { ...result.changes[0].fields, _id: 'stable', version: 0 };
  assert.equal(row.description, '');
  assert.equal(eventView(row, null).googleCalendar, undefined);
  assert.equal(refresh([item], [row]).changes.length, 0);
  const moved = { ...item, etag: 'two', start: { dateTime: '2030-02-04T10:15:00Z' } };
  const change = refresh([moved], [row]).changes[0];
  assert.equal(change.current._id, 'stable');
  assert.equal(+change.fields.startsAt, Date.parse(moved.start.dateTime));
  assert.equal(refresh([moved], [{ ...row, version: 1 }]).conflicts, 1);
  for (const items of [[], [{ ...item, visibility: 'private' }], [{ id: item.id, status: 'cancelled' }]])
    assert.equal(refresh(items, [row]).changes[0].fields.googleHidden, true);
});

test('a linked meeting converted in Google expands with original audience and no duplicate first occurrence', () => {
  const source = { ...meeting(undefined), version: 1, startsAt: new Date(item.start.dateTime), visibility: 'members',
    googleCalendar: { eventId: 'master', swsVersion: 1 } };
  const first = { ...item, originalStartTime: item.start, visibility: 'default' };
  const result = refresh([first, { ...item, id: 'second' }], [source]);
  assert.equal(result.changes.length, 2);
  assert.equal(result.changes[0].current, source);
  assert.ok(result.changes.every(c => c.fields.visibility === 'members'));
});

test('Google window follows pagination and aborts incomplete refreshes', async () => {
  const window = await readWindow(async path => {
    assert.match(path, /singleEvents=true/);
    return path.includes('pageToken=more') ? { items: [item] } : { items: [], nextPageToken: 'more' };
  }, 'calendar', now);
  assert.equal(window.items.length, 1);
  await assert.rejects(readWindow(async () => ({}), 'calendar', now));
});

test('native Google instances bind to materialized SWS dates without creating new RSVP identities', () => {
  const first = { ...meeting(undefined), startsAt: new Date(item.start.dateTime), seriesId: 's', version: 1,
    googleCalendar: { eventId: 'master', swsVersion: 1, nativeMaster: true } };
  const next = { ...meeting(undefined), startsAt: new Date('2030-02-11T10:00:00Z'), version: 0, seriesId: 's' };
  const items = [{ ...item, originalStartTime: item.start }, { ...item, id: 'another',
    originalStartTime: { dateTime: next.startsAt.toISOString() } }];
  const result = reconcile({ items, now, end: new Date('2030-06-01') }, [first], 'owner', 'cal', null, [next]);
  assert.deepEqual(result.changes.map(c => c.current), [first, next]);
  assert.equal(result.changes[1].fields.googleCalendar.eventId, 'another');
});

test('shared calendar default dates require separate approval and never include private exceptions', () => {
  const shared = (items, linked = [], publish, approveDefault = false) =>
    reconcile({ items, now, end: new Date('2030-06-01'), approveDefault }, linked, 'owner', 'cal', publish, [], true);
  const date = { ...item, visibility: undefined };
  const dates = [date, { ...date, id: 'other', visibility: 'default' },
    { ...date, id: 'secret', visibility: 'private' }, { ...date, id: 'hidden', visibility: 'confidential' }];
  const review = shared(dates);
  assert.equal(review.changes.length, 0);
  assert.deepEqual(review.candidates, [{ id: 'master', title: 'Session', count: 2, next: new Date(item.start.dateTime), defaultVisibility: true }]);
  assert.equal(shared(dates, [], 'master').changes.length, 0);
  assert.equal(shared(dates, [], 'wrong', true).changes.length, 0);
  const approved = shared(dates, [], 'master', true);
  assert.equal(approved.changes.length, 2);
  assert.equal(approved.published[0].count, 2);
  assert.deepEqual(review.published, []);
  const again = shared(dates, approved.changes.map(change => ({ ...change.fields, version: 0 })));
  assert.deepEqual(again.published, approved.published);
  assert.deepEqual(again.candidates, []);
  assert.equal(again.changes.length, 0);
  const row = { ...approved.changes[0].fields, version: 0 };
  assert.equal(shared([date], [row]).changes.length, 0);
  assert.equal(shared(dates, [row]).changes.length, 1);
  assert.equal(shared([{ ...date, visibility: 'private' }], [row]).changes[0].fields.googleHidden, true);
  const old = { ...refresh([item], [], 'master').changes[0].fields, version: 0 };
  assert.equal(shared([date], [old]).changes[0].fields.googleHidden, true);
});

test('developer series keep the restricted audience when Google adds dates', () => {
  const window = { items: [item], now, end: new Date('2030-06-01'), visibility: 'developers' };
  const first = reconcile(window, [], 'owner', 'cal', 'master');
  const row = { ...first.changes[0].fields, version: 0 };
  assert.equal(row.visibility, 'developers');
  assert.equal(refresh([{ ...item, id: 'second' }, item], [row]).changes[0].fields.visibility, 'developers');
});

test('automatic publication requires explicit public visibility and business calendar ownership', () => {
  const run = (extra, linked = []) => reconcile({ items: [{ ...item, organizer: { email: 'business' }, ...extra }],
    now, end: new Date('2030-06-01'), autoPublic: true }, linked, 'owner', 'business', undefined, [], true);
  assert.equal(run({}).changes[0].fields.visibility, 'public');
  assert.equal(run({ recurringEventId: undefined }).changes.length, 1);
  for (const extra of [{ status: 'cancelled' }, { status: 'tentative' }, { visibility: 'private' },
    { visibility: 'default' }, { visibility: undefined }, { visibility: 'confidential' },
    { organizer: { email: 'guest' } }, { extendedProperties: { private: { swsEventId: 'test' } } }])
    assert.equal(run(extra).changes.length, 0);
  const approved = { ...run({}).changes[0].fields, version: 0, visibility: 'developers' };
  assert.equal(run({ id: 'next' }, [approved]).changes[0].fields.visibility, 'developers');
  assert.equal(run({ visibility: 'private' }, [approved]).changes[0].fields.googleHidden, true);
});
