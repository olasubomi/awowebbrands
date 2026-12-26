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

test('filters follow account permissions and keep settings and personal data separate', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ timezoneId: 'UTC' });
  page.setDefaultTimeout(4500);
  let account, busyReads = 0;
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: eventsPage(account, { community: true }) });
    if (url.pathname.startsWith('/admin-assets/')) return route.fulfill({
      path: path.join(__dirname, '../public_html/assets/admin', path.basename(url.pathname)) });
    if (url.pathname.endsWith('/me')) return route.fulfill({ status: account ? 200 : 401, json: account || {} });
    if (url.pathname.endsWith('/availability')) {
      busyReads++;
      const start = new Date(); start.setUTCDate(2);
      return route.fulfill({ json: { connected: true, busy: [{ start, end: new Date(+start + 60000) }] } });
    }
    return route.fulfill({ json: { events: [] } });
  });
  const visit = async user => {
    account = user;
    await page.goto('https://example.test/events');
    await page.locator('#calendar-filters').waitFor();
    return page.locator('#calendar-filters').innerText();
  };
  assert.doesNotMatch(await visit(null), /Team Meetings|Developer Meetings|Busy times|Birthdays/);
  const member = { id: 'a', permissions: [], roles: ['community-member'], relationship: null };
  assert.doesNotMatch(await visit(member), /Team Meetings|Developer Meetings/);
  const community = page.getByLabel('SWS Community Events', { exact: true });
  await community.uncheck();
  assert.equal(busyReads, 0);
  await page.getByLabel('My calendar · Busy times').check();
  await page.locator('#calendar-grid').getByText(/Busy/).first().waitFor();
  await page.getByRole('checkbox', { name: 'Birthdays' }).check();
  await page.getByLabel('Birthdays calendar file').setInputFiles({ name: 'birthday.ics', mimeType: 'text/calendar',
    buffer: Buffer.from('BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:2000' + new Date().toISOString().slice(5,7) + '02\r\nRRULE:FREQ=YEARLY\r\nSUMMARY:Birthday example\r\nEND:VEVENT') });
  await page.locator('#calendar-grid').getByText(/Birthday example/).waitFor();
  const employee = await visit({ ...member, id: 'b', relationship: 'employee' });
  assert.match(employee, /Team Meetings/);
  assert.doesNotMatch(employee, /Developer Meetings/);
  assert.equal(await community.isChecked(), true);
  assert.equal(await page.getByLabel('My calendar · Busy times').isChecked(), false);
  assert.match(await visit({ ...member, id: 'c', roles: ['developer'] }), /Developer Meetings/);
});
