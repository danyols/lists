const { test, expect } = require('@playwright/test');
const M = require('../app/merge.js');

const copy = l => JSON.parse(JSON.stringify(l));
const row = l => ({ ...copy(l), updated_at: l.updatedAt });
const show = l => l.items.map(i => (i.sub ? '-' : '') + i.text + (i.done ? '✓' : '')).join(' ');
const make = s => M.stamp({ id: 'l', title: 'T', updatedAt: 1, items: s.split(' ').filter(Boolean).map(t => ({ id: t.replace(/\W/g, ''), text: t.replace(/\W/g, ''), done: false, ...(t[0] === '-' ? { sub: true } : {}) })) });
const fork = l => M.track(copy(l));
const edit = (l, f) => { f(l.items, l); l.updatedAt = Math.max(Date.now(), l.updatedAt + 1); return M.stamp(l); };
const at = (l, id) => l.items.findIndex(i => i.id === id);
const both = (a, b) => { const x = fork(a), y = fork(b); M.absorb(x, row(b)); M.absorb(y, row(a)); expect(show(x)).toBe(show(y)); return show(x); };
const add = (id, sub) => ({ id, text: id, done: false, ...(sub ? { sub: true } : {}) });

test('changes to different items are all kept', () => {
  const base = make('Eggs Bread Hotel'), a = fork(base), b = fork(base);
  edit(a, i => i.push(add('Milk'))); edit(b, i => { i[0].done = true; i[1].text = 'Rye'; });
  expect(both(a, b)).toBe('Eggs✓ Rye Hotel Milk');
});
test('different parts of the same item are all kept', () => {
  const base = make('Eggs Bread'), a = fork(base), b = fork(base);
  edit(a, i => { i[0].text = 'Eggsx12'; }); edit(b, i => { i[0].done = true; i.reverse(); });
  expect(both(a, b)).toBe('Bread Eggsx12✓');
});
test('a deleted item stays deleted, even if it was checked off elsewhere', () => {
  const base = make('Eggs Bread'), a = fork(base), b = fork(base);
  edit(a, i => i.shift()); edit(b, i => { i[0].done = true; });
  expect(both(a, b)).toBe('Bread');
});
test('undoing a delete brings the item back for everyone', () => {
  const a = make('Eggs Bread'), b = fork(a), item = a.items[0];
  edit(a, i => i.shift()); M.absorb(b, row(a)); expect(show(b)).toBe('Bread');
  edit(a, i => i.unshift(item)); expect(both(a, b)).toBe('Eggs Bread');
});
test('sub-items follow their parent when someone else moves it', () => {
  const base = make('Pack -Charger Hotel Food'), a = fork(base), b = fork(base);
  edit(a, i => i.push(...i.splice(0, 2))); edit(b, i => i.splice(2, 0, add('Socks', true)));
  expect(both(a, b)).toBe('Hotel Food Pack -Charger -Socks');
});
test('a sub-item added to an item someone else deleted is kept, in its place', () => {
  const base = make('Hotel Pack Food'), a = fork(base), b = fork(base);
  edit(a, i => i.splice(1, 1)); edit(b, i => i.splice(2, 0, add('Socks', true)));
  expect(both(a, b)).toBe('Hotel Socks Food');
});
test('putting two items under each other doesn’t lose either', () => {
  const base = make('X A B'), a = fork(base), b = fork(base);
  edit(a, i => { i[2].sub = true; }); edit(b, i => { i.push(i.splice(1, 1)[0]); i[2].sub = true; });
  expect(both(a, b).replace(/-/g, '').split(' ').sort().join('')).toBe('ABX');
});
test('moving one item marks only that item as moved', () => {
  const l = make('A B C D E'), was = copy(l);
  edit(l, i => i.push(i.shift()));
  expect(l.items.filter(i => i.c[3] !== was.items.find(x => x.id === i.id).c[3]).map(i => i.id)).toEqual(['A']);
});
test('hundreds of inserts in the same spot keep their order', () => {
  const l = make('A Z');
  for (let n = 0; n < 300; n++) edit(l, i => i.splice(1, 0, add('n' + n)));
  const want = show(l), again = fork(l);
  M.absorb(again, row(l)); expect(show(again)).toBe(want);
  expect(M.fromRow(row(l)).items.map(i => i.id)).toEqual(l.items.map(i => i.id));
});
test('turning a list into a note reaches everyone, alongside other edits', () => {
  const base = make('Eggs Bread'), a = fork(base), b = fork(base);
  edit(a, (i, l) => { l.note = true; }); edit(b, i => i.push(add('Milk')));
  expect(both(a, b)).toBe('Eggs Bread Milk');
  M.absorb(b, row(a)); expect(b.note).toBe(true); expect(M.fromRow(row(b)).note).toBe(true);
  edit(b, (i, l) => { delete l.note; }); M.absorb(a, row(b)); expect(a.note).toBeUndefined();
});
test('hostile data is dropped', () => {
  const l = M.fromRow({ id: 'l', title: { x: 1 }, updated_at: 5, meta: { v: 1, title: 'x', gone: { __proto__: [1], 'a b': [9, 9], ok: 'no' } }, items: [
    null, 5, { id: '"><img src=x>', text: 'bad' }, { id: 'a', text: 7 }, { id: 'b', text: 'fine', done: 'yes', c: ['x', NaN, -1, 1e99], o: 'z', p: 'b' }, { id: 'b', text: 'twice' }] });
  expect(l.items).toEqual([{ id: 'b', text: 'fine', done: false, o: 0, c: [0, 0, 0, 0] }]);
  expect(l.title).toBe(''); expect(l.meta.gone).toEqual({});
});

test('changes made in the same millisecond come out the same on every device', () => {
  const base = make('Eggs Bread'), a = fork(base), b = fork(base), real = Date.now, t = real() + 1000;
  Date.now = () => t;
  try { edit(a, i => { i[0].text = 'Ale'; }); edit(b, i => { i[0].text = 'Zest'; i.reverse(); }); edit(a, i => i.reverse()); } finally { Date.now = real; }
  for (const x of [a, b]) x.updatedAt = t;
  both(a, b); both(b, a);
});

// Four devices make thousands of random edits, mostly offline, syncing in random order.
test('random edits always end up the same everywhere, and nothing goes missing', () => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  for (let round = 0; round < 60; round++) {
    const base = make('A B -C D E'), devs = [0, 1, 2, 3].map(() => fork(base)), deleted = new Set(), added = new Set(base.items.map(i => i.id));
    let n = 0;
    for (let step = 0; step < 60; step++) {
      const l = devs[rnd(4)];
      if (rnd(4) === 0) { M.absorb(l, row(devs[rnd(4)])); continue; }
      edit(l, (i, list) => {
        const k = rnd(i.length || 1), kind = rnd(6);
        if (kind === 0 || !i.length) { const id = `r${round}n${n++}`; added.add(id); i.splice(rnd(i.length + 1), 0, add(id, rnd(2))); }
        else if (kind === 1) i[k].done = !i[k].done;
        else if (kind === 2) i[k].text += 'x';
        else if (kind === 3) i.splice(rnd(i.length), 0, i.splice(k, 1)[0]);
        else if (kind === 4) { if (i[k].sub) delete i[k].sub; else i[k].sub = true; }
        else if (rnd(2)) deleted.add(i.splice(k, 1)[0].id); else list.title += 'y';
      });
      expect(new Set(l.items.map(i => i.id)).size).toBe(l.items.length);
    }
    const order = rnd(2) ? [0, 1, 2, 3] : [3, 1, 0, 2];
    for (let k = 0; k < 2; k++) for (const a of order) for (const b of order) if (a !== b) M.absorb(devs[a], row(devs[b]));
    const want = devs[0].title + show(devs[0]);
    for (const d of devs) {
      expect(d.title + show(d)).toBe(want);
      expect(M.absorb(d, row(devs[0]))).toEqual({ changed: false, push: false });     // settled: nothing left to send
      expect(show(M.fromRow(row(d)))).toBe(show(d));
      if (d.items[0]) expect(d.items[0].sub).toBeUndefined();
    }
    for (const id of added) if (!deleted.has(id)) expect(at(devs[0], id)).toBeGreaterThan(-1);
  }
});
