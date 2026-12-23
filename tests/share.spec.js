const { test, expect } = require('@playwright/test');
const { titles, expectItems, saved, cloud, signIn, resync, goTo } = require('./helpers');

const settled = p => expect.poll(async () => (await saved(p)).dirty).toEqual({});
// Signs in, shares the first list, and returns its link.
async function share(c, data) {
  const owner = await c.device(data);
  await signIn(owner); await owner.getByRole('button', { name: 'Add to my account' }).tap();
  await owner.locator('.page:not([inert]) .more').tap(); await owner.getByRole('button', { name: 'Share list' }).tap();
  await owner.getByRole('button', { name: 'Create link' }).tap();
  await owner.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  await expect(owner.getByText('is shared')).toBeVisible();
  const token = (await saved(owner)).lists[0].shared;
  expect(token).toMatch(/^[\w-]{24}$/);
  await owner.locator('#acct').getByRole('button', { name: /Send link|Copy link/ }).tap();
  expect(await owner.evaluate(() => navigator.clipboard.readText())).toBe('http://localhost:8899/app/#join=' + token);
  await owner.getByRole('button', { name: 'Close' }).tap();
  await expect(owner.getByRole('button', { name: 'Shared list', exact: true })).toBeVisible();
  return { owner, hash: '#join=' + token };
}

test('share a list with someone who has no account', async ({ browser }) => {
  const c = cloud(browser), { owner, hash } = await share(c, { Trip: 'Pack Hotel', Private: 'Secret' });
  const friend = await c.device({ Mine: 'Own' }, { hash });
  await expect.poll(() => titles(friend)).toEqual(['Mine', 'Trip']);
  expect(JSON.stringify(await saved(friend))).not.toContain('Secret');
  expect(new URL(friend.url()).hash).toBe('');
  expect(friend.libLoads).toBe(0);
  await expectItems(friend, 'Pack Hotel', 1);

  // both change it at once
  await friend.getByText('Hotel').tap();
  await owner.locator('.new').first().fill('Snacks'); await owner.keyboard.press('Enter');
  await settled(friend); await settled(owner);
  await resync(friend); await resync(owner);
  await expectItems(owner, 'Pack Hotel✓ Snacks');
  await expectItems(friend, 'Pack Hotel✓ Snacks', 1);
  // the owner's next change turns up by itself
  await owner.getByText('Pack').tap();
  await expectItems(friend, 'Pack✓ Hotel✓ Snacks', 1);
  expect(await c.rows()).toEqual(['Private', 'Trip']);                 // the friend's own list stayed on their device
});

test('offline edits to a shared list merge later', async ({ browser }) => {
  const c = cloud(browser), { owner, hash } = await share(c, { Trip: 'Pack Hotel' });
  const friend = await c.device(null, { hash });
  await expect.poll(() => titles(friend)).toContain('Trip');
  await friend.context().setOffline(true);
  await friend.locator('.page:not([inert]) .new').fill('Friend'); await friend.keyboard.press('Enter');
  await owner.getByText('Hotel').tap(); await settled(owner);
  await friend.waitForTimeout(700); await friend.context().setOffline(false);
  await settled(friend); await resync(owner);
  await expectItems(owner, 'Pack Hotel✓ Friend');
});

test('stop sharing: the friend keeps a copy, and nothing more goes through', async ({ browser }) => {
  const c = cloud(browser), { owner, hash } = await share(c, { Trip: 'Pack' });
  const friend = await c.device(null, { hash });
  await expect.poll(() => titles(friend)).toContain('Trip');
  await owner.getByRole('button', { name: 'Shared list', exact: true }).tap(); await owner.getByRole('button', { name: 'Stop sharing' }).tap();
  await expect(owner.getByRole('button', { name: 'Create link' })).toBeVisible();
  await resync(friend); await friend.waitForTimeout(500); await resync(friend);
  await expect(friend.locator('#toast')).toContainText('no longer shared');
  await friend.getByText('Pack').tap(); await friend.waitForTimeout(800);
  await resync(owner); await expectItems(owner, 'Pack');
  const late = await c.device(null, { hash });
  await expect(late.locator('#toast')).toContainText('turned off');
});

test('leaving a shared list only removes it from my device', async ({ browser }) => {
  const c = cloud(browser), { hash } = await share(c, { Trip: 'Pack' });
  const friend = await c.device({ Mine: 'Own' }, { hash });
  await expect.poll(() => titles(friend)).toEqual(['Mine', 'Trip']);
  await friend.waitForTimeout(400);
  await friend.locator('.page:not([inert]) .more').tap(); await friend.getByRole('button', { name: 'Leave list' }).tap();
  expect(await titles(friend)).toEqual(['Mine']);
  await friend.waitForTimeout(800);
  expect(await c.rows()).toEqual(['Trip']);
  await friend.reload(); expect(await titles(friend)).toEqual(['Mine']);
});

test('open a link by pasting it; signing in and out leaves it alone', async ({ browser }) => {
  const c = cloud(browser), { hash } = await share(c, { Trip: 'Pack' });
  const friend = await c.device({ Mine: 'Own' });
  const paste = async text => { await friend.getByLabel('Share link').fill(text); await friend.getByRole('button', { name: 'Open list' }).tap(); };
  await friend.locator('.page:not([inert]) .more').tap(); await friend.getByRole('button', { name: 'Open a shared list' }).tap();
  await paste('hello'); await expect(friend.locator('#acct .err')).toContainText('doesn’t look like');
  await paste('https://example.com/app/' + hash);
  await expect.poll(() => titles(friend)).toEqual(['Mine', 'Trip']);
  await signIn(friend, '123456', 'sam@example.com');
  await expect(friend.getByText('This device has 1 list ')).toBeVisible();
  await friend.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Mine', 'Trip']);                 // one Trip: the friend's account didn't get a copy
  await friend.locator('.page:not([inert]) .acct-top').tap(); await friend.getByRole('button', { name: 'Sign out' }).tap();
  await expect.poll(() => titles(friend)).toEqual(['Trip']);
});

test('signed-out people are asked to sign in before sharing', async ({ browser }) => {
  const page = await cloud(browser).device({ Trip: 'Pack' });
  await page.locator('.more').first().tap(); await page.getByRole('button', { name: 'Share list' }).tap();
  await expect(page.getByText('don’t need an account')).toBeVisible();
  await page.locator('#acct').getByRole('button', { name: 'Sign in' }).tap();
  await expect(page.getByLabel('Email address')).toBeVisible();
});
