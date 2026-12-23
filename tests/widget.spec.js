const { test, expect } = require('@playwright/test');
const vm = require('vm'), fs = require('fs');

const LISTS = [
  { id: 'a', title: 'Groceries', items: [{ text: 'Eggs' }, { text: 'Milk', done: true }, { text: 'Bread' }, { text: 'Oat', sub: true }] },
  { id: 'b', title: 'Ideas', items: [{ text: 'Widget' }] },
];
const widgetLists = token => token === 'secret' ? LISTS : [];
const script = fs.readFileSync(__dirname + '/../app/widget.js', 'utf8').replace(/'(__[A-Z_]+__)'/g, (m, k) => JSON.stringify(
  { __SUPABASE_URL__: 'https://x.supabase.co', __KEY__: 'k', __TOKEN__: 'secret', __LIST__: 'Groceries', __APP_URL__: 'https://example.com/app/' }[k]));

// minimal stand-in for Scriptable's API, enough to run the widget script and see what it draws
function runWidget(code, { family, param = null, offline = false, cache }) {
  const drawn = [];
  const text = t => { const o = { t, centerAlignText() {} }; drawn.push(o); return o; };
  const ctx = {
    console, JSON, Date, Array, String, Error, Math,
    args: { widgetParameter: param },
    config: { widgetFamily: family, runsInWidget: true },
    Request: class { async loadJSON() { if (offline) throw new Error('The Internet connection appears to be offline.');
      if (!this.url.endsWith('/rest/v1/rpc/widget_lists') || this.method !== 'POST' || !this.headers.apikey) throw new Error('bad request');
      return widgetLists(JSON.parse(this.body).p_token); } constructor(u) { this.url = u; } },
    FileManager: { local: () => ({ cacheDirectory: () => '/c', joinPath: (a, b) => a + '/' + b,
      writeString: (p, s) => cache.set(p, s), readString: p => cache.get(p), fileExists: p => cache.has(p) }) },
    ListWidget: class { addText(t) { return text(t); } addSpacer() {} setPadding() {} },
    Color: Object.assign(class { constructor(h) { this.h = h; } }, { dynamic: (a) => a, white: () => 'w', black: () => 'b' }),
    Font: { systemFont: () => 'f', boldSystemFont: () => 'B' },
    Script: { setWidget(w) { ctx.__w = w; }, complete() {} },
  };
  return vm.runInNewContext(`(async () => {${code}\n})()`, ctx).then(() => ({ lines: drawn.map(d => d.t), url: ctx.__w && ctx.__w.url }));
}

const run = async o => (await runWidget(script, { family: 'accessoryRectangular', cache: new Map(), ...o })).lines.join(' | ');

test('shows what’s left on the list', async () => {
  const text = await run({});
  expect(text).toContain('Groceries'); expect(text).toContain('Eggs'); expect(text).not.toContain('Milk');
});
test('the Parameter picks another list', async () => { expect(await run({ param: 'ideas' })).toContain('Widget'); });
test('every size draws something', async () => {
  for (const family of ['accessoryRectangular', 'accessoryInline', 'accessoryCircular', 'small', 'medium']) expect(await run({ family })).toContain('Groceries');
});
test('offline it shows the last copy', async () => {
  const cache = new Map(); await run({ cache });
  expect(await run({ cache, offline: true })).toContain('Eggs');
  expect(await run({ offline: true })).toContain('can’t load');
});
