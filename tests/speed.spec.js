const { test, expect } = require('@playwright/test');
const fs = require('fs'), zlib = require('zlib');
const { open } = require('./helpers');

const LIMIT_KB = 38;            // compressed download to open the app when signed out

test(`the app downloads under ${LIMIT_KB} KB`, async ({ page }) => {
  const files = new Set();
  page.on('request', r => { const u = new URL(r.url()); if (/\/app\//.test(u.pathname)) files.add(u.pathname.replace(/\/$/, '/index.html')); });
  await page.goto('/app/'); await page.waitForTimeout(800);
  const kb = [...files].filter(f => /\.(html|js)$/.test(f)).reduce((n, f) => n + zlib.gzipSync(fs.readFileSync(__dirname + '/..' + f)).length, 0) / 1024;
  console.log(`    ${kb.toFixed(1)} KB: ${[...files].join(' ')}`);
  expect([...files].filter(f => f.includes('vendor'))).toEqual([]);
  expect(kb).toBeLessThan(LIMIT_KB);
});

test('adding to a 2,000-item list feels instant on a slow phone', async ({ page }) => {
  await open(page, { Big: Array.from({ length: 2000 }, (_, i) => 'n' + i).join(' ') });
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const ms = await page.evaluate(() => {
    const t = [];
    for (let i = 0; i < 5; i++) {
      const n = document.querySelector('.new'); n.focus(); n.value = 'x' + i;
      const a = performance.now();
      n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); document.body.offsetHeight;
      t.push(performance.now() - a);
    }
    return t.sort((a, b) => a - b)[2];
  });
  console.log(`    ${ms.toFixed(1)} ms`);
  expect(ms).toBeLessThan(100);
});
