const { test, expect } = require('@playwright/test');
const { open, titles, expectItems, goTo, saved } = require('./helpers');

test.afterEach(({ page }) => { expect(page.errors || []).toEqual([]); });

test('add by tapping anywhere, with sub-items', async ({ page }) => {
  await open(page);
  await page.locator('.title').fill('Trip');
  await page.locator('.page').first().tap({ position: { x: 200, y: 500 } });
  for (const t of ['Pack', '- Charger', 'Passport', '', 'Hotel']) { await page.keyboard.type(t); await page.keyboard.press('Enter'); }
  await expectItems(page, 'Pack -Charger -Passport Hotel');
  await page.reload();
  await expectItems(page, 'Pack -Charger -Passport Hotel');
});

test('tapping checks an item off, along with its sub-items', async ({ page }) => {
  await open(page, { Trip: 'Pack -Charger Hotel' });
  await page.getByText('Pack').tap();
  await expectItems(page, 'Pack✓ -Charger✓ Hotel');
  await page.locator('li[data-item=Charger] .check').tap();
  await expectItems(page, 'Pack✓ -Charger Hotel');
});

test.describe('touch', () => {
  let touch, spot;
  test.beforeEach(async ({ page }) => {
    await open(page, { Trip: 'Pack -Charger -Passport Hotel Eggs Milk', Ideas: 'One' });
    const cdp = await page.context().newCDPSession(page);
    touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
    spot = async id => { const b = await page.locator(`li[data-item=${id}]`).boundingBox(); return [b.x + 120, b.y + b.height / 2]; };
  });
  const drag = async (page, id, dx, dy, hold = 450) => {
    const [x, y] = await spot(id);
    await touch('touchStart', [x, y]); await page.waitForTimeout(hold);
    for (let i = 1; i <= 12; i++) { await touch('touchMove', [x + dx * i / 12, y + dy * i / 12]); await page.waitForTimeout(16); }
    await touch('touchEnd'); await page.waitForTimeout(100);
  };

  test('hold and drag reorders and indents', async ({ page }) => {
    await drag(page, 'Milk', 0, -55); await expectItems(page, 'Pack -Charger -Passport Hotel Milk Eggs');
    await drag(page, 'Pack', 0, 55); await expectItems(page, 'Hotel Pack -Charger -Passport Milk Eggs');
    await drag(page, 'Eggs', 50, 0); await expectItems(page, 'Hotel Pack -Charger -Passport Milk -Eggs');
    await drag(page, 'Eggs', -50, 0); await expectItems(page, 'Hotel Pack -Charger -Passport Milk Eggs');
  });
  test('holding on the circle works too', async ({ page }) => {
    const b = await page.locator('li[data-item=Hotel] .check').boundingBox();
    await touch('touchStart', [b.x + 9, b.y + 9]); await page.waitForTimeout(450); await touch('touchEnd');
    await expect(page.locator('#imenu')).toHaveClass(/open/);
    await expectItems(page, 'Pack -Charger -Passport Hotel Eggs Milk');
  });
  test('a quick swipe changes list instead', async ({ page }) => {
    await drag(page, 'Eggs', -250, 0, 0);
    await expect.poll(async () => (await saved(page)).current).toBe(1);
  });
  test('pinching in shows all lists, pinching out zooms', async ({ page }) => {
    const pinch = async (from, to) => {
      await touch('touchStart', [195 - from, 400], [195 + from, 400]);
      for (let i = 1; i <= 10; i++) { const d = from + (to - from) * i / 10; await touch('touchMove', [195 - d, 400], [195 + d, 400]); await page.waitForTimeout(16); }
      await touch('touchEnd'); await page.waitForTimeout(150);
    };
    await pinch(150, 50);
    await expect(page.locator('#overview')).toHaveClass(/open/);
    await page.locator('#ov-done').tap();
    await pinch(50, 120);
    await expect(page.locator('#overview')).not.toHaveClass(/open/);
    expect(await page.evaluate(() => visualViewport.scale)).toBeGreaterThan(1.2);
  });
});

test('item menu: insert, sub-item, edit, move, delete, undo', async ({ page }) => {
  await open(page, { Trip: 'Pack -Charger Hotel Eggs' });
  const menu = id => page.locator(`li[data-item=${id}]`).dispatchEvent('contextmenu');
  const pick = name => page.locator('#imenu').getByRole('button', { name, exact: true }).tap();
  await menu('Hotel'); await pick('Add item below');
  await page.keyboard.type('Flights'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expectItems(page, 'Pack -Charger Hotel Flights Eggs');
  await menu('Pack'); await pick('Add sub-item');
  await page.keyboard.type('Socks'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expectItems(page, 'Pack -Charger -Socks Hotel Flights Eggs');
  await menu('Eggs'); await pick('Edit');
  await page.keyboard.press('End'); await page.keyboard.type('x12'); await page.keyboard.press('Enter');
  await expectItems(page, 'Pack -Charger -Socks Hotel Flights Eggsx12');
  await menu('Pack'); await pick('Move down'); await pick('Move down');
  await expectItems(page, 'Hotel Flights Pack -Charger -Socks Eggsx12');
  await pick('Move up'); await pick('Cancel');
  await expectItems(page, 'Hotel Pack -Charger -Socks Flights Eggsx12');
  await menu('Hotel'); await expect(page.locator('[data-move=up]')).toHaveAttribute('aria-disabled', 'true'); await pick('Cancel');
  await menu('Pack'); await pick('Delete');
  await expectItems(page, 'Hotel Flights Eggsx12');
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expectItems(page, 'Hotel Pack -Charger -Socks Flights Eggsx12');
});

test('a new list left blank removes itself, a used one stays', async ({ page }) => {
  await open(page, { Trip: 'Pack', Ideas: 'One' });
  await goTo(page, 2); expect(await titles(page)).toEqual(['Trip', 'Ideas', '']);
  await goTo(page, 1); expect(await titles(page)).toEqual(['Trip', 'Ideas']);
  await goTo(page, 2); await page.locator('.page').nth(2).locator('.new').fill('half typed');
  await goTo(page, 1); expect((await saved(page)).lists[2].items[0].text).toBe('half typed');
});

test('delete a list from the overview, then undo', async ({ page }) => {
  await open(page, { Trip: 'Pack', Ideas: 'One' });
  await page.locator('#tabs-btn').tap();
  await page.getByRole('button', { name: 'Delete Trip' }).tap();
  expect(await titles(page)).toEqual(['Ideas']);
  await page.getByRole('button', { name: 'Undo' }).tap();
  expect(await titles(page)).toEqual(['Trip', 'Ideas']);
});

test('one spoken phrase adds several items', async ({ page }) => {
  await page.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() { setTimeout(() => { this.onresult({ results: [[{ transcript: window.phrase }]] }); this.onend(); }, 20); }
      stop() {}
    };
  });
  await open(page, { Shop: '' });
  for (const phrase of ['add eggs, milk, and bread', 'towels then soap']) {
    await page.evaluate(p => { window.phrase = p; }, phrase);
    await page.locator('.mic').first().tap(); await page.waitForTimeout(80);
  }
  await expectItems(page, 'Eggs Milk Bread Towels Soap');
});

test.describe('computer', () => {
  test.use({ viewport: { width: 1200, height: 800 }, hasTouch: false, isMobile: false });
  test('mouse: drag, click, right-click, arrows', async ({ page }) => {
    await open(page, { Trip: 'Pack Hotel Milk', Ideas: 'One' });
    const b = await page.locator('li[data-item=Milk]').boundingBox(), x = b.x + 200, y = b.y + b.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 60, { steps: 8 }); await page.mouse.up();
    await expectItems(page, 'Pack Milk Hotel');
    await page.getByText('Hotel').click(); await expectItems(page, 'Pack Milk Hotel✓');
    await page.getByText('Milk').click({ button: 'right' });
    await expect(page.locator('#imenu')).toHaveClass(/open/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await saved(page)).current).toBe(1);
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Previous list' }).click();
    await expect.poll(async () => (await saved(page)).current).toBe(0);
  });
});
