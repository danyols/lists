const { test, expect } = require('@playwright/test');
const { titles, expectItems, saved, cloud, signIn, resync, goTo, show } = require('./helpers');

test('edits travel between two devices, other people see nothing', async ({ browser }) => {
  const c = cloud(browser);
  const phone = await c.device({ Groceries: 'Eggs Milk' });
  await signIn(phone, '000000');
  await expect(phone.locator('#acct .err')).toContainText('didn’t work');
  await phone.getByLabel('Code or sign-in link').fill('123456');
  await phone.locator('#acct').getByRole('button', { name: 'Sign in' }).tap();
  await expect(phone.getByText('Add this device’s lists?')).toBeVisible();
  expect(c.rows()).toEqual([]);                                 // nothing uploads until they choose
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

test('lists from before signing in: don’t add, then undo', async ({ browser }) => {
  const c = cloud(browser), page = await c.device({ Private: 'Secret' });
  await signIn(page);
  await page.getByRole('button', { name: /Don’t add/ }).tap();
  expect(await titles(page)).toEqual(['']); expect(c.rows()).toEqual([]);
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
  expect(await titles(page)).toEqual(['Groceries', '']); expect(c.rows()).toEqual(['Groceries']);
  await goTo(page, 0);
  await page.locator('.page:not([inert]) .acct-top').tap();
  await page.getByRole('button', { name: 'Sign out' }).tap();
  await expect.poll(() => titles(page)).toEqual(['']);
  expect(c.rows()).toEqual(['Groceries']);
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
