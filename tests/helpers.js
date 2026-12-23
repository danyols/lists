const { expect } = require('@playwright/test');
const fs = require('fs');
const { PGlite } = require('@electric-sql/pglite');

// "Pack / - Charger / Hotel✓" style shorthand for a list's items.
const show = items => items.map(i => (i.sub ? '-' : '') + i.text + (i.done ? '✓' : '')).join(' ');
const parse = s => s.split(' ').filter(Boolean).map(t => ({
  id: t.replace(/[-✓]/g, ''), text: t.replace(/[-✓]/g, ''), done: t.endsWith('✓'), ...(t[0] === '-' ? { sub: true } : {}),
}));
const lists = obj => ({ current: 0, dirty: {}, tombs: {}, lists: Object.entries(obj).map(([title, s], i) =>
  ({ id: title.replace(/\W/g, '') + i, title, pos: i, updatedAt: 1, items: parse(s) })) });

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
// The database is a real Postgres (PGlite) running supabase/schema.sql, so the access rules are tested too.
const CONFIG = "window.LISTS_CONFIG={supabaseUrl:'https://x.supabase.co',supabaseAnonKey:'k',goneAfter:300}";
const SCHEMA = fs.readFileSync(__dirname + '/../supabase/schema.sql', 'utf8');
async function database(...scripts) {
  const db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create schema auth;
    grant usage on schema public, auth to anon, authenticated;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create publication supabase_realtime;`);
  for (const s of scripts.length ? scripts : [SCHEMA]) await db.exec(s);
  // Runs one statement the way the API does: as a signed-in person, or as a visitor.
  const as = async (uid, sql, args = []) => {
    try {
      return await db.transaction(async tx => {
        if (uid) await tx.query('insert into auth.users values ($1) on conflict do nothing', [uid]);
        await tx.query("select set_config('test.uid', $1, true)", [uid || '']);
        await tx.exec('set local role ' + (uid ? 'authenticated' : 'anon'));
        return { data: (await tx.query(sql, args)).rows, error: null };
      });
    } catch (e) { return { data: null, error: { code: e.code, message: e.message } }; }
  };
  return { db, as };
}
const userId = email => { const h = [...email].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1e12, 7); return '00000000-0000-4000-8000-' + String(h).padStart(12, '0'); };
const JSONB = ['items', 'meta'];
// supabase-js calls, turned into SQL
function toSQL({ table, op, cols, row, eq }) {
  const args = [], val = (k, v) => { args.push(JSONB.includes(k) ? JSON.stringify(v) : v); return `$${args.length}` + (JSONB.includes(k) ? '::jsonb' : ''); };
  const where = () => eq.length ? ' where ' + eq.map(([k, v]) => `${k} = ${val(k, v)}`).join(' and ') : '';
  const back = cols ? ` returning ${cols}` : '';
  if (op === 'select') return [`select ${cols} from public.${table}${where()}`, args];
  if (op === 'delete') return [`delete from public.${table}${where()}${back}`, args];
  if (op === 'insert') return [`insert into public.${table} (${Object.keys(row)}) values (${Object.entries(row).map(([k, v]) => val(k, v))})${back}`, args];
  return [`update public.${table} set ${Object.entries(row).map(([k, v]) => `${k} = ${val(k, v)}`)}${where()}${back}`, args];
}
const FAKE = `(() => {
  const KEY = 'lists.auth', sess = () => JSON.parse(localStorage.getItem(KEY) || 'null');
  let cb = () => {};
  const from = table => {
    const q = { table, op: 'select', cols: '', eq: [] };
    const b = {
      select(c) { q.cols = c; return b; }, insert(r) { q.op = 'insert'; q.row = r; return b; }, update(r) { q.op = 'update'; q.row = r; return b; },
      delete() { q.op = 'delete'; return b; }, eq(k, v) { q.eq.push([k, v]); return b; },
      then(ok, no) { return window.__db(sess() && sess().user.id, q).then(ok, no); },
    };
    return b;
  };
  window.supabase = { createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: sess() } }),
      onAuthStateChange: f => { cb = f; },
      signInWithOtp: async () => ({ error: null }),
      verifyOtp: async ({ email, token, token_hash }) => {
        if (token_hash ? token_hash !== 'goodhash' : token !== '123456') return { error: { message: 'Token has expired or is invalid' } };
        email = email || 'dan@example.com';
        const s = { user: { id: await window.__uid(email), email } };
        localStorage.setItem(KEY, JSON.stringify(s)); cb('SIGNED_IN', s);
        return { data: { session: s, user: s.user }, error: null };
      },
      signOut: async () => { localStorage.removeItem(KEY); cb('SIGNED_OUT', null); return { error: null }; },
    },
    from,
    channel() { const c = { on: () => c, subscribe: () => c }; return c; }, removeChannel() {},
  }) };
})();`;
function cloud(browser, ...scripts) {
  const ready = database(...scripts);
  return {
    ready,
    rows: async () => (await (await ready).db.query('select title from public.lists where not deleted order by title')).rows.map(r => r.title),
    async device(data, { hash = '' } = {}) {
      const { as } = await ready;
      const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] }), page = await context.newPage();
      page.libLoads = 0;
      await context.exposeBinding('__uid', (_s, email) => userId(email));
      await context.exposeBinding('__db', (_s, uid, q) => as(uid, ...toSQL(q)));
      await page.route('**/vendor/*.js', r => { if (r.request().resourceType() === 'script') page.libLoads++; return r.fulfill({ contentType: 'text/javascript', body: FAKE }); });
      await page.route('https://x.supabase.co/rest/v1/rpc/*', async r => {
        const name = r.request().url().split('/').pop(), body = r.request().postDataJSON(), keys = Object.keys(body);
        const { data, error } = await as(null, `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}` + (/items|meta/.test(k) ? '::jsonb' : ''))}) as r`, keys.map(k => /items|meta/.test(k) ? JSON.stringify(body[k]) : body[k]));
        const headers = { 'access-control-allow-origin': '*' };
        return error ? r.fulfill({ status: 404, headers, json: error }) : r.fulfill({ headers, json: data[0].r });
      });
      await open(page, data, { config: CONFIG, hash });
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

module.exports = { database, userId, SCHEMA, open, saved, titles, expectItems, goTo, cloud, signIn, resync, CONFIG, FAKE, lists, show };
