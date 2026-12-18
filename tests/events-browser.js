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
