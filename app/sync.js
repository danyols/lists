// Optional sync across devices, using Supabase (database + email sign-in).
//
// The app always works from the copy in localStorage. When someone is signed in,
// lists they change are uploaded, and changes from their other devices are merged in.
// Each list is one row. If the same list changed on two devices, the newer one wins.
(function () {
  // Served from this site (not a CDN) so nobody else can change it, and it works offline.
  const LIB = 'vendor/supabase-2.120.1.js';
  const AUTH = 'lists.auth';      // where Supabase keeps the session in localStorage
  const COLS = 'id,title,items,pos,deleted,updated_at';

  // Merge rows from the server into local state. Returns true if anything changed.
  // dropBlanks: on first sign-in, drop this device's empty "Untitled" lists if the
  // account already has lists, so they don't pile up.
  function merge(state, rows, { dropBlanks = false } = {}) {
    const curId = state.lists[state.current] && state.lists[state.current].id;
    let changed = false;
    for (const r of rows) {
      const i = state.lists.findIndex(l => l.id === r.id);
      const local = i >= 0 ? state.lists[i] : null;
      const tomb = state.tombs[r.id];
      if (r.deleted) {
        if (local && (local.updatedAt || 0) <= r.updated_at) {
          state.lists.splice(i, 1); delete state.dirty[r.id]; changed = true;
        }
        if (!local && !(tomb >= r.updated_at)) { state.tombs[r.id] = r.updated_at; delete state.dirty[r.id]; }
        continue;
      }
      if (tomb >= r.updated_at) continue;                  // deleted here after that edit
      const remote = { id: r.id, title: r.title || '', items: r.items || [], pos: r.pos, updatedAt: r.updated_at };
      if (!local) {
        delete state.tombs[r.id];
        state.lists.push(remote); changed = true;
      } else if (r.updated_at > (local.updatedAt || 0)) {
        Object.assign(local, remote); delete state.dirty[r.id]; changed = true;
      }
    }
    if (dropBlanks && rows.some(r => !r.deleted)) {
      const keep = state.lists.filter(l => l.title.trim() || l.items.length);
      if (keep.length && keep.length < state.lists.length) {
        for (const l of state.lists) if (!keep.includes(l)) { delete state.dirty[l.id]; }
        state.lists = keep; changed = true;
      }
    }
    if (changed) {
      state.lists.sort((a, b) => (a.pos || 0) - (b.pos || 0));
      const j = state.lists.findIndex(l => l.id === curId);
      state.current = j >= 0 ? j : Math.min(state.current, state.lists.length - 1);
    }
    return changed;
  }

  const loadScript = src => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok;
    s.onerror = () => { s.remove(); fail(new Error('Couldn’t load sign-in')); };
    document.head.appendChild(s);
  });

  // app: { getState(), save(), refresh(), onStatus(), signedOut() }
  function createSync(cfg, app) {
    const configured = !!(cfg && cfg.supabaseUrl && cfg.supabaseAnonKey);
    let resuming = false;            // signed in last time, still loading: don't flash "Sign in"
    let sb = null, user = null, channel = null;
    let busy = false, again = false, timer = null, first = false;
    let phase = 'idle', lastError = '', lastSync = 0;

    const status = () => ({
      available: configured && !resuming,
      email: user ? user.email : null,
      phase: !user ? 'signed-out' : !navigator.onLine ? 'offline' : phase,
      error: lastError, lastSync,
      unsynced: Object.keys(app.getState().dirty || {}).length,
    });
    const report = () => app.onStatus(status());

    function subscribe() {
      if (channel) { sb.removeChannel(channel); channel = null; }
      if (!user) return;
      channel = sb.channel('lists-' + user.id)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'lists', filter: 'user_id=eq.' + user.id }, p => {
          if (p.new && p.new.id && merge(app.getState(), [p.new])) { app.save(); app.refresh(); }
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
        s.dirty = {}; s.tombs = {};
        s.choosing = s.lists.some(l => l.title.trim() || l.items.length);
        if (!s.choosing) s.account = user.id;
        first = true;
        app.save();
      }
      subscribe();
      report();
      if (user) syncNow();
    }

    async function pull() {
      const { data, error } = await sb.from('lists').select(COLS);
      if (error) throw error;
      const opts = { dropBlanks: first }; first = false;
      if (merge(app.getState(), data || [], opts)) { app.save(); app.refresh(); }
    }

    async function push() {
      const s = app.getState();
      const ids = Object.keys(s.dirty);
      if (!ids.length) return;
      const rows = ids.map(id => {
        const l = s.lists.find(x => x.id === id);
        return l
          ? { user_id: user.id, id, title: l.title, items: l.items, pos: l.pos || 0, deleted: false, updated_at: l.updatedAt }
          : { user_id: user.id, id, title: '', items: [], pos: 0, deleted: true, updated_at: s.tombs[id] || Date.now() };
      });
      const { error } = await sb.from('lists').upsert(rows, { onConflict: 'user_id,id' });
      if (error) throw error;
      const now = app.getState();
      for (const r of rows) {          // only clear what didn't change again while uploading
        const l = now.lists.find(x => x.id === r.id);
        if ((l ? l.updatedAt : now.tombs[r.id]) === r.updated_at) delete now.dirty[r.id];
      }
      app.save();
    }

    async function syncNow() {
      // Paused while the person decides whether this device's lists go into the account.
      if (!user || !navigator.onLine || app.getState().choosing) return report();
      if (busy) { again = true; return; }
      busy = true; phase = 'syncing'; report();
      try { await pull(); await push(); lastSync = Date.now(); lastError = ''; phase = 'synced'; }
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
      changed() { if (!user) return; clearTimeout(timer); timer = setTimeout(syncNow, 600); },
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
        if (add) s.lists.forEach(l => { if (l.title.trim() || l.items.length) { delete l.fresh; s.dirty[l.id] = 1; } });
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
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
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
