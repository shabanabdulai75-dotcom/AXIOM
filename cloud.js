/* ==========================================================================
   Axiom — optional Supabase cloud sync
   Browser-safe: only a publishable key and the signed-in user's access token
   are used. Service/secret database keys must never be placed here.
   ========================================================================== */
(() => {
  const SESSION_KEY = 'axiom_supabase_session_v1';
  const TABLE = 'axiom_cloud_state';

  class AxiomCloud {
    constructor(settings) {
      this.settings = settings;
      this.session = this.readSession();
    }

    configure(settings) { this.settings = settings; }

    isConfigured() {
      return Boolean(this.settings.supabaseUrl && this.settings.supabaseKey);
    }

    readSession() {
      try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const session = JSON.parse(raw);
        return session && typeof session.access_token === 'string' ? session : null;
      } catch { return null; }
    }

    writeSession(session) {
      this.session = session || null;
      try {
        if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
        else localStorage.removeItem(SESSION_KEY);
      } catch { /* The app still works if storage is unavailable. */ }
    }

    getSession() { return this.session; }

    base(path) {
      return `${this.settings.supabaseUrl.replace(/\/+$/, '')}${path}`;
    }

    authHeaders(accessToken, extra = {}) {
      return {
        apikey: this.settings.supabaseKey,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...extra,
      };
    }

    async request(path, options = {}) {
      if (!this.isConfigured()) throw new Error('Add the Supabase project URL and publishable key first.');
      const headers = { ...(options.headers || {}) };
      if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
      let response;
      try {
        response = await fetch(this.base(path), { ...options, headers });
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        throw new Error(`Could not reach Supabase. Check the project URL and your connection. (${err.message})`);
      }
      const text = await response.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); }
        catch { data = text; }
      }
      if (!response.ok) {
        const message = data && typeof data === 'object'
          ? data.msg || data.error_description || data.message || data.error || `HTTP ${response.status}`
          : `HTTP ${response.status}`;
        throw new Error(message);
      }
      return data;
    }

    setSession(data) {
      if (!data || typeof data.access_token !== 'string') {
        throw new Error('Supabase did not return an access token.');
      }
      const previous = this.session || {};
      const expiresIn = Number(data.expires_in) || 3600;
      let expiresAt = Number(data.expires_at) || Date.now() + expiresIn * 1000;
      if (expiresAt < 1e12) expiresAt *= 1000;
      const session = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || previous.refresh_token || '',
        user: data.user || previous.user || null,
        expires_at: expiresAt,
      };
      this.writeSession(session);
      return session;
    }

    async signUp(email, password) {
      const data = await this.request('/auth/v1/signup', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ email, password }),
      });
      const session = data?.session || (data?.access_token ? data : null);
      if (session) {
        this.setSession(session);
        return { needsConfirmation: false, session: this.session };
      }
      return { needsConfirmation: true, user: data?.user || data };
    }

    async signIn(email, password) {
      const data = await this.request('/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ email, password }),
      });
      return this.setSession(data);
    }

    async refreshSession() {
      if (!this.session?.refresh_token) {
        this.writeSession(null);
        throw new Error('Session expired. Sign in again.');
      }
      const data = await this.request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify({ refresh_token: this.session.refresh_token }),
      });
      return this.setSession(data);
    }

    async getValidSession() {
      if (!this.session) return null;
      if (this.session.expires_at && Date.now() >= this.session.expires_at - 60000) {
        return this.refreshSession();
      }
      return this.session;
    }

    async signOut() {
      const session = this.session;
      this.writeSession(null);
      if (session?.access_token && this.isConfigured()) {
        try {
          await this.request('/auth/v1/logout', {
            method: 'POST',
            headers: this.authHeaders(session.access_token),
          });
        } catch { /* Local sign-out is still complete. */ }
      }
    }

    async fetchCloudState() {
      const session = await this.getValidSession();
      if (!session) throw new Error('Sign in to Supabase first.');
      const data = await this.request(`/rest/v1/${TABLE}?select=state,updated_at&limit=1`, {
        headers: this.authHeaders(session.access_token),
      });
      const rows = Array.isArray(data) ? data : data?.rows;
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    }

    async pushCloudState(state) {
      const session = await this.getValidSession();
      if (!session) throw new Error('Sign in to Supabase first.');
      const userId = session.user?.id;
      if (!userId) throw new Error('The Supabase session does not include a user ID. Sign in again.');
      return this.request(`/rest/v1/${TABLE}`, {
        method: 'POST',
        headers: this.authHeaders(session.access_token, {
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify({
          user_id: userId,
          state,
          updated_at: state.updatedAt || new Date().toISOString(),
        }),
      });
    }
  }

  window.AxiomCloud = AxiomCloud;
})();
