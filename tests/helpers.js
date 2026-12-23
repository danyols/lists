const { expect } = require('@playwright/test');

// "Pack / - Charger / Hotel✓" style shorthand for a list's items.
const show = items => items.map(i => (i.sub ? '-' : '') + i.text + (i.done ? '✓' : '')).join(' ');
const parse = s => s.split(' ').filter(Boolean).map(t => ({
  id: t.replace(/[-✓]/g, ''), text: t.replace(/[-✓]/g, ''), done: t.endsWith('✓'), ...(t[0] === '-' ? { sub: true } : {}),
}));
const lists = obj => ({ current: 0, dirty: {}, tombs: {}, lists: Object.entries(obj).map(([title, s], i) =>
  ({ id: 'l' + i, title, pos: i, updatedAt: 1, items: parse(s) })) });

const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('lists.v1')));
const titles = async page => (await saved(page)).lists.map(l => l.title);

// Opens the app with these lists already on the device, e.g. { Trip: 'Pack -Charger Hotel' }.
async function open(page, data, { config = 'window.LISTS_CONFIG={}', hash = '' } = {}) {
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript', body: config }));
  if (data) await page.addInitScript(d => { if (!localStorage.getItem('lists.v1')) localStorage.setItem('lists.v1', d); }, JSON.stringify(lists(data)));
  await page.goto('/app/' + hash);
  await page.waitForSelector('.page .title');
}
// What's saved and what's on screen must both match.
async function expectItems(page, want, n = 0) {
  await expect.poll(async () => show((await saved(page)).lists[n].items)).toBe(want);
  const seen = await page.locator('.page').nth(n).locator('li[data-item]').evaluateAll(els => els.map(li =>
    (li.classList.contains('sub') ? '-' : '') + li.querySelector('.text').textContent +
    (li.querySelector('.check').getAttribute('aria-checked') === 'true' ? '✓' : '')).join(' '));
  expect(seen).toBe(want);
}
const goTo = async (page, i) => {
  await page.evaluate(i => { const p = document.querySelector('#pager'); p.scrollTo({ left: i * p.clientWidth, behavior: 'instant' }); }, i);
  await page.waitForTimeout(350);
};

/* ---- a stand-in for Supabase, shared by every device in a test ---- */
const CONFIG = "window.LISTS_CONFIG={supabaseUrl:'https://x.supabase.co',supabaseAnonKey:'k'}";
const FAKE = `(() => {
  const KEY = 'lists.auth', sess = () => JSON.parse(localStorage.getItem(KEY) || 'null'), uid = () => sess() && sess().user.id;
  let cb = () => {};
  window.supabase = { createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: sess() } }),
      onAuthStateChange: f => { cb = f; },
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: async ({ email, token, token_hash }) => {
        if (token_hash ? token_hash !== 'goodhash' : token !== '123456') return { error: { message: 'Token has expired or is invalid' } };
        email = email || 'dan@example.com';
        const s = { user: { id: 'u:' + email, email } };
        localStorage.setItem(KEY, JSON.stringify(s)); cb('SIGNED_IN', s);
        return { data: { session: s, user: s.user }, error: null };
      },
      signOut: async () => { localStorage.removeItem(KEY); cb('SIGNED_OUT', null); return { error: null }; },
    },
    from: () => ({
      select: async () => ({ data: await window.__db('select', uid()), error: null }),
      upsert: async rows => ({ error: await window.__db('upsert', uid(), rows) }),
    }),
    channel() { const c = { on: () => c, subscribe: () => c }; return c; }, removeChannel() {},
  }) };
})();`;
function cloud(browser) {
  const DB = new Map();
  return {
    rows: () => [...DB.values()].filter(r => !r.deleted).map(r => r.title).sort(),
    async device(data) {
      const context = await browser.newContext(), page = await context.newPage();
      page.libLoads = 0;
      await context.exposeBinding('__db', (_s, op, uid, rows) => {
        if (!uid) return op === 'select' ? [] : { message: 'not signed in' };
        if (op === 'select') return [...DB.values()].filter(r => r.user_id === uid);
        for (const r of rows) { if (r.user_id !== uid) return { message: 'row level security' }; DB.set(uid + r.id, r); }
        return null;
      });
      await page.route('**/vendor/*.js', r => { if (r.request().resourceType() === 'script') page.libLoads++; return r.fulfill({ contentType: 'text/javascript', body: FAKE }); });
      await open(page, data, { config: CONFIG });
      return page;
    },
  };
}
async function signIn(page, code = '123456', email = 'dan@example.com') {
  await page.locator('.page:not([inert]) .acct-top').tap();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send email' }).tap();
  await page.getByLabel('Code or sign-in link').fill(code);
  await page.locator('#acct').getByRole('button', { name: 'Sign in' }).tap();
}
const resync = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

module.exports = { open, saved, titles, expectItems, goTo, cloud, signIn, resync, CONFIG, FAKE, lists, show };
