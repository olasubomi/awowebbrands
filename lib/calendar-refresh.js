'use strict';
const { audiences } = require('./community-model');

// A single Preview source owner prevents different organizers racing to import
// the same dates. No Google credentials are copied into the schedule record.
const key = 'sws:calendar-refresh';
const interval = 5 * 60 * 1000;
function calendarRefresh(store, service, access) {
  async function active(record) {
    if (!record.email || !record.owner) return null;
    const member = await access.current(record.email);
    if (!member?.roles.includes('admin') || !member.permissions.includes('events:manage')) return null;
    const connection = await store.googleCalendar.getConnection(record.owner);
    return connection?.encrypted && connection.googleSubject === record.subject ? member : null;
  }

  async function bind(user, email) {
    const connection = await store.googleCalendar.getConnection(user);
    if (!connection?.encrypted || !connection.googleSubject) return;
    const lease = await store.googleCalendar.lock(key);
    if (!lease) return;
    try {
      if (lease.record.owner === user && lease.record.subject === connection.googleSubject) return;
      if (await active(lease.record)) return;
      await lease.save({ owner: user, email, subject: connection.googleSubject, nextCheck: new Date(0) });
    } finally { await lease.release(); }
  }

  async function check() {
    const state = await store.googleCalendar.getConnection(key);
    if (!state?.owner || state.nextCheck > new Date()) return;
    const lease = await store.googleCalendar.lock(key);
    if (!lease) return;
    try {
      const record = lease.record;
      if (record.nextCheck > new Date()) return;
      await lease.save({ nextCheck: new Date(Date.now() + interval) });
      const member = await active(record);
      if (!member) return;
      const failed = await service.refreshSources(record.owner, store.community, audiences(member), record.subject);
      await lease.save({ checkedAt: new Date(), failed });
    } finally { await lease.release(); }
  }
  return { bind, check };
}
module.exports = { calendarRefresh };
