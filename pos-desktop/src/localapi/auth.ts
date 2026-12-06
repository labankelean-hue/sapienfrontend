import type Database from 'better-sqlite3';
import type { IncomingMessage, ServerResponse } from 'http';
import { ApiError, checkPassword, hashPassword, nowSql, randomToken, sha256, uuid, type Row } from './util';
import { rowToApi } from './resources';

export const TOKEN_TTL_DAYS = 30;

export interface AuthUser {
  id: string;
  email: string;
  roles: string[];
  profile: Row | null;
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function sessionPayload(db: Database.Database, user: Row, tokenPlain: string | null) {
  const profile = db.prepare(`SELECT * FROM profiles WHERE id = ?`).get(user.id) as Row | undefined;
  const roles = (db.prepare(`SELECT role FROM user_roles WHERE user_id = ?`).all(user.id) as { role: string }[]).map((r) => r.role);
  const payload: Row = {
    user: {
      id: user.id,
      email: user.email,
      user_metadata: {
        full_name: profile?.full_name ?? null,
        phone: profile?.phone ?? null,
      },
    },
    profile: profile ? rowToApi('profiles', profile) : null,
    roles,
  };
  if (tokenPlain) {
    payload.access_token = tokenPlain;
    payload.token_type = 'bearer';
    payload.expires_at = new Date(Date.now() + TOKEN_TTL_DAYS * 864e5).toISOString();
  }
  return payload;
}

function issueToken(db: Database.Database, userId: string): { plain: string; expiresAt: string } {
  const plain = randomToken();
  const expiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 864e5).toISOString().slice(0, 19).replace('T', ' ');
  db.prepare(`INSERT INTO api_tokens (user_id, token_hash, name, expires_at, created_at) VALUES (?,?,?,?,?)`)
    .run(userId, sha256(plain), 'api', expiresAt, nowSql());
  return { plain, expiresAt: expiresAt.replace(' ', 'T') + 'Z' };
}

export function login(db: Database.Database, res: ServerResponse, body: Row) {
  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as Row | undefined;
  if (!user || !checkPassword(password, String(user.password))) {
    throw new ApiError('Invalid login credentials', 401, 'INVALID_CREDENTIALS');
  }
  const profile = db.prepare(`SELECT * FROM profiles WHERE id = ?`).get(user.id) as Row | undefined;
  if (profile && !profile.is_active) {
    throw new ApiError('Account is disabled. Contact your administrator.', 403, 'ACCOUNT_DISABLED');
  }
  db.prepare(`UPDATE profiles SET last_login_at = ? WHERE id = ?`).run(nowSql(), user.id);
  const token = issueToken(db, String(user.id));
  json(res, 200, { data: sessionPayload(db, user, token.plain) });
}

export function me(db: Database.Database, res: ServerResponse, user: Row) {
  json(res, 200, { data: sessionPayload(db, user, null) });
}

export function refresh(db: Database.Database, res: ServerResponse, req: IncomingMessage, user: Row) {
  // Rotate: delete the token used for this request, issue a new one.
  const auth = req.headers.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (token) db.prepare(`DELETE FROM api_tokens WHERE token_hash = ?`).run(sha256(token));
  const fresh = issueToken(db, String(user.id));
  json(res, 200, { data: sessionPayload(db, user, fresh.plain) });
}

export function logout(db: Database.Database, res: ServerResponse, req: IncomingMessage) {
  const auth = req.headers.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (token) db.prepare(`DELETE FROM api_tokens WHERE token_hash = ?`).run(sha256(token));
  json(res, 200, { data: { ok: true } });
}

/** Resolve bearer token → user row + roles, or null. */
export function resolveUser(db: Database.Database, req: IncomingMessage): AuthUser | null {
  const auth = req.headers.authorization ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7);
  const row = db.prepare(`SELECT * FROM api_tokens WHERE token_hash = ?`).get(sha256(token)) as Row | undefined;
  if (!row) return null;
  if (row.expires_at && String(row.expires_at) < nowSql()) {
    db.prepare(`DELETE FROM api_tokens WHERE id = ?`).run(row.id);
    return null;
  }
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(String(row.user_id)) as Row | undefined;
  if (!user) return null;
  db.prepare(`UPDATE api_tokens SET last_used_at = ? WHERE id = ?`).run(nowSql(), row.id);
  const roles = (db.prepare(`SELECT role FROM user_roles WHERE user_id = ?`).all(user.id) as { role: string }[]).map((r) => r.role);
  const profile = db.prepare(`SELECT * FROM profiles WHERE id = ?`).get(user.id) as Row | undefined;
  return { id: String(user.id), email: String(user.email), roles, profile: profile ?? null };
}

/* ---------------- first-run setup ---------------- */

export function userCount(db: Database.Database): number {
  return (db.prepare(`SELECT COUNT(*) AS c FROM users`).get() as { c: number }).c;
}

export function setupAdmin(db: Database.Database, res: ServerResponse, body: Row) {
  if (userCount(db) > 0) throw new ApiError('Setup already completed', 409, 'SETUP_DONE');
  const fullName = String(body.full_name ?? '').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  const phone = String(body.phone ?? '').trim();
  const password = String(body.password ?? '');
  const branchName = String(body.branch_name ?? 'Main Branch').trim() || 'Main Branch';

  if (!fullName) throw new ApiError('Full name required', 422, 'VALIDATION_ERROR');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError('A valid email is required', 422, 'VALIDATION_ERROR');
  if (password.length < 6) throw new ApiError('Password must be at least 6 characters', 422, 'VALIDATION_ERROR');

  db.transaction(() => {
    const branchId = uuid();
    db.prepare(`INSERT INTO branches (id, name, is_active, created_at) VALUES (?,?,?,?)`).run(branchId, branchName, 1, nowSql());
    const userId = uuid();
    db.prepare(`INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (?,?,?,?,?,?)`)
      .run(userId, fullName, email, hashPassword(password), nowSql(), nowSql());
    db.prepare(`INSERT INTO profiles (id, full_name, phone, email, branch_id, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(userId, fullName, phone || null, email, branchId, 1, nowSql(), nowSql());
    db.prepare(`INSERT INTO user_roles (id, user_id, role, created_at) VALUES (?,?,?,?)`).run(uuid(), userId, 'super_admin', nowSql());
  })();

  const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as Row;
  const token = issueToken(db, String(user.id));
  json(res, 200, { data: sessionPayload(db, user, token.plain) });
}
