const { test, expect } = require('@playwright/test');
const { default: Axe } = require('@axe-core/playwright');
const { open, expectItems, saved, CONFIG } = require('./helpers');

test.afterEach(({ page }) => { expect(page.errors || []).toEqual([]); });
const focused = page => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || document.activeElement.tagName);

// axe checks contrast, labels, roles and so on, in light and dark.
for (const colorScheme of ['light', 'dark']) test(`no known accessibility problems (${colorScheme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  const check = async where => {
    await page.waitForTimeout(50);
    const { violations } = await new Axe({ page }).analyze();
    expect(violations.map(v => `${where}: ${v.id} ${v.nodes.map(n => n.target).join(' | ')}`)).toEqual([]);
  };
  await open(page, { Trip: 'Pack✓ -Charger Hotel', Ideas: 'One' }, { config: CONFIG });
  await check('list');
  await page.locator('.page').first().locator('.more').tap(); await check('list options'); await page.keyboard.press('Escape');
  await page.locator('li[data-item=Hotel]').dispatchEvent('contextmenu'); await check('item options'); await page.keyboard.press('Escape');
  await page.locator('#tabs-btn').tap(); await check('all lists'); await page.locator('#ov-done').tap();
  await page.locator('.acct-top').first().tap(); await check('sign in');
  await page.keyboard.press('Escape');
  for (const name of ['Share list', 'Open a shared list']) {
    await page.locator('.more').first().tap(); await page.getByRole('button', { name }).tap(); await check(name); await page.keyboard.press('Escape');
  }
  await page.locator('.more').first().tap(); await page.getByRole('button', { name: 'Turn into a note' }).tap(); await check('note');
  await page.locator('.note').fill(''); await check('empty note');
  await page.waitForTimeout(200); await page.locator('#tabs-btn').tap(); await check('all lists with a note');
  await page.goto('/'); await check('landing page');
});

test('everything works from the keyboard', async ({ page }) => {
  await open(page, { Trip: 'Pack Hotel Milk', Ideas: 'One' });
  await page.locator('li[data-item=Pack] .check').focus();
  await page.keyboard.press('Space');
  await expectItems(page, 'Pack✓ Hotel Milk');
  expect(await focused(page)).toBe('Pack');                    // focus survives the redraw
  await page.keyboard.press('Alt+ArrowDown');
  await expectItems(page, 'Hotel Pack✓ Milk');
  await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('Options for Pack');
  await page.keyboard.press('Enter');
  expect(await focused(page)).toBe('Options for Pack');        // the menu itself
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('Make sub-item');
  await page.keyboard.press('Enter');
  await expectItems(page, 'Hotel -Pack✓ Milk');
  await page.keyboard.press('Escape');
  expect(await focused(page)).toBe('Pack, sub-item');
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('Remove Pack');
  await page.keyboard.press('Enter');
  await expectItems(page, 'Hotel Milk');
  expect(await focused(page)).toBe('Milk');
});

test('Tab never gets stuck, and stays on the list being shown', async ({ page }) => {
  await open(page, { Trip: 'Pack', Ideas: 'One' });
  await page.locator('.new').first().focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.ghost').first()).toHaveClass(/sub/);          // first Tab: sub-item
  const seen = [];
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); seen.push(await focused(page)); }
  expect(seen).toContain('2 lists, show all');
  expect(seen).not.toContain('One');
});

test('menus hold focus and give it back', async ({ page }) => {
  await open(page, { Trip: 'Pack', Ideas: 'One' });
  const more = page.locator('.more').first();
  await more.focus(); await page.keyboard.press('Enter');
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#sheet'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await page.locator('#tabs-btn').focus(); await page.keyboard.press('Enter');
  await page.locator('.card-title').nth(1).focus(); await page.keyboard.press('Enter');
  await expect.poll(async () => (await saved(page)).current).toBe(1);
  await expect(page.locator('#tabs-btn')).toBeFocused();
});

test('deleting can be undone with Ctrl+Z', async ({ page }) => {
  await open(page, { Trip: 'Pack✓ Hotel' });
  await page.locator('li[data-item=Hotel]').dispatchEvent('contextmenu');
  await page.locator('[data-act=remove]').focus(); await page.keyboard.press('Enter');
  await expectItems(page, 'Pack✓');
  await page.keyboard.press('Control+z');
  await expectItems(page, 'Pack✓ Hotel');
});

test('changes are announced to screen readers', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await page.locator('.new').first().fill('Socks'); await page.keyboard.press('Enter');
  await expect(page.locator('#say')).toHaveText('Added Socks');
});
