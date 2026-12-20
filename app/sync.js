// Sign-in and syncing with Supabase.
const AUTH = 'focushub.auth', PAGE = 500;

export class Cloud {
  constructor({ url, key, store, storage = localStorage, fetch_ = (...a) => fetch(...a), onChange = () => {}, onState = () => {} }) {
    Object.assign(this, { url, key, store, storage, fetch_, onChange, onState });
    this.cursor = 0; this.state = 'idle'; this.lastOk = 0; this.busy = null;
    this.load();
  }
  load() { try { this.s = JSON.parse(this.storage.getItem(AUTH)) || null } catch (e) { this.s = null } return this.s }
  keep(s) { this.s = s; s ? this.storage.setItem(AUTH, JSON.stringify(s)) : this.storage.removeItem(AUTH) }
  get user() { return this.s && this.s.user }
  set(state) { this.state = state; this.onState() }

  async call(path, { token, ...o } = {}) {
    const r = await this.fetch_(this.url + path, { ...o, headers: { apikey: this.key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(o.headers || {}) } });
    const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null } catch (e) { /* not json */ }
    if (!r.ok) { const e = new Error((j && (j.msg || j.message || j.error_description)) || 'Request failed (' + r.status + ')'); e.status = r.status; throw e }
    return j;
  }
  session(j) { return { at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000, user: { id: j.user.id, email: j.user.email } } }
  async signIn(email, password) { this.keep(this.session(await this.call('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) }))); this.cursor = 0 }
  // true when signed in straight away, false when the address has to be confirmed first
  async signUp(email, password) {
    const j = await this.call('/auth/v1/signup?redirect_to=' + encodeURIComponent(location.origin + '/'), { method: 'POST', body: JSON.stringify({ email, password }) });
    if (!j.access_token) return false;
    this.keep(this.session(j)); this.cursor = 0; return true;
  }
  recover(email) { return this.call('/auth/v1/recover?redirect_to=' + encodeURIComponent(location.origin + '/'), { method: 'POST', body: JSON.stringify({ email }) }) }
  setPassword(token, password) { return this.call('/auth/v1/user', { method: 'PUT', token, body: JSON.stringify({ password }) }) }
  async signOut() { const s = this.s; this.keep(null); this.set('idle'); if (s) try { await this.call('/auth/v1/logout?scope=local', { method: 'POST', token: s.at }) } catch (e) { /* already signed out here */ } }

  // Refresh tokens work once, so only one tab may refresh at a time.
  async token() {
    const go = async () => {
      this.load();
      if (!this.s) throw Object.assign(new Error('Signed out'), { status: 401 });
      if (Date.now() < this.s.exp) return this.s.at;
      this.keep(this.session(await this.call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: this.s.rt }) })));
      return this.s.at;
    };
    return globalThis.navigator && navigator.locks ? navigator.locks.request('focushub-auth', go) : go();
  }
  sync() {
    if (!this.user) return Promise.resolve(false);
    if (this.busy) { this.again = true; return this.busy }
    return this.busy = this.run().finally(() => { this.busy = null; if (this.again) { this.again = false; this.sync() } });
  }
  async run() {
    const uid = this.user.id;
    this.set('busy');
    try {
      const token = await this.token(), same = () => this.user && this.user.id === uid && this.store.owner === uid;
      let changed = 0;
      for (;;) {
        const rows = await this.call(`/rest/v1/records?select=kind,id,data,deleted,updated_ms,seq&seq=gt.${this.cursor}&order=seq.asc&limit=${PAGE}`, { token });
        if (!same()) return false;
        changed += this.store.merge(rows);
        if (rows.length) this.cursor = rows[rows.length - 1].seq;
        if (rows.length < PAGE) break;
      }
      if (changed) this.onChange();
      const out = this.store.pending();
      for (let i = 0; i < out.length; i += PAGE) {
        const part = out.slice(i, i + PAGE);
        await this.call('/rest/v1/records?on_conflict=user_id,kind,id', { method: 'POST', token, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(part.map(r => ({ user_id: uid, ...r }))) });
        if (!same()) return false;
        this.store.sent(part);
      }
      this.lastOk = Date.now(); this.set('ok'); return true;
    } catch (e) {
      this.error = e.message;
      const gone = e.status === 401 || e.status === 403 || (e.status === 400 && /refresh/i.test(e.message));
      this.set(gone ? 'signin' : e.status ? 'error' : 'offline'); return false;
    }
  }
}
