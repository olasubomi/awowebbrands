'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { eventsPage } = require('../lib/community-pages');
const path = require('node:path');

test('organizer creates a weekly series without Google and selects upcoming edits', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'America/Los_Angeles' });
  const errors = [], events = [];
  page.setDefaultTimeout(3500);
  page.on('pageerror', error => errors.push(error.message));
  const me = { id: 'organizer', relationship: 'employee', roles: ['event-organizer'], permissions: ['events:manage'] };
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: eventsPage(me, { community: true }) });
    if (url.pathname.startsWith('/admin-assets/')) return route.fulfill({
      path: path.join(__dirname, '../public_html/assets/admin', path.basename(url.pathname)) });
    if (url.pathname.endsWith('/me')) return route.fulfill({ json: me });
    if (url.pathname.endsWith('/google-calendar')) return route.fulfill({ json: { configured: false } });
    if (url.pathname.endsWith('/attendance')) return route.fulfill({ json: { thisMonth: 0 } });
    if (url.pathname.endsWith('/events')) {
      if (req.method() === 'POST') events.push({ ...req.postDataJSON(), id: 'test', version: 0 });
      return route.fulfill({ json: { events } });
    }
    return route.fulfill({ status: 204 });
  });
  await page.goto('https://example.test/workspace/events');
  await page.click('#new-event');
  await page.fill('#event-title', 'Workshop');
  await page.fill('#event-start', '2030-03-08T09:00');
  await page.fill('#event-end', '2030-03-08T10:00');
  await page.selectOption('#event-frequency', 'weekly');
  await page.check('[name=weekday][value="5"]');
  await page.fill('#event-until', '2030-04-05');
  await page.click('#event-form button[type=submit]');
  await page.getByText('Edit event', { exact: true }).click();
  assert.deepEqual(events[0].recurrence, { frequency: 'weekly', interval: 1, weekdays: [5], until: '2030-04-05' });
  await page.selectOption('#event-scope', 'series');
  assert.equal(await page.isVisible('#repeat-settings'), false);
  assert.deepEqual(errors, []);
});

test('calendar selection refreshes immediately without publishing and clears stale meetings on failure', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const me = { id: 'organizer', permissions: ['events:manage'], roles: ['event-organizer'], relationship: 'employee' };
  let source = 'first';
  const requests = [];
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: eventsPage(me, { community: true, preview: true }) });
    if (url.pathname.startsWith('/admin-assets/')) return route.fulfill({
      path: path.join(__dirname, '../public_html/assets/admin', path.basename(url.pathname)) });
    const reply = json => route.fulfill({ json });
    if (url.pathname.endsWith('/me')) return reply(me);
    if (url.pathname.endsWith('/google-calendar')) return reply({ configured: true, connected: true, preview: true,
      calendarReady: true, calendarId: source, choices: ['first', 'second', 'error'] });
    if (url.pathname.endsWith('/calendar')) {
      source = req.postDataJSON().calendarId;
      return reply({ calendarReady: true });
    }
    if (url.pathname.endsWith('/refresh')) {
      requests.push(req.postDataJSON());
      if (source === 'error') return route.fulfill({ status: 503, json: { message: 'Retry later' } });
      return reply({ published: [], changed: 0, candidates: source === 'first' ? [] :
        [{ id: 'series', title: 'Standup', count: 4, next: '2030-03-08T09:00:00Z' }] });
    }
    if (url.pathname.endsWith('/events')) return reply({ events: [] });
    return reply({ thisMonth: 0 });
  });
  await page.goto('https://example.test/workspace/events');
  await page.getByText(/No eligible recurring meetings/).waitFor();
  await page.selectOption('#source-select', 'second');
  await page.getByText('Publish Standup').waitFor();
  assert.match(await page.innerText('#sync-state'), /4 awaiting approval/);
  await page.selectOption('#source-select', 'error');
  await page.getByText(/Google refresh failed/).waitFor();
  assert.equal(await page.innerText('#google-series'), '');
  assert.deepEqual(requests, [{}, {}, {}]);
});
