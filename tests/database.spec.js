const { test, expect } = require('@playwright/test');
const { database, userId, SCHEMA } = require('./helpers');
const { OLD_SCHEMA } = require('./old-schema');

const dan = userId('dan'), sam = userId('sam'), T = 'x'.repeat(24);
const addList = (as, who, id, at = 100) => as(who, 'insert into public.lists (user_id, id, title, items, updated_at) values ($1, $2, $3, $4, $5)', [who, id, 'T-' + id, '[]', at]);
const read = async (as, token, rev = null, who = null) => (await as(who, 'select public.shared_list($1, $2) as r', [token, rev])).data[0].r;
const save = (as, token, rev, title = 'New', items = '[]') => as(null, "select public.save_shared_list($1, $2, $3, $4::jsonb, '{\"v\":1}') as r", [token, rev, title, items]);

test('schema.sql upgrades an existing database, keeps the lists, and can be run twice', async () => {
  const { db, as } = await database(OLD_SCHEMA);
  await addList(as, dan, 'a');
  await db.exec(SCHEMA); await db.exec(SCHEMA);
  const { data } = await as(dan, 'select id, title, meta from public.lists');
  expect(data).toEqual([{ id: 'a', title: 'T-a', meta: {} }]);
});

test('people only reach their own lists and links', async () => {
  const { as } = await database();
  await addList(as, dan, 'a');
  expect((await as(dan, 'insert into public.share_links (token, list_id) values ($1, $2)', [T, 'a'])).error).toBeNull();
  for (const t of ['lists', 'share_links', 'widget_tokens']) {
    expect((await as(sam, `select * from public.${t}`)).data).toEqual([]);
    expect((await as(null, `select * from public.${t}`)).error.code).toBe('42501');          // visitors: not at all
  }
  expect((await as(sam, "update public.lists set title = 'hacked' returning id")).data).toEqual([]);
  expect((await as(sam, 'delete from public.share_links returning token')).data).toEqual([]);
  // Sam can't make a link to Dan's list, in Dan's name or Sam's own
  expect((await as(sam, 'insert into public.share_links (token, user_id, list_id) values ($1, $2, $3)', ['y'.repeat(24), dan, 'a'])).error.code).toBe('42501');
  expect((await as(sam, 'insert into public.share_links (token, list_id) values ($1, $2)', ['y'.repeat(24), 'a'])).error.code).toBe('23503');
  expect((await as(dan, 'insert into public.share_links (token, list_id) values ($1, $2)', ['short', 'a'])).error).not.toBeNull();
});

test('a link opens exactly one list, and stops when it’s turned off or the list is deleted', async () => {
  const { as } = await database();
  await addList(as, dan, 'a'); await addList(as, dan, 'b');
  await as(dan, 'insert into public.share_links (token, list_id) values ($1, $2)', [T, 'a']);
  expect(await read(as, T)).toEqual({ id: 'a', title: 'T-a', items: [], meta: {}, updated_at: 100 });     // and not whose it is
  expect(await read(as, T, 100)).toEqual({ same: true });
  expect(await read(as, 'z'.repeat(24))).toEqual({ gone: true });
  const { data } = await save(as, T, 100);
  expect(data[0].r.updated_at).toBeGreaterThan(100);
  expect((await as(dan, 'select title from public.lists order by id')).data).toEqual([{ title: 'New' }, { title: 'T-b' }]);
  await as(dan, 'update public.lists set deleted = true where id = $1', ['a']);
  expect(await read(as, T)).toEqual({ gone: true });
  await as(dan, 'update public.lists set deleted = false where id = $1', ['a']);
  await as(dan, 'delete from public.share_links');
  expect(await read(as, T)).toEqual({ gone: true });
  expect((await save(as, T, 100)).data[0].r).toEqual({ gone: true });
});

test('saving over a version you haven’t seen is refused, and so is junk', async () => {
  const { as } = await database();
  await addList(as, dan, 'a');
  await as(dan, 'insert into public.share_links (token, list_id) values ($1, $2)', [T, 'a']);
  expect((await save(as, T, 99)).data[0].r).toEqual({ conflict: true });
  expect((await save(as, T, null)).data[0].r).toEqual({ conflict: true });
  expect((await save(as, T, 100, 'x'.repeat(1001))).error).not.toBeNull();
  expect((await save(as, T, 100, 'x', '{}')).error).not.toBeNull();
  expect((await save(as, T, 100, 'x', JSON.stringify(['x'.repeat(1000001)]))).error).not.toBeNull();
  expect((await read(as, T)).title).toBe('T-a');
});

test('a widget link reads one person’s lists and nothing else', async () => {
  const { as } = await database();
  await addList(as, dan, 'a'); await addList(as, sam, 'b');
  await as(dan, 'insert into public.widget_tokens (token) values ($1)', ['w'.repeat(40)]);
  const get = async t => (await as(null, 'select public.widget_lists($1) as r', [t])).data[0].r;
  expect((await get('w'.repeat(40))).map(l => l.id)).toEqual(['a']);
  expect(await get('v'.repeat(40))).toEqual([]);
});
