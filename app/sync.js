// Optional sync across devices, using Supabase (database + email sign-in).
//
// The app always works from the copy in localStorage. When someone is signed in,
// lists they change are uploaded, and changes from their other devices are merged in,
// item by item (merge.js). Each list is one row; updated_at is also its version number, and
// saving is refused if someone else saved first, so we merge theirs and try again.
//
// A list opened from someone else's share link has list.link (the link's secret). It syncs
// through two database functions that take that secret, so it needs no account.
(function () {
  // Served from this site (not a CDN) so nobody else can change it, and it works offline.
  const LIB = 'vendor/supabase-2.120.1.js';
  const AUTH = 'lists.auth';      // where Supabase keeps the session in localStorage
  const M = window.ListsMerge;
  const COLS = 'id,title,items,pos,deleted,updated_at';

  const empty = l => !l.title.trim() && !l.items.some(i => i.text.trim()) && !l.link && !l.shared;

  // Merge the account's rows from the server into local state. Returns true if anything changed.
  // dropBlanks: on first sign-in, drop this device's empty "Untitled" lists if the
  // account already has lists, so they don't pile up.
  function merge(state, rows, { dropBlanks = false } = {}) {
    const curId = state.lists[state.current] && state.lists[state.current].id;
    let changed = false;
    for (const r of rows) {
      if (!M.okId(r.id)) continue;
      const i = state.lists.findIndex(l => l.id === r.id);
      const local = i >= 0 ? state.lists[i] : null;
      const tomb = state.tombs[r.id];
      if (local && local.link) { delete local.link; changed = true; }      // opened my own link before signing in
      if (r.deleted) {
        if (local && (local.updatedAt || 0) <= r.updated_at) {
          state.lists.splice(i, 1); delete state.dirty[r.id]; changed = true;
        } else if (local) { local.rev = r.updated_at; state.dirty[r.id] = 1; }   // brought back since
        if (!local && !(tomb >= r.updated_at)) { state.tombs[r.id] = r.updated_at; delete state.dirty[r.id]; }
        continue;
      }
      if (tomb >= r.updated_at) continue;                  // deleted here after that edit
      if (!local) {
        delete state.tombs[r.id]; delete state.dirty[r.id];
        state.lists.push(Object.assign(M.fromRow(r), { pos: r.pos, updatedAt: r.updated_at, rev: r.updated_at })); changed = true;
      } else if (local.rev !== r.updated_at) {
        if (r.updated_at > (local.updatedAt || 0) && local.pos !== r.pos) { local.pos = r.pos; changed = true; }
        if (take(state, local, r)) changed = true;
      }
    }
    if (dropBlanks && rows.some(r => !r.deleted)) {
      const keep = state.lists.filter(l => !empty(l));
      if (keep.length && keep.length < state.lists.length) {
        for (const l of state.lists) if (!keep.includes(l)) { delete state.dirty[l.id]; }
        state.lists = keep; changed = true;
      }
    }
    if (changed) {
      // (two devices can each make a "4th" list; the id settles it the same way on both)
      state.lists.sort((a, b) => (a.pos || 0) - (b.pos || 0) || (a.id < b.id ? -1 : 1));
      const j = state.lists.findIndex(l => l.id === curId);
      state.current = j >= 0 ? j : Math.min(state.current, state.lists.length - 1);
    }
    return changed;
  }

  // Merge one row into one list, and note whether the server still needs our side of it.
  function take(state, l, r) {
    const { changed, push } = M.absorb(l, r);
    const newer = (l.updatedAt || 0) > r.updated_at;
    if (push || (newer && state.dirty[l.id])) state.dirty[l.id] = 1; else delete state.dirty[l.id];
    l.rev = r.updated_at;
    l.updatedAt = Math.max(l.updatedAt || 0, r.updated_at);
    return changed;
  }

  const loadScript = src => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok;
    s.onerror = () => { s.remove(); fail(new Error('Couldn’t load sign-in')); };
    document.head.appendChild(s);
  });

  const secret = n => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  // app: { getState(), current(), busy(), save(), refresh(), onStatus(), signedOut(), unshared(list) }
  function createSync(cfg, app) {
    const configured = !!(cfg && cfg.supabaseUrl && cfg.supabaseAnonKey);
    let resuming = false;            // signed in last time, still loading: don't flash "Sign in"
    let sb = null, user = null, channel = null;
    let busy = false, again = false, timer = null, first = false;
    let phase = 'idle', lastError = '', lastSync = 0;
    let merging = true, sharing = true;      // false if the database hasn't had the latest schema.sql run on it

    const status = () => ({
      available: configured && !resuming,
      email: user ? user.email : null,
      phase: !user ? 'signed-out' : !navigator.onLine ? 'offline' : phase,
      error: lastError, lastSync,
      unsynced: Object.keys(app.getState().dirty || {}).filter(id => !guest(id)).length,
    });
    const guest = id => app.getState().lists.some(l => l.id === id && l.link);
    const report = () => app.onStatus(status());

    function subscribe() {
      if (channel) { sb.removeChannel(channel); channel = null; }
      if (!user) return;
      channel = sb.channel('lists-' + user.id)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'lists', filter: 'user_id=eq.' + user.id }, p => {
          // Fetch it rather than use what's in the event, which leaves out big values that didn't change.
          const l = p.new && app.getState().lists.find(x => x.id === p.new.id);
          if (!l || l.rev !== p.new.updated_at) soon(150);
        })
        .subscribe();
    }

    function setUser(u) {
      if ((u && u.id) === (user && user.id)) return;
      user = u || null;
      const s = app.getState();
      if (user && s.account !== user.id) {
        // This device's lists don't belong to this account yet. Never upload them without asking:
        // if there are any, sync pauses until the app calls adopt(true) (add them) or adopt(false).
        for (const id of Object.keys(s.dirty)) if (!guest(id)) delete s.dirty[id];
        s.tombs = {};
        for (const l of s.lists) if (!l.link) { delete l.rev; delete l.shared; }
        s.choosing = s.lists.some(l => !l.link && !empty(l));
        if (!s.choosing) s.account = user.id;
        first = true;
        app.save();
      }
      subscribe();
      report();
      if (user) syncNow();
    }

    const soon = ms => { clearTimeout(timer); timer = setTimeout(syncNow, ms); };

    async function pull() {
      let { data, error } = await sb.from('lists').select(merging ? COLS + ',meta' : COLS);
      if (error && merging && /meta/.test(error.message || '')) {
        merging = false;
        ({ data, error } = await sb.from('lists').select(COLS));
      }
      if (error) throw error;
      const links = await sb.from('share_links').select('list_id,token');
      sharing = !links.error;
      const s = app.getState(), opts = { dropBlanks: first }; first = false;
      let changed = merge(s, data || [], opts);
      if (sharing) for (const l of s.lists) {
        if (l.link) continue;
        const on = (links.data || []).find(x => x.list_id === l.id);
        if ((on && on.token) !== l.shared) { if (on) l.shared = on.token; else delete l.shared; changed = true; }
      }
      app.save();
      if (changed) app.refresh();
    }

    // Uploads what changed. Returns false if someone else saved a list first, so it has to be merged again.
    async function push() {
      const s = app.getState();
      let clean = true;
      for (const id of Object.keys(s.dirty)) {
        const l = s.lists.find(x => x.id === id);
        if (l && l.link) continue;
        const mine = q => q.eq('user_id', user.id).eq('id', id);
        if (!l) {
          const at = s.tombs[id] || Date.now();
          const { error } = await mine(sb.from('lists').update({ deleted: true, title: '', items: [], ...(merging ? { meta: { v: 1 } } : {}), updated_at: at }));
          if (error) throw error;
          if (s.tombs[id] === at) delete s.dirty[id];
          continue;
        }
        const at = l.updatedAt, rev = l.rev, now = Math.max(Date.now(), at || 0, (rev || 0) + 1);
        const row = { title: l.title, items: l.items, pos: l.pos || 0, deleted: false, updated_at: now, ...(merging ? { meta: l.meta } : {}) };
        const { data, error } = rev
          ? await mine(sb.from('lists').update(row)).eq('updated_at', rev).select('id')
          : await sb.from('lists').insert({ user_id: user.id, id, ...row }).select('id');
        if (error && error.code !== '23505') throw error;           // 23505: it's already there
        if (error || !data || !data.length) { clean = false; continue; }
        saved(l, at, now);
      }
      app.save();
      return clean;
    }
    function saved(l, at, rev) {
      l.rev = rev;
      if (l.updatedAt === at) { l.updatedAt = rev; delete app.getState().dirty[l.id]; }    // else: changed again meanwhile
    }

    /* ---- lists shared with me by link ---- */
    async function rpc(name, args) {
      const res = await fetch(cfg.supabaseUrl + '/rest/v1/rpc/' + name, {
        method: 'POST', cache: 'no-store', headers: { apikey: cfg.supabaseAnonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error((data && data.message) || 'Network problem');
      return data;
    }
    const goneSince = new Map();
    let linking = false, relink = false, linkTimer = null;
    async function syncLinked(only) {
      if (!configured || !navigator.onLine) return;
      if (linking) { relink = true; return; }
      linking = true;
      const s = app.getState(), here = l => app.getState() === s && s.lists.includes(l) && l.link;
      for (const l of s.lists.filter(x => x.link && (!only || x === only))) {
        try {
          for (let i = 0; i < 6; i++) {
            const token = l.link, r = await rpc('shared_list', { p_token: token, p_rev: l.rev || null });
            if (!here(l)) break;
            if (app.busy()) { relink = true; break; }
            if (r.gone) {
              // Wait a little: they may have deleted it by mistake and be tapping Undo.
              if (!goneSince.has(token)) goneSince.set(token, Date.now());
              else if (Date.now() - goneSince.get(token) > (cfg.goneAfter || 20000)) { delete l.link; delete l.rev; app.unshared(l); }
              break;
            }
            goneSince.delete(token);
            if (!r.same) { const changed = take(s, l, r); app.save(); if (changed) app.refresh(); }
            if (!s.dirty[l.id]) break;
            const at = l.updatedAt;
            const w = await rpc('save_shared_list', { p_token: token, p_rev: l.rev, p_title: l.title, p_items: l.items, p_meta: l.meta });
            if (!here(l)) break;
            if (w.updated_at) { saved(l, at, w.updated_at); app.save(); if (!s.dirty[l.id]) break; }
          }
        } catch { /* no connection: tried again shortly */ }
      }
      linking = false;
      if (relink) { relink = false; clearTimeout(linkTimer); linkTimer = setTimeout(syncLinked, 400); }
    }
    setInterval(() => { const l = app.current(); if (l && l.link && !document.hidden) syncLinked(l); }, 4000);
    addEventListener('online', () => syncLinked());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncLinked(); });
    setTimeout(syncLinked, 0);

    async function syncNow() {
      // Paused while the person decides whether this device's lists go into the account.
      if (!user || !navigator.onLine || app.getState().choosing) return report();
      if (app.busy()) return soon(500);                 // mid-drag
      if (busy) { again = true; return; }
      busy = true; phase = 'syncing'; report();
      try {
        for (let i = 0; i < 6; i++) { await pull(); if (await push()) break; }
        lastSync = Date.now(); lastError = ''; phase = 'synced';
      }
      catch (e) { lastError = (e && e.message) || 'Something went wrong'; phase = 'error'; }
      busy = false; report();
      if (again) { again = false; syncNow(); }
    }

    // The Supabase library is most of the app's download, so it's only loaded for people who
    // are signed in, are arriving from a sign-in link, or open the sign-in screen.
    let starting = null;
    const start = () => starting = starting || (async () => {
      if (!window.supabase) {
        await loadScript(LIB);
        // Keep a copy for opening offline (the service worker serves it from here).
        if (window.caches) caches.open('lists-lib').then(async c => { if (!await c.match(LIB)) await c.add(LIB); }).catch(() => {});
      }
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: AUTH },
      });
      const { data } = await sb.auth.getSession();
      sb.auth.onAuthStateChange((_e, session) => setUser(session && session.user));
      setUser(data && data.session && data.session.user);
      addEventListener('online', syncNow);
      addEventListener('offline', report);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
      report();
      return true;
    })().catch(e => { starting = null; throw e; });     // try again next time

    const needed = () => !!localStorage.getItem(AUTH) || /[#?&](access_token|token_hash|code|error_description)=/.test(location.href);
    resuming = configured && needed();
    const ready = resuming
      ? start().then(() => true, () => false).then(ok => { resuming = false; report(); return ok; })
      : Promise.resolve(configured);
    addEventListener('online', () => { if (configured && !sb && needed()) start().catch(() => {}); });

    return {
      ready, status, syncNow,
      warm() { if (configured) start().catch(() => {}); },
      changed() {
        if (user) soon(600);
        if (app.getState().lists.some(l => l.link)) { clearTimeout(linkTimer); linkTimer = setTimeout(syncLinked, 600); }
      },

      /* ---- sharing ---- */
      // Turns on a list's link (or finds the one it has). Returns the secret.
      async share(l) {
        if (!user) throw new Error('Sign in first');
        for (let i = 0; !l.rev || app.getState().dirty[l.id]; i++) {      // the list has to be in the account first
          if (i > 40 || phase === 'error') throw new Error(lastError || 'Network problem');
          app.getState().dirty[l.id] = 1; delete l.fresh;
          await syncNow(); await new Promise(r => setTimeout(r, 100));
        }
        const find = () => sb.from('share_links').select('list_id,token').eq('list_id', l.id);
        let { data, error } = await find();
        if (!error && !data.length) {
          const token = secret(18);
          ({ error } = await sb.from('share_links').insert({ token, user_id: user.id, list_id: l.id }));
          if (!error) data = [{ token }]; else if (error.code === '23505') ({ data, error } = await find());
        }
        if (error) throw error;
        l.shared = data[0].token; app.save();
        return l.shared;
      },
      async unshare(l) {
        const { error } = await sb.from('share_links').delete().eq('user_id', user.id).eq('list_id', l.id);
        if (error) throw error;
        delete l.shared; app.save();
      },
      // Opens someone's share link. Returns the list, new or already here.
      async join(token) {
        const s = app.getState();
        const have = s.lists.find(l => l.link === token || l.shared === token);
        if (have) return have;
        const r = await rpc('shared_list', { p_token: token });
        if (r.gone || !M.okId(r.id)) throw new Error('This link was turned off, or the list was deleted.');
        const same = s.lists.find(l => l.id === r.id);
        if (same) { if (same.link) { same.link = token; app.save(); } return same; }
        const l = Object.assign(M.fromRow(r), { pos: s.lists.reduce((m, x) => Math.max(m, x.pos || 0), -1) + 1, updatedAt: r.updated_at, rev: r.updated_at, link: token });
        delete s.tombs[l.id];
        s.lists.push(l); app.save();
        return l;
      },
      syncLinked,
      async sendCode(email) {
        await start();
        const { error } = await sb.auth.signInWithOtp({
          email, options: { shouldCreateUser: true, emailRedirectTo: location.href.split('#')[0] },
        });
        if (error) throw error;
      },
      // Accepts the 6-digit code from the email, or the sign-in link from it pasted in
      // (on iPhone, tapping the link would open Safari instead of the home-screen app).
      async verify(email, input) {
        await start();
        const text = String(input).trim();
        const hash = /[?&]token=([^&#\s]+)/.exec(text);
        const kind = /[?&]type=([^&#\s]+)/.exec(text);
        const { data, error } = hash
          ? await sb.auth.verifyOtp({ token_hash: decodeURIComponent(hash[1]), type: kind ? kind[1] : 'magiclink' })
          : await sb.auth.verifyOtp({ email, token: text.replace(/\s/g, ''), type: 'email' });
        if (error) throw error;
        setUser((data && (data.user || (data.session && data.session.user))) || user);
        return !!app.getState().choosing;
      },
      adopt(add) {
        const s = app.getState();
        if (add) s.lists.forEach(l => { if (!l.link && !empty(l)) { delete l.fresh; s.dirty[l.id] = 1; } });
        s.account = user && user.id;
        delete s.choosing; first = true;
        app.save(); syncNow();
      },
      // Lock screen widget: a long random secret that can only read this person's lists.
      async widgetToken() {
        if (!user) throw new Error('Turn on sync first');
        const k = 'lists.widgetToken.' + user.id;
        const saved = localStorage.getItem(k);
        if (saved) return saved;
        const token = secret(32);
        const { error } = await sb.from('widget_tokens').insert({ token, user_id: user.id });
        if (error) throw error;
        localStorage.setItem(k, token);
        return token;
      },
      async revokeWidgets() {
        if (!user) return;
        const { error } = await sb.from('widget_tokens').delete().eq('user_id', user.id);
        if (error) throw error;
        localStorage.removeItem('lists.widgetToken.' + user.id);
      },
      async signOut() {
        await sb.auth.signOut();
        setUser(null);
        app.signedOut();
      },
    };
  }

  window.ListsSync = { merge, createSync };
})();
