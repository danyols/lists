const { test, expect } = require('@playwright/test');
const { titles, expectItems, saved, cloud, signIn, resync, goTo, show, SCHEMA } = require('./helpers');
const { OLD_SCHEMA } = require('./old-schema');

test('edits travel between two devices, other people see nothing', async ({ browser }) => {
  const c = cloud(browser);
  const phone = await c.device({ Groceries: 'Eggs Milk' });
  await signIn(phone, '000000');
  await expect(phone.locator('#acct .err')).toContainText('didn’t work');
  await phone.getByLabel('Code or sign-in link').fill('123456');
  await phone.locator('#acct').getByRole('button', { name: 'Sign in' }).tap();
  await expect(phone.getByText('Add this device’s lists?')).toBeVisible();
  expect(await c.rows()).toEqual([]);                                 // nothing uploads until they choose
  await phone.keyboard.press('Escape');
  await expect(phone.getByText('Add this device’s lists?')).toBeVisible();
  await phone.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Groceries']);

  const laptop = await c.device();
  await signIn(laptop);
  await expect.poll(() => titles(laptop)).toEqual(['Groceries']);
  await laptop.getByText('Eggs').tap();
  await expect.poll(async () => (await saved(laptop)).dirty).toEqual({});
  await resync(phone);
  await expectItems(phone, 'Eggs✓ Milk');

  const other = await c.device();
  await signIn(other, '123456', 'sam@example.com');
  await expect(other.locator('#toast')).toContainText('Sync is on');
  expect(await titles(other)).toEqual(['']);
});

test('two devices edit the same list offline: both edits survive', async ({ browser }) => {
  const c = cloud(browser), phone = await c.device({ Trip: 'Pack -Charger Hotel' });
  await signIn(phone); await phone.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Trip']);
  const laptop = await c.device(); await signIn(laptop);
  await expect.poll(() => titles(laptop)).toEqual(['Trip']);

  await phone.context().setOffline(true); await laptop.context().setOffline(true);
  await phone.locator('.new').first().fill('Snacks'); await phone.keyboard.press('Enter');
  await phone.locator('li[data-item=Charger] .check').tap();
  await laptop.getByText('Hotel').tap();
  await laptop.locator('.title').first().fill('Summer');
  await laptop.waitForTimeout(700);

  await phone.context().setOffline(false); await laptop.context().setOffline(false);
  await expect.poll(async () => (await saved(phone)).dirty).toEqual({});
  await expect.poll(async () => (await saved(laptop)).dirty).toEqual({});
  await resync(phone); await resync(laptop);
  for (const p of [phone, laptop]) {
    await expectItems(p, 'Pack -Charger✓ Hotel✓ Snacks');
    await expect(p.locator('.title').first()).toHaveValue('Summer');
  }
});

test('other people’s changes appear while you’re typing', async ({ browser }) => {
  const c = cloud(browser), phone = await c.device({ Trip: 'Pack' });
  await signIn(phone); await phone.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Trip']);
  const laptop = await c.device(); await signIn(laptop);
  await expect.poll(() => titles(laptop)).toEqual(['Trip']);
  await phone.locator('.new').first().tap(); await phone.keyboard.type('half ty');
  await laptop.getByText('Pack').tap();
  await expect.poll(async () => (await saved(laptop)).dirty).toEqual({});
  await resync(phone);
  await expectItems(phone, 'Pack✓');
  await phone.keyboard.type('ped');
  await expect(phone.locator('.new').first()).toHaveValue('half typed');
});

test('still syncs if the database hasn’t been updated yet', async ({ browser }) => {
  const c = cloud(browser, OLD_SCHEMA), phone = await c.device({ Trip: 'Pack' });
  await signIn(phone); await phone.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Trip']);
  const laptop = await c.device(); await signIn(laptop);
  await expect.poll(() => titles(laptop)).toEqual(['Trip']);
  await laptop.getByText('Pack').tap();
  await expect.poll(async () => (await saved(laptop)).dirty).toEqual({});
  await resync(phone); await expectItems(phone, 'Pack✓');
  await phone.locator('.more').first().tap(); await phone.getByRole('button', { name: 'Share list' }).tap();
  await phone.getByRole('button', { name: 'Create link' }).tap();
  await expect(phone.locator('#acct .err')).toContainText('Sharing isn’t set up yet');
  // then schema.sql is run: everything carries on, and merging starts
  await (await c.ready).db.exec(SCHEMA);
  await phone.reload(); await laptop.reload();
  await phone.locator('.new').first().fill('Milk'); await phone.keyboard.press('Enter');
  await expect.poll(async () => (await saved(phone)).dirty).toEqual({});
  await resync(laptop); await expectItems(laptop, 'Pack✓ Milk');
});

test('lists from before signing in: don’t add, then undo', async ({ browser }) => {
  const c = cloud(browser), page = await c.device({ Private: 'Secret' });
  await signIn(page);
  await page.getByRole('button', { name: /Don’t add/ }).tap();
  expect(await titles(page)).toEqual(['']); expect(await c.rows()).toEqual([]);
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect.poll(c.rows).toEqual(['Private']);
});

test('a slow connection doesn’t wipe the email being typed', async ({ browser }) => {
  const page = await cloud(browser).device();
  let go; const wait = new Promise(r => { go = r; });
  await page.route('**/vendor/*.js', async r => { await wait; await r.fallback(); });
  await page.locator('.acct-top').first().tap();
  await page.getByLabel('Email address').fill('dan@exam');
  go(); await expect.poll(() => page.evaluate(() => !!window.supabase)).toBe(true);
  await page.waitForTimeout(100);
  await expect(page.getByLabel('Email address')).toHaveValue('dan@exam');
});

test('pasting the emailed link signs in', async ({ browser }) => {
  const page = await cloud(browser).device();
  await signIn(page, ' https://x.supabase.co/auth/v1/verify?token=goodhash&type=magiclink&redirect_to=x ');
  await expect(page.locator('#toast')).toContainText('Sync is on');
});

test('blank lists never upload; signing out clears the device, not the account', async ({ browser }) => {
  const c = cloud(browser), page = await c.device({ Groceries: 'Eggs' });
  await signIn(page); await page.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Groceries']);
  await goTo(page, 1); await page.waitForTimeout(900);
  expect(await titles(page)).toEqual(['Groceries', '']); expect(await c.rows()).toEqual(['Groceries']);
  await goTo(page, 0);
  await page.locator('.page:not([inert]) .acct-top').tap();
  await page.getByRole('button', { name: 'Sign out' }).tap();
  await expect.poll(() => titles(page)).toEqual(['']);
  expect(await c.rows()).toEqual(['Groceries']);
});

test('the sync library loads only when it’s needed', async ({ browser }) => {
  const page = await cloud(browser).device({ Groceries: 'Eggs' });
  await page.waitForTimeout(500);
  expect(page.libLoads).toBe(0);                                // never signed in
  await signIn(page); await page.getByRole('button', { name: 'Add to my account' }).tap();
  expect(page.libLoads).toBe(1);                                // opened the sign-in screen
  await page.reload();
  await expect(page.locator('.acct-top').first()).toHaveAttribute('aria-label', 'Account: sync is on');
  expect(page.libLoads).toBe(2);                                // signed in last time
  expect(show((await saved(page)).lists[0].items)).toBe('Eggs');
});

// Phones can start a word (predictive text) and never say it ended. That used to stop the screen from
// updating, so pages and lists drifted apart and taps did nothing.
for (const what of ['deletes', 'adds']) test(`a note still works after the other device ${what} a list`, async ({ browser }) => {
  const c = cloud(browser), phone = await c.device({ Trip: 'Pack', Food: 'Eggs' });
  await signIn(phone); await phone.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Food', 'Trip']);
  const laptop = await c.device(); await signIn(laptop);
  await expect.poll(() => titles(laptop)).toEqual(['Trip', 'Food']);
  const here = phone.locator('.page:not([inert])');
  await goTo(phone, 2);
  await here.locator('.k-note').tap(); await phone.keyboard.type('Thoughts');
  await phone.evaluate(() => document.activeElement.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await expect.poll(async () => (await saved(phone)).dirty).toEqual({});
  await phone.locator('#dots button').nth(1).tap();
  await expect(here.locator('.title')).toHaveValue('Food');

  if (what === 'deletes') { await laptop.locator('#tabs-btn').tap(); await laptop.getByRole('button', { name: 'Delete Trip' }).tap(); }
  else { await laptop.evaluate(() => pager.scrollTo({ left: 1e6, behavior: 'instant' })); await expect(laptop.locator('.page:not([inert]) .k-list')).toBeInViewport(); await laptop.locator('.page:not([inert]) .new').fill('Hi'); await laptop.keyboard.press('Enter'); }
  await expect.poll(async () => (await saved(laptop)).dirty).toEqual({});
  await resync(phone);
  const n = what === 'deletes' ? 2 : 4;
  await expect(phone.locator('.page[data-list]')).toHaveCount(n);
  await expect(here.locator('.title')).toHaveValue('Food');            // still on the same list
  await phone.locator('#dots button').nth((await saved(phone)).lists.findIndex(l => l.note)).tap();
  await here.locator('.note').tap(); await phone.keyboard.type('!');
  await expect(here.locator('.note')).toHaveValue('Thoughts!');
  await here.locator('.more').tap(); await expect(phone.locator('#sheet')).toHaveClass(/open/);
});
