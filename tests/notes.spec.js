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
