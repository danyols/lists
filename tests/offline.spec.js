const { test, expect } = require('@playwright/test');
const { expectItems } = require('./helpers');
test.use({ serviceWorkers: 'allow' });

const cached = page => page.evaluate(async () => {
  const out = {};
  for (const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname);
  return out;
});

test('opens and saves with no connection', async ({ page, context }) => {
  await page.goto('/app/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(async () => Object.keys(await cached(page)).length).toBeGreaterThan(0);
  expect(JSON.stringify(await cached(page))).not.toContain('vendor');      // not downloaded for signed-out people
  await context.setOffline(true);
  await page.goto('/app/#add'); await page.reload();
  await expect(page.locator('.new')).toBeFocused();
  await page.keyboard.type('Offline'); await page.keyboard.press('Enter');
  await page.reload();
  await expectItems(page, 'Offline');
});

test('someone who has signed in can still load sync offline, even after updating', async ({ page, context }) => {
  await page.goto('/app/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.locator('.acct-top').tap();                                    // loads the library
  await expect.poll(async () => JSON.stringify((await cached(page))['lists-lib'] || [])).toContain('vendor/supabase');
  // As an older version left things: the library in the old cache. Updating must carry it over.
  await page.evaluate(async () => {
    const lib = await caches.open('lists-lib'), [r] = await lib.keys(), old = await caches.open('lists-v11');
    await old.put(r, await lib.match(r)); await caches.delete('lists-lib');
    await (await navigator.serviceWorker.getRegistration()).unregister();
  });
  await page.goto('/app/');
  await expect.poll(async () => { const c = await cached(page); return !c['lists-v11'] && JSON.stringify(c['lists-lib'] || []); }).toContain('vendor/supabase');
  await context.setOffline(true);
  await page.reload();
  await page.locator('.acct-top').tap();
  await expect.poll(() => page.evaluate(() => !!window.supabase)).toBe(true);
});
