const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { open, titles, saved, show, cloud, signIn } = require('./helpers');

test.afterEach(({ page }) => { expect(page.errors || []).toEqual([]); });
const menu = async (page, name) => { await page.locator('.page:not([inert]) .more').tap(); await page.getByRole('button', { name }).tap(); };
const give = (page, body, name = 'b.json') => page.locator('#file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) });
const backup = lists => JSON.stringify({ app: 'lists', version: 1, lists });
// Desktop Chromium can't share files, so exporting always downloads here.
const noShare = page => page.addInitScript(() => { navigator.canShare = undefined; });

test('export, then import on a new device', async ({ page, browser }) => {
  await noShare(page);
  await open(page, { Trip: 'Pack✓ -Charger Hotel', 'Ideas "<b>"': 'One' });
  const wait = page.waitForEvent('download');
  await menu(page, 'Export all lists');
  const d = await wait, body = fs.readFileSync(await d.path(), 'utf8');
  expect(d.suggestedFilename()).toMatch(/^lists-\d{4}-\d\d-\d\d\.json$/);

  const other = await (await browser.newContext()).newPage();
  await open(other);
  await give(other, body);
  await expect(other.locator('#toast')).toContainText('Imported 2 lists');
  expect(await titles(other)).toEqual(['Trip', 'Ideas "<b>"']);
  expect(show((await saved(other)).lists[0].items)).toBe('Pack✓ -Charger Hotel');

  await give(other, body);                                     // the same file again adds nothing
  await expect(other.locator('#toast')).toContainText('You already have these lists');
  expect(await titles(other)).toHaveLength(2);
});

test('import keeps what was there, and can be undone', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await give(page, backup([{ title: 'Trip', items: [{ text: 'Different' }] }]));
  await expect(page.locator('#toast')).toContainText('Imported 1 list');
  expect(await titles(page)).toEqual(['Trip', 'Trip']);
  await page.getByRole('button', { name: 'Undo' }).tap();
  const s = await saved(page);
  expect(s.lists.map(l => show(l.items))).toEqual(['Pack']);
});

test('bad files change nothing', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  for (const bad of ['not json', '[]', 'null', '{"lists":[]}', '{"app":"lists","lists":5}']) {
    await give(page, bad);
    await expect(page.locator('#toast')).toContainText('isn’t a Lists backup');
    await page.evaluate(() => { document.querySelector('#toast span').textContent = ''; });
  }
  await give(page, backup([null, 7, { title: 5, items: [{ text: {} }, null, { text: ' ' }, { text: '<img src=x onerror=boom()>', sub: true, evil: 1 }] }]));
  await expect(page.locator('#toast')).toContainText('Imported 1 list');
  const l = (await saved(page)).lists[1];
  expect(l.title).toBe('');
  expect(l.items).toEqual([{ id: expect.any(String), text: '<img src=x onerror=boom()>', done: false, c: expect.any(Array), o: 1 }]);
  expect(await page.locator('.page img').count()).toBe(0);
});

test('on a phone, export opens the share sheet', async ({ page }) => {
  await page.addInitScript(() => { navigator.canShare = () => true; navigator.share = async d => { window.shared = d.files[0].name; }; });
  await open(page, { Trip: 'Pack' });
  await menu(page, 'Export all lists');
  await expect.poll(() => page.evaluate(() => window.shared)).toMatch(/^lists-.*json$/);
});

test('imported lists sync', async ({ browser }) => {
  const c = cloud(browser), phone = await c.device();
  await signIn(phone);
  await expect(phone.locator('#toast')).toContainText('Sync is on');
  await give(phone, backup([{ title: 'Old', items: [{ text: 'A' }] }]));
  await expect.poll(c.rows).toEqual(['Old']);
});
