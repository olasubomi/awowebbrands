'use strict';
const { randomUUID } = require('node:crypto');
const { occurrences, horizon, day, clock } = require('./recurrence');

function createSeriesStore(ready) {
  async function transaction(fn) {
    const c = await ready();
    return c.client.withSession(session => session.withTransaction(() => fn(c, session)));
  }

  function rows(series, from, through) {
    return occurrences(series.template, from, through).map(event => ({
      ...event, _id: randomUUID(), seriesId: series._id, version: 0,
      createdBy: series.actor, createdAt: new Date(), updatedAt: new Date(),
      history: [{ action: 'created', actor: series.actor, at: new Date() }]
    }));
  }

  async function createSeries(template, actor) {
    const through = new Date(+template.startsAt + horizon);
    const until = template.recurrence.until;
    const series = { _id: randomUUID(), template, actor, through, closed: !!until && Date.parse(until) + 2 * day < +through };
    const events = rows(series, template.startsAt, through);
    events[0]._id = series._id;
    return transaction(async (c, session) => {
      await c.series.insertOne(series, { session });
      await c.events.insertMany(events, { session });
      return events[0];
    });
  }

  // Advance in bounded steps. The transaction also serializes expansion with edits.
  async function expand(now) {
    const c = await ready();
    const due = await c.series.find({ through: { $lt: new Date(+now + horizon - 7 * day) }, closed: { $ne: true } })
      .limit(20).project({ _id: 1 }).toArray();
    for (const { _id } of due) {
      await transaction(async (db, session) => {
        const series = await db.series.findOne({ _id, closed: { $ne: true } }, { session });
        if (!series || +series.through >= +now + horizon) return;
        const through = new Date(Math.min(+now + horizon, +series.through + horizon));
        const events = rows(series, new Date(+series.through + 1), through);
        if (events.length) await db.events.insertMany(events, { session });
        const until = series.template.recurrence.until;
        await db.series.updateOne({ _id }, { $set: { through, closed: !!until && Date.parse(until) + 2 * day < +through } }, { session });
      });
    }
  }

  async function editSeries(event, input, version, actor) {
    return transaction(async (c, session) => {
      const series = await c.series.findOne({ _id: event.seriesId }, { session });
      if (!series || event.version !== version || event.exception || event.startsAt <= new Date()) return null;
      const template = series.template;
      const zone = clock(template.timezone);
      const delta = zone.local(input.startsAt) - zone.local(event.startsAt);
      if (input.timezone !== template.timezone || input.visibility !== template.visibility ||
          Math.floor(zone.local(input.startsAt) / day) !== Math.floor(zone.local(event.startsAt) / day)) return null;
      const cancel = input.status === 'cancelled';
      const targets = await c.events.find({ seriesId: series._id, startsAt: { $gt: new Date() },
        ...(!cancel ? { exception: { $ne: true } } : {}) }, { session }).toArray();
      if (!targets.some(e => e._id === event._id && e.version === version)) return null;
      function shift(e) {
        const start = delta ? zone.instant(zone.local(e.startsAt) + delta) : e.startsAt;
        return start && { ...input, startsAt: start, endsAt: new Date(+start + (input.endsAt - input.startsAt)) };
      }
      const updated = shift(template);
      if (!updated) return null;
      const changes = targets.map(e => cancel ? { status: 'cancelled' } : shift(e));
      if (changes.some(x => !x || x.startsAt <= new Date())) return null;
      await c.series.updateOne({ _id: series._id }, { $set: { template: { ...template, ...updated }, closed: cancel,
        through: new Date(+series.through + delta) } }, { session });
      await c.events.bulkWrite(targets.map((e, i) => ({ updateOne: { filter: { _id: e._id },
        update: { $set: { ...changes[i], updatedAt: new Date() }, $inc: { version: 1 },
          $push: { history: { $each: [{ action: 'series-edited', actor, at: new Date() }], $slice: -50 } } }
      } })), { session });
      return c.events.findOne({ _id: event._id }, { session });
    });
  }
  async function publishable(event) {
    const c = await ready();
    if (!event.seriesId || event.startsAt <= new Date() || event.status !== 'scheduled') return false;
    const series = await c.series.findOne({ _id: event.seriesId });
    if (!series || +series.template.startsAt !== +event.startsAt) return false;
    return !await c.events.findOne({ seriesId: event.seriesId,
      $or: [{ exception: true }, { googleCalendar: { $exists: true } }] });
  }
  return { createSeries, expand, editSeries, publishable };
}
module.exports = { createSeriesStore };
