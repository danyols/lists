// Merging a list that was changed in two places, item by item, so nobody's edit is lost.
//
// Each part of an item has its own time of last change, and the later change to that part wins:
//   item.c = [added, text, done, place]
// "Place" is which item it sits under (p, for sub-items) and a number for its order there (o).
// Moving one item only changes that item's number, so it can't undo other people's moves.
// Deleted items leave a marker in list.meta.gone, so an old copy can't bring them back.
// Merging gives the same answer in any order, any number of times.
//
// A note is a list whose items are its lines of text (list.note, kept in meta.kind as [time, is a note]).
//
// The app doesn't have to know any of this: it changes title, items, text, done and sub as it
// likes, then calls stamp(list), which compares with the last known copy and records what changed.
(function (root) {
  const KEEP_GONE = 180 * 864e5;                    // forget deletions after 180 days
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const last = new WeakMap();                       // list -> copy as of the last stamp or merge

  /* ---- order ---- */
  // Works out where every item goes. Returns the items in order, and each one's { under, key }.
  function layout(items, gone) {
    const byId = new Map(items.map(i => [i.id, i])), where = new Map();
    // Two people can each put one item under the other. The one with the lowest id becomes top-level.
    const top = new Set();
    for (const i of items) {
      const seen = [i.id];
      let at = i.p;
      while (at && byId.has(at) && !seen.includes(at)) { seen.push(at); at = byId.get(at).p; }
      if (at === i.id && seen.every(x => x >= i.id)) top.add(i.id);
    }
    const place = i => {
      if (where.has(i.id)) return where.get(i.id);
      let w;
      const up = i.p && !top.has(i.id) ? byId.get(i.p) : null;
      if (up) {
        const u = place(up);                        // if the parent became a sub-item itself, sit right after it
        w = u.under ? { under: u.under, key: [u.key[0], 1, i.o, i.id] } : { under: up.id, key: [i.o, 0, 0, i.id] };
      } else if (i.p && !top.has(i.id) && own(gone, i.p)) w = { under: null, key: [gone[i.p][1], 1, i.o, i.id] };   // where its parent was
      else w = { under: null, key: [i.o, 0, 0, i.id] };
      where.set(i.id, w);
      return w;
    };
    const kids = new Map(), tops = [];
    for (const i of items) {
      const { under } = place(i);
      if (!under) tops.push(i);
      else if (kids.has(under)) kids.get(under).push(i); else kids.set(under, [i]);
    }
    const sort = a => a.sort((x, y) => order(where.get(x.id).key, where.get(y.id).key));
    const out = [];
    for (const t of sort(tops)) out.push(t, ...sort(kids.get(t.id) || []));
    for (const i of out) if (where.get(i.id).under) i.sub = true; else delete i.sub;
    return { items: out, where };
  }
  function order(a, b) {
    for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return 0;
  }
  // The most items that are already in the right order, so as few as possible need to move.
  function inOrder(group) {
    const ends = [], prev = new Map();
    for (const g of group) {
      if (!g.key) continue;
      let lo = 0, hi = ends.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (order(ends[m].key, g.key) < 0) lo = m + 1; else hi = m; }
      prev.set(g, ends[lo - 1]); ends[lo] = g;
    }
    const keep = new Set();
    for (let g = ends[ends.length - 1]; g; g = prev.get(g)) keep.add(g);
    return keep;
  }

  /* ---- recording changes ---- */
  function remember(l) {
    const { where } = layout(l.items.slice(), l.meta.gone);
    last.set(l, { title: l.title, note: !!l.note, items: new Map(l.items.map(i => [i.id, { text: i.text, done: !!i.done, c: i.c, o: i.o, p: i.p, ...where.get(i.id) }])) });
    return l;
  }
  // Lists from before merging existed: number the items. Every device gets the same numbers.
  function track(l) {
    if (!l.meta || !l.meta.gone) {
      l.meta = { v: 1, title: 0, gone: {} };
      let up = null; const n = {};
      for (const i of l.items) {
        if (i.sub && !up) delete i.sub;
        if (i.sub) i.p = up; else { delete i.p; up = i.id; }
        const k = i.p || ''; i.o = n[k] = (n[k] || 0) + 1;
        i.c = [0, 0, 0, 0];
      }
    }
    return remember(l);
  }
  const kind = meta => meta.kind || [0, false];
  const newest = l => l.items.reduce((m, i) => i.c ? Math.max(m, ...i.c) : m,
    Object.values(l.meta.gone).reduce((m, g) => Math.max(m, g[0]), Math.max(l.meta.title, kind(l.meta)[0])));

  function stamp(l) {
    const old = last.get(l) || { title: null, note: false, items: new Map() };
    if (!l.meta || !l.meta.gone) l.meta = { v: 1, title: 0, gone: {} };
    const t = Math.max(Date.now(), newest(l) + 1);     // always later than anything seen, even if a clock is off
    if (l.title !== old.title) l.meta.title = t;
    if (!!l.note !== old.note) l.meta.kind = [t, !!l.note];
    let up = null;
    const groups = new Map(), here = new Set();
    for (const i of l.items) {
      if (i.sub && !up) delete i.sub;
      if (!i.sub) up = i.id;
      const under = i.sub ? up : null, was = old.items.get(i.id);
      here.add(i.id);
      let key = null;
      if (!was) i.c = [t, t, t, t];
      else {
        i.c = was.c.slice(); i.o = was.o; if (was.p) i.p = was.p; else delete i.p;
        if (i.text !== was.text) i.c[0] = i.c[1] = t;  // rewriting an item also brings it back if someone deleted it
        if (!!i.done !== was.done) i.c[2] = t;
        if (under === was.under) key = was.key;
      }
      if (!groups.has(under)) groups.set(under, []);
      groups.get(under).push({ i, key });
    }
    for (const [under, group] of groups) {
      const keep = inOrder(group);
      const put = (g, o) => { g.i.o = o; if (under) g.i.p = under; else delete g.i.p; g.i.c[3] = t; };
      let crowded = false;
      for (const g of keep) g.at = g.key[0];
      for (let a = 0; a < group.length;) {
        if (keep.has(group[a])) { a++; continue; }
        let b = a; while (b < group.length && !keep.has(group[b])) b++;
        const lo = a ? group[a - 1].at : null, hi = b < group.length ? group[b].key[0] : null, n = b - a;
        for (let k = 0; k < n; k++) {
          const r = Math.random() / 2;                 // so two people adding at once rarely pick the same number
          const o = lo == null && hi == null ? k + 1 : hi == null ? lo + k + 1 + r : lo == null ? hi - n + k - r : lo + (hi - lo) * (k + 0.25 + r) / (n + 1);
          const before = k ? group[a + k - 1].at : lo;
          if ((before != null && o <= before) || (hi != null && o >= hi)) crowded = true;
          put(group[a + k], o); group[a + k].at = o;
        }
        a = b;
      }
      if (crowded) group.forEach((g, k) => put(g, k + 1));      // no room left between two items: number them all again
    }
    for (const [id, was] of old.items) if (!here.has(id)) l.meta.gone[id] = [t, was.key[0]];
    for (const id of Object.keys(l.meta.gone)) if (here.has(id) || l.meta.gone[id][0] < Date.now() - KEEP_GONE) delete l.meta.gone[id];
    return remember(l);
  }

  /* ---- merging ---- */
  // Anything from the server may have been written by someone else, so only accept what we expect.
  const okId = x => typeof x === 'string' && /^[A-Za-z0-9]{1,40}$/.test(x);
  const num = x => typeof x === 'number' && isFinite(x) ? x : 0;
  const time = x => { const n = num(x); return n > 0 && n < 8e15 ? n : 0; };
  function clean(row) {
    const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
    const gone = {}, seen = new Set(), items = [];
    if (meta.gone && typeof meta.gone === 'object') for (const [id, g] of Object.entries(meta.gone)) if (okId(id) && Array.isArray(g)) gone[id] = [time(g[0]), num(g[1])];
    let up = null; const n = {};
    for (const i of Array.isArray(row.items) ? row.items : []) {
      if (!i || typeof i !== 'object' || !okId(i.id) || seen.has(i.id) || typeof i.text !== 'string') continue;
      seen.add(i.id);
      const it = { id: i.id, text: i.text.slice(0, 200000), done: i.done === true };
      const p = Array.isArray(i.c) ? i.p : i.sub ? up : null;
      if (okId(p) && p !== i.id) it.p = p;
      const k = it.p || '';
      it.o = n[k] = Array.isArray(i.c) ? num(i.o) : (n[k] || 0) + 1;
      it.c = [0, 1, 2, 3].map(x => time(Array.isArray(i.c) ? i.c[x] : 0));
      if (!i.sub) up = i.id;
      items.push(it);
    }
    return { id: row.id, title: typeof row.title === 'string' ? row.title.slice(0, 1000) : '', items,
      meta: { v: 1, title: time(meta.title), gone, ...(Array.isArray(meta.kind) ? { kind: [time(meta.kind[0]), meta.kind[1] === true] } : {}) } };
  }
  function combine(a, b) {
    // If both changed the same thing in the same millisecond, the larger value wins. It doesn't matter
    // which one that is, only that every device picks the same one.
    const pick = (x, y, tx, ty, rank = v => v) => (tx === ty ? rank(y) > rank(x) : ty > tx) ? y : x;
    const gone = {};
    for (const g of [a.meta.gone, b.meta.gone]) for (const id of Object.keys(g)) if (!own(gone, id) || g[id][0] > gone[id][0] || (g[id][0] === gone[id][0] && g[id][1] > gone[id][1])) gone[id] = g[id];
    const left = new Map(a.items.map(i => [i.id, i])), items = [];
    const all = new Map(b.items.map(i => [i.id, i])); for (const i of a.items) if (!all.has(i.id)) all.set(i.id, null);
    for (const [id, y] of all) {
      const x = left.get(id);
      let i;
      if (x && y) {
        const from = pick(x, y, x.c[3], y.c[3], v => JSON.stringify([v.p || '', v.o]));
        i = { id, text: pick(x.text, y.text, x.c[1], y.c[1]), done: pick(!!x.done, !!y.done, x.c[2], y.c[2]), o: from.o, ...(from.p ? { p: from.p } : {}), c: x.c.map((v, k) => Math.max(v, y.c[k])) };
      } else { const s = x || y; i = { id, text: s.text, done: !!s.done, o: s.o, ...(s.p ? { p: s.p } : {}), c: s.c.slice() }; }
      if (own(gone, id)) { if (i.c[0] > gone[id][0]) delete gone[id]; else continue; }
      items.push(i);
    }
    const ka = kind(a.meta), kb = kind(b.meta), k = pick(ka, kb, ka[0], kb[0], v => v[1]);
    return { title: pick(a.title, b.title, a.meta.title, b.meta.title), items: layout(items, gone).items,
             meta: { v: 1, title: Math.max(a.meta.title, b.meta.title), gone, ...(k[0] ? { kind: k } : {}) } };
  }
  const by0 = (a, b) => a[0] < b[0] ? -1 : 1;
  const whole = d => JSON.stringify([d.title, d.meta.title, kind(d.meta), Object.entries(d.meta.gone).sort(by0), d.items.map(i => [i.id, i.text, !!i.done, i.o, i.p || null, i.c]).sort(by0)]);
  const seen = d => JSON.stringify([d.title, !!d.note, d.items.map(i => [i.id, i.text, !!i.done, !!i.sub])]);

  const setKind = l => { if (kind(l.meta)[1]) l.note = true; else delete l.note; return l; };

  // Merge a row from the server into a list on this device. Keeps the same item objects where it can.
  // Returns { changed: the screen needs redrawing, push: the server is missing something we have }.
  function absorb(l, row) {
    const theirs = clean(row), before = seen(l);
    if (!row.meta || row.meta.v !== 1) {               // written before merging existed: the newer list wins whole
      if (row.updated_at <= (l.updatedAt || 0)) return { changed: false, push: false };
      l.title = theirs.title; l.items = layout(theirs.items, {}).items; l.meta = theirs.meta;
      if (row.meta) setKind(l); else if (l.note) l.meta.kind = [1, true];
      remember(l);
      return { changed: seen(l) !== before, push: false };
    }
    const got = combine(l, theirs);
    const mine = new Map(l.items.map(i => [i.id, i]));
    l.title = got.title; l.meta = got.meta; setKind(l);
    l.items = got.items.map(i => {
      const m = mine.get(i.id); if (!m) return i;
      delete m.sub; delete m.p;
      return Object.assign(m, i);
    });
    remember(l);
    return { changed: seen(l) !== before, push: whole(l) !== whole(theirs) };
  }
  // A list that's new to this device.
  function fromRow(row) {
    const c = clean(row);
    return remember(setKind({ id: c.id, title: c.title, items: layout(c.items, c.meta.gone).items, meta: c.meta }));
  }

  root.ListsMerge = { track, stamp, absorb, fromRow, okId };
  if (typeof module !== 'undefined') module.exports = root.ListsMerge;
})(typeof window === 'undefined' ? {} : window);
