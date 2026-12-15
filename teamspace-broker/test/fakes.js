// Test doubles: a D1-compatible wrapper over node:sqlite (real SQL, real migration) and a scripted fetch.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const MIGRATION = ['0001.sql', '0002.sql', '0003.sql'].map((f) => readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8')).join('\n');

class Stmt {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }
  bind(...args) {
    for (const a of args) if (a === undefined) throw new Error('D1_TYPE_ERROR: undefined bind value');
    return new Stmt(this.db, this.sql, args);
  }
  _s() {
    return this.db.raw.prepare(this.sql);
  }
  async run() {
    this.db.calls++;
    const r = this._s().run(...this.args);
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async all() {
    this.db.calls++;
    return { success: true, results: this._s().all(...this.args).map((r) => ({ ...r })) };
  }
  async first(col) {
    this.db.calls++;
    const r = this._s().get(...this.args);
    if (!r) return null;
    return col ? r[col] : { ...r };
  }
}

export class FakeD1 {
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec(MIGRATION);
    this.calls = 0;
  }
  prepare(sql) {
    return new Stmt(this, sql);
  }
  async batch(stmts) {
    this.calls++;
    this.raw.exec('BEGIN');
    try {
      const out = [];
      for (const s of stmts) {
        const st = s._s();
        if (st.columns && st.columns().length) out.push({ success: true, results: st.all(...s.args) });
        else {
          const r = st.run(...s.args);
          out.push({ success: true, meta: { changes: Number(r.changes) } });
        }
      }
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }
  q(sql, ...args) {
    return this.raw.prepare(sql).all(...args).map((r) => ({ ...r }));
  }
}

// Scripted fetch: routes by URL substring; records every call.
export function fakeFetch(handlers) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [match, h] of handlers) {
      if (String(url).includes(match)) {
        const r = await h(String(url), init, calls);
        if (r instanceof Response) return r;
        return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
      }
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  f.calls = calls;
  return f;
}

export const iamOk = ['/identity/token', () => ({ body: { access_token: 'tok', expires_in: 3600 } })]; // pragma: allowlist secret

export function env(extra = {}) {
  return {
    DB: new FakeD1(),
    BROKER_USER: 'broker',
    BROKER_PASSWORD: 's3cret-pass', // pragma: allowlist secret
    IBM_METERING_APIKEY: 'apikey', // pragma: allowlist secret
    SERVICE_ID: 'svc-1',
    FREE_PLAN_ID: 'plan-free',
    STANDARD_PLAN_ID: 'plan-std',
    PUBLIC_URL: 'https://broker.example.com',
    ...extra,
  };
}

export const H = 3_600_000;
export const T0 = Date.UTC(2027, 0, 4, 0, 0, 0); // a Monday, on an hour boundary
