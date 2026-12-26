'use strict';
const day = 86400000;
const horizon = 180 * day;

// Use UTC arithmetic on local calendar components, then resolve the UTC instant
// again for each date. A nonexistent wall time is skipped (RFC 5545).
function clock(timeZone) {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  function local(date) {
    const p = Object.fromEntries(format.formatToParts(date).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second, date.getUTCMilliseconds());
  }
  function instant(wall) {
    // Prefer the earlier offset during a fall-back overlap.
    for (const probe of [wall - day, wall + day]) {
      const candidate = new Date(wall + probe - local(new Date(probe)));
      if (local(candidate) === wall) return candidate;
    }
    return null;
  }
  return { local, instant };
}

function validRule(rule, event) {
  if (!rule || Object.keys(rule).some(k => !['frequency', 'interval', 'weekdays', 'until'].includes(k)) ||
      !['daily', 'weekly', 'monthly'].includes(rule.frequency) ||
      !Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 12) return false;
  const first = new Date(clock(event.timezone).local(event.startsAt));
  if (rule.until !== undefined) {
    if (typeof rule.until !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(rule.until) ||
        !Number.isFinite(Date.parse(rule.until)) || new Date(rule.until).toISOString().slice(0, 10) !== rule.until ||
        rule.until < first.toISOString().slice(0, 10)) return false;
  }
  const days = rule.weekdays;
  return days === undefined || (rule.frequency === 'weekly' && Array.isArray(days) &&
    days.includes(first.getUTCDay()) && days.every(d => Number.isInteger(d) && d >= 0 && d <= 6) &&
    new Set(days).size === days.length);
}

function occurrences(template, from, through) {
  const { startsAt, endsAt, timezone, recurrence: rule } = template;
  const zone = clock(timezone);
  const anchor = zone.local(startsAt), first = new Date(anchor);
  const weekday = first.getUTCDay();
  const result = [];
  const last = Math.ceil((through - startsAt) / day) + 1;
  for (let i = Math.max(0, Math.floor((from - startsAt) / day) - 1); i <= last; i++) {
    const wall = anchor + i * day, date = new Date(wall);
    if (rule.until && date.toISOString().slice(0, 10) > rule.until) break;
    if (rule.frequency === 'daily' && i % rule.interval) continue;
    if (rule.frequency === 'weekly' && (Math.floor((i + (weekday + 6) % 7) / 7) % rule.interval ||
        !(rule.weekdays || [weekday]).includes(date.getUTCDay()))) continue;
    const months = (date.getUTCFullYear() - first.getUTCFullYear()) * 12 + date.getUTCMonth() - first.getUTCMonth();
    if (rule.frequency === 'monthly' && (date.getUTCDate() !== first.getUTCDate() || months % rule.interval)) continue;
    const start = i === 0 ? startsAt : zone.instant(wall);
    if (start && start >= from && start <= through) {
      result.push({ ...template, startsAt: start, endsAt: new Date(+start + (endsAt - startsAt)) });
    }
  }
  return result;
}
module.exports = { occurrences, validRule, horizon, clock, day };

// Google requires UNTIL in UTC for a timed event. The form uses an inclusive
// local date, so use the last second of that day in the series time zone.
function googleRule({ recurrence, timezone }) {
  const { frequency, interval, weekdays, until } = recurrence;
  let rule = 'RRULE:FREQ=' + frequency.toUpperCase() + ';INTERVAL=' + interval + ';WKST=MO';
  if (weekdays) rule += ';BYDAY=' + weekdays.map(d => ['SU','MO','TU','WE','TH','FR','SA'][d]).join(',');
  if (until) {
    const date = clock(timezone).instant(Date.parse(until) + day - 1000);
    if (!date) throw Error('Invalid recurrence end');
    rule += ';UNTIL=' + date.toISOString().replace(/[-:]/g, '').replace('.000', '');
  }
  return rule;
}
module.exports.googleRule = googleRule;
