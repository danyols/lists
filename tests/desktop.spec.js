const { test, expect } = require('@playwright/test');
const { open, saved, titles, cloud, signIn, resync } = require('./helpers');

// A computer: wide window, keyboard and mouse.
test.use({ viewport: { width: 1280, height: 800 }, isMobile: false });
const LISTS = { A: 'one', B: 'two', C: 'three', D: 'four' };
// The page on screen, the lit dot and the list that accepts typing must always be the same one.
const where = page => page.evaluate(() => {
  const i = +(pager.scrollLeft / pager.clientWidth).toFixed(2), s = JSON.parse(localStorage['lists.v1']);
  return { page: i, dot: [...document.querySelectorAll('#dots button')].findIndex(b => b.classList.contains('on')), open: s.current,
           usable: [...pager.children].map((p, n) => p.inert ? '' : n).join(''), order: [...pager.querySelectorAll('.page[data-list]')].map(p => p.dataset.list).join() === s.lists.map(l => l.id).join() };
});
const at = (page, i) => expect.poll(() => where(page)).toEqual({ page: i, dot: i, open: i, usable: String(i), order: true });
const press = async (page, keys, gap = 0) => { for (const k of keys) { await page.keyboard.press(k === 'R' ? 'ArrowRight' : 'ArrowLeft'); if (gap) await page.waitForTimeout(gap); } };
const watchDots = page => page.evaluate(() => {
  window.seen = [];
  new MutationObserver(() => { const d = [...document.querySelectorAll('#dots button')].findIndex(b => b.classList.contains('on')); if (seen[seen.length - 1] !== d) seen.push(d); }).observe(document.querySelector('#dots'), { childList: true });
});

for (const gap of [0, 60, 250]) test(`arrow keys go exactly one list per press (${gap} ms apart)`, async ({ page }) => {
  await open(page, LISTS); await watchDots(page);
  await press(page, 'RRR', gap); await at(page, 3);
  await press(page, 'LL', gap); await at(page, 1);
  await press(page, 'RLLR', gap); await at(page, 1);
  expect(await page.evaluate(() => seen.join(''))).toBe('1232' + '1' + '2101');      // the dots never flicker
});

test('an interrupted animation still ends on the right list', async ({ page }) => {
  await open(page, LISTS);
  await press(page, 'RR'); await page.waitForTimeout(80);
  await page.evaluate(() => pager.scrollTo({ left: pager.scrollLeft, behavior: 'instant' }));
  await at(page, 2);
});

test('resizing the window mid-animation leaves the page lined up', async ({ page }) => {
  await open(page, LISTS);
  for (const w of [900, 1100, 700]) {
    await press(page, 'R'); await page.waitForTimeout(60);
    await page.setViewportSize({ width: w, height: 800 });
  }
  await at(page, 3);
});

test.describe('with a mouse', () => {
  test.use({ hasTouch: false });
  test('dots, arrow buttons and the mouse wheel agree', async ({ page }) => {
    await open(page, LISTS);
    await page.locator('#dots button').nth(3).click(); await at(page, 3);
    await page.locator('.nav.prev').click(); await at(page, 2);
    await page.mouse.move(600, 400); await page.mouse.wheel(-1280, 0); await at(page, 1);
    await page.locator('#dots button').nth(3).click(); await page.locator('#dots button').nth(0).click(); await at(page, 0);
  });
});

test('arrow to a new page, make it a note, go away and come back', async ({ page }) => {
  await open(page, { A: 'one', B: 'two', C: 'three' });
  await press(page, 'RRR'); await press(page, 'R'); await at(page, 3);
  const here = page.locator('.page:not([inert])');
  await here.locator('.k-note').click(); await page.keyboard.type('My note');
  await here.locator('.title').focus(); await page.evaluate(() => document.activeElement.blur());
  await press(page, 'LLL', 40); await at(page, 0);
  await press(page, 'RRR', 40); await at(page, 3);
  await page.mouse.click(600, 500); await page.keyboard.type('!');
  await expect(here.locator('.note')).toHaveValue('My note!');
});

test('lists arriving while you type keep the order, the dots and your cursor right', async ({ browser }) => {
  const c = cloud(browser), one = await c.device({ A: 'one', B: 'two' });
  await signIn(one); await one.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['A', 'B']);
  const two = await c.device(); await signIn(two); await expect.poll(() => titles(two)).toEqual(['A', 'B']);
  // both make a "3rd" list at the same time
  for (const p of [one, two]) await p.context().setOffline(true);
  for (const [p, name] of [[one, 'One'], [two, 'Two']]) {
    await p.evaluate(() => document.activeElement.blur());
    await press(p, 'RR'); await at(p, 2);
    await p.locator('.page:not([inert]) .k-note').click(); await p.keyboard.type(name + ' wri');
  }
  for (const p of [one, two]) await p.context().setOffline(false);
  for (const p of [one, two, one]) { await expect.poll(async () => (await saved(p)).dirty).toEqual({}); await resync(p); }
  for (const [p, name] of [[one, 'One'], [two, 'Two']]) {
    await expect(p.locator('.page[data-list]')).toHaveCount(4);
    await p.keyboard.type('ting');                                    // without clicking anything first
    await expect(p.locator('.page:not([inert]) .note')).toHaveValue(name + ' writing');
    await at(p, (await saved(p)).current);
  }
  const ids = async p => (await saved(p)).lists.map(l => l.id);
  expect(await ids(one)).toEqual(await ids(two));                     // same order on both
});
