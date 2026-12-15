'use strict';
// Standalone browser regression. Requires Playwright and Chromium.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium } = require('playwright');
const { staffPage } = require('../lib/staff-pages');
const path = require('node:path');

test('profile cancels locally, keeps failed drafts, saves one section and reloads', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(4000);
  const member = { email: 'tester@example.com', roles: [], permissions: ['workspace:read'], publicAccount: true };
  const profile = { occupation: 'Teacher', skills: 'SQL' };
  const writes = [];
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/workspace/professional-profile') {
      if (request.method() === 'GET') return route.fulfill({ json: profile });
      writes.push(request.postDataJSON());
      if (writes.length === 1) return route.fulfill({ status: 503 });
      Object.assign(profile, writes.at(-1));
      return route.fulfill({ json: writes.at(-1) });
    }
    if (url.pathname.startsWith('/admin-assets/')) {
      return route.fulfill({ path: path.join(__dirname, '../public_html/assets/admin', path.basename(url.pathname)) });
    }
    if (request.isNavigationRequest()) {
      const kind = url.pathname === '/workspace' ? 'workspace' : 'profile';
      return route.fulfill({ contentType: 'text/html', body: staffPage(kind, member, { publicAccounts: true }) });
    }
    return route.fulfill({ status: 204 });
  });
  await page.goto('https://example.test/workspace/profile');
  const section = page.locator('#experience');
  const click = name => section.getByRole('button', { name }).click();
  const field = section.getByLabel('Current occupation');
  await click('Edit');
  await field.fill('Draft');
  await click('Cancel');
  assert.equal(writes.length, 0);
  await click('Edit');
  assert.equal(await field.inputValue(), 'Teacher');
  await field.fill('Engineer');
  await click('Save');
  await section.getByText(/Could not save/).waitFor();
  assert.equal(await field.inputValue(), 'Engineer');
  await click('Save');
  await section.getByText('Changes saved.').waitFor();
  assert.deepEqual(writes.at(-1), { occupation: 'Engineer', experience: '', industry: '', education: '' });
  await page.reload();
  await section.getByText('Engineer').waitFor();
  await page.locator('#skills').getByText('SQL').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.goto('https://example.test/workspace');
  await page.locator('#summary').getByText(/Engineer/).waitFor();
  assert.equal(await page.locator('#attendance, #upcoming, #jira-work').count(), 0);
});
