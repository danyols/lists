const { test, expect } = require('@playwright/test');
const { open, saved, titles, expectItems, goTo, cloud, signIn, resync } = require('./helpers');

test.afterEach(({ page }) => { expect(page.errors || []).toEqual([]); });
const note = page => page.locator('.page:not([inert]) .note');
const text = async (page, n = 0) => (await saved(page)).lists[n].items.map(i => i.text).join('\n');
const pick = async (page, name) => { await page.locator('.page:not([inert]) .more').tap(); await page.locator('#sheet').getByRole('button', { name }).tap(); };

test('a blank page can be a note: just writing, no checkmarks', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await goTo(page, 1);
  await page.locator('.page:not([inert])').getByRole('button', { name: 'Note', exact: true }).tap();
  await expect(note(page)).toBeFocused();
  await page.keyboard.type('  First thought\n\nSecond <b>one</b> & "more"\n');
  await expect(page.locator('.page:not([inert]) .kind')).toBeHidden();
  await expect(page.locator('.page:not([inert]) .check')).toHaveCount(0);
  await page.reload();
  await expect(note(page)).toHaveValue('  First thought\n\nSecond <b>one</b> & "more"\n');
  await page.locator('#tabs-btn').tap();
  await expect(page.locator('#ov-count')).toHaveText('1 list, 1 note');
  await expect(page.locator('.card-note')).toContainText('Second <b>one</b>');
});

test('a note left blank removes itself; tapping empty space writes at the end', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await goTo(page, 1);
  const choose = () => page.locator('.page:not([inert])').getByRole('button', { name: 'Note', exact: true }).tap();
  await choose(); await page.keyboard.type(' \n ');
  await goTo(page, 0); expect(await titles(page)).toEqual(['Trip']);
  await goTo(page, 1); await choose(); await page.keyboard.type('One');
  await page.evaluate(() => document.activeElement.blur());
  await page.locator('.page:not([inert])').tap({ position: { x: 200, y: 560 } });
  await page.keyboard.type(' two');
  expect(await text(page, 1)).toBe('One two');
});

test('the List / Note switch is gone from the first character, and back if it’s erased', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await goTo(page, 1);
  const here = page.locator('.page:not([inert])'), kind = here.locator('.kind div');
  await expect(kind).toBeVisible();
  await here.locator('.new').tap();
  await page.keyboard.type('E'); await expect(kind).toBeHidden();
  await page.keyboard.press('Backspace'); await expect(kind).toBeVisible();
  await here.locator('.k-note').tap(); await expect(kind).toBeVisible();
  await page.keyboard.press('Enter'); await expect(kind).toBeHidden();       // a new line counts as writing
  await page.keyboard.press('Backspace'); await expect(kind).toBeVisible();
  await page.keyboard.type('A'); await expect(kind).toBeHidden();
});

// On an iPhone, tapping a button leaves the cursor in the text field; .click() does the same here.
for (const how of ['tap', 'iphone']) test(`switch back and forth, then type (${how})`, async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await goTo(page, 1);
  const here = page.locator('.page:not([inert])');
  const press = sel => how === 'tap' ? here.locator(sel).tap() : here.locator(sel).evaluate(b => b.click());
  await here.locator('.new').tap();
  // the keyboard only stays up on a phone if a text field has the cursor the whole time
  await page.evaluate(() => { window.gaps = 0; document.addEventListener('focusout', e => { if (!e.relatedTarget || !e.relatedTarget.matches('input, textarea, button')) window.gaps++; }); });
  for (const [sel, field] of [['.k-note', '.note'], ['.k-list', '.new'], ['.k-note', '.note'], ['.k-list', '.new']]) {
    await press(sel);
    await expect(here.locator(field)).toBeFocused();
    await expect(here.locator('.title')).toHaveCount(1);
  }
  if (how === 'iphone') expect(await page.evaluate(() => window.gaps)).toBe(0);
  await page.keyboard.type('Milk'); await page.keyboard.press('Enter'); await page.keyboard.type('Eggs'); await page.keyboard.press('Enter');
  await expectItems(page, 'Milk Eggs', 1);
});

test('tapping the page brings the keyboard back after it was put away', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await page.locator('.new').first().focus();
  await page.evaluate(() => { window.again = 0; document.addEventListener('focusin', () => window.again++); });
  await page.locator('.page').first().evaluate(p => p.click());
  await expect(page.locator('.new').first()).toBeFocused();
  expect(await page.evaluate(() => window.again)).toBe(1);
});

test('the box grows with the text', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await pick(page, 'Turn into a note');
  await note(page).fill(Array.from({ length: 80 }, (_, i) => 'Line ' + i).join('\n'));
  const [shown, needed] = await note(page).evaluate(n => [n.clientHeight, n.scrollHeight]);
  expect(shown).toBeGreaterThan(1500); expect(shown).toBeGreaterThanOrEqual(needed);
});

test('turn a list into a note and back', async ({ page }) => {
  await open(page, { Trip: 'Pack✓ -Charger Hotel' });
  await pick(page, 'Turn into a note');
  await expect(note(page)).toHaveValue('Pack\n- Charger\nHotel');
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expectItems(page, 'Pack✓ -Charger Hotel');
  await pick(page, 'Turn into a note');
  await note(page).fill('Pack\n- Charger\n\n   \nHotel\nFood ');
  await pick(page, 'Turn into a list');
  await expectItems(page, 'Pack -Charger Hotel Food');
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect(note(page)).toHaveValue('Pack\n- Charger\n\n   \nHotel\nFood ');
});

test('speaking adds ordinary text, not items', async ({ page }) => {
  await page.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() { setTimeout(() => { this.onresult({ results: [[{ transcript: 'eggs, milk and bread' }]] }); this.onend(); }, 20); } stop() {}
    };
  });
  await open(page, { Trip: 'Pack' });
  await expect(page.locator('#note-mic')).toBeHidden();
  await pick(page, 'Turn into a note');
  await page.locator('#note-mic').tap();
  await expect(note(page)).toHaveValue('Pack eggs, milk and bread');
  expect(await text(page)).toBe('Pack eggs, milk and bread');
});

test('export and import keep notes as notes', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await page.locator('#file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(
    { app: 'lists', version: 1, lists: [{ title: 'Idea', note: true, items: [{ text: ' One' }, { text: '' }, { text: 'Two' }] }] })) });
  await expect(note(page)).toHaveValue(' One\n\nTwo');
  await page.evaluate(() => { navigator.canShare = undefined; });
  const wait = page.waitForEvent('download'); await pick(page, 'Export all lists');
  const out = JSON.parse(require('fs').readFileSync(await (await wait).path(), 'utf8'));
  expect(out.lists[1]).toEqual({ title: 'Idea', note: true, items: [' One', '', 'Two'].map(t => ({ text: t, done: false })) });
});

test('two people write in the same note at once', async ({ browser }) => {
  const c = cloud(browser), phone = await c.device({ Ideas: 'One Two Three' });
  await pick(phone, 'Turn into a note');
  await signIn(phone); await phone.getByRole('button', { name: 'Add to my account' }).tap();
  await expect.poll(c.rows).toEqual(['Ideas']);
  const laptop = await c.device(); await signIn(laptop);
  await expect(note(laptop)).toHaveValue('One\nTwo\nThree');          // arrives as a note

  await note(phone).focus(); await note(phone).evaluate(n => n.setSelectionRange(6, 6));      // in the middle of "Two"
  await note(laptop).fill('Zero\nOne!\nTwo\nThree');
  await expect.poll(async () => (await saved(laptop)).dirty).toEqual({});
  await resync(phone);
  await expect(note(phone)).toHaveValue('Zero\nOne!\nTwo\nThree');
  await phone.keyboard.type('XX');                                    // the cursor stayed in "Two"
  await expect(note(phone)).toHaveValue('Zero\nOne!\nTwXXo\nThree');
  await expect.poll(async () => (await saved(phone)).dirty).toEqual({});
  await resync(laptop);
  await expect(note(laptop)).toHaveValue('Zero\nOne!\nTwXXo\nThree');
});

test('write a note, go to a list and back, and everything still responds', async ({ page }) => {
  await open(page, { Trip: 'Pack', Food: 'Eggs' });
  await goTo(page, 2);
  const here = page.locator('.page:not([inert])'), dots = page.locator('#dots button');
  await here.locator('.k-note').tap(); await page.keyboard.type('One');
  for (let i = 0; i < 3; i++) {
    await dots.nth(0).tap(); await expect(here.locator('.title')).toHaveValue('Trip');
    await here.locator('li .check').first().tap();
    await dots.nth(2).tap(); await expect(note(page)).toBeInViewport({ ratio: .9 });
    await note(page).tap(); await page.keyboard.type('!');
  }
  await expect(note(page)).toHaveValue('One!!!');
  await here.locator('.more').tap(); await expect(page.locator('#sheet')).toHaveClass(/open/);
});

test('a page that stopped responding is fixed by touching it', async ({ page }) => {
  await open(page, { Trip: 'Pack' });
  await page.evaluate(() => { pager.inert = true; pager.children[0].inert = true; });
  await page.touchscreen.tap(200, 500); await page.touchscreen.tap(200, 500);
  await expect(page.locator('.new').first()).toBeFocused();
});
