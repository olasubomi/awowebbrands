'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { eventsPage } = require('../lib/community-pages');
const path = require('node:path');

test('monthly view shows both sources, keeping community dates if team access fails', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'UTC' });
  page.setDefaultTimeout(4500);
  const me = { id: 'u', roles: ['admin'], relationship: 'employee', permissions: ['events:manage'] };
  let failed = false;
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: eventsPage(me, { community: true }) });
    if (url.pathname.startsWith('/admin-assets/')) return route.fulfill({
      path: path.join(__dirname, '../public_html/assets/admin', path.basename(url.pathname)) });
    if (url.pathname.endsWith('/me')) return route.fulfill({ json: me });
    if (url.pathname.endsWith('/google-calendar')) return route.fulfill({ json: {
      configured: true, connected: true, calendarReady: true, displaySources: ['business', 'team'] } });
    if (url.pathname.endsWith('/agenda')) {
      const team = url.searchParams.get('source') === '1';
      if (failed && team) return route.fulfill({ status: 403, json: { message: 'Access denied' } });
      const start = new Date(Date.parse(url.searchParams.get('start')) + 86400000);
      return route.fulfill({ json: { events: [{ title: team ? 'Standups' : 'Q&A', start,
        end: new Date(+start + 3600000), eventId: 'shared-id' }] } });
    }
    return route.fulfill({ json: { events: [], candidates: [], published: [] } });
  });
  await page.goto('https://example.test/workspace/events');
  const agenda = page.locator('#calendar-grid');
  await agenda.getByText(/Standups.*SWS Team Meetings/).waitFor();
  assert.match(await agenda.innerText(), /Q&A.*SWS Community Events/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#calendar-agenda').getByText(/Standups.*SWS Team Meetings/).waitFor();
  await page.setViewportSize({ width: 1280, height: 720 });
  const community = page.getByRole('checkbox', { name: 'SWS Community Events', exact: true });
  const team = page.getByRole('checkbox', { name: 'SWS Team Meetings', exact: true });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const view = width === 390 ? page.locator('#calendar-agenda') : agenda;
    for (const [a, b] of [[true, true], [true, false], [false, false], [false, true]]) {
      await community.setChecked(a);
      await team.setChecked(b);
      assert.equal((await view.innerText()).includes('Q&A'), a);
      assert.equal((await view.innerText()).includes('Standups'), b);
    }
  }
  await page.reload();
  await page.locator('#calendar-agenda').getByText(/Standups/).waitFor();
  assert.equal(await community.isChecked(), false);
  await community.check();
  await page.setViewportSize({ width: 1280, height: 720 });
  failed = true;
  await page.click('#calendar-load');
  await page.getByText(/Could not load SWS Team Meetings/).waitFor();
  assert.match(await agenda.innerText(), /Q&A/);
  assert.doesNotMatch(await agenda.innerText(), /Standups/);
});
