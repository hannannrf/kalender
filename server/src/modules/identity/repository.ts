// The only code that touches users and sessions (ADR-005).
// Lookups by email or session token run before a userId exists, so they cannot take one (sign-up, sign-in, requireUser).
import type { Pool } from 'pg';
import type { Db } from '../../shared/db';

export type UserRow = { id: string; email: string; password_hash: string; email_verified_at: Date | null };

/** An account confirmed at once (email not configured). */
export async function insertUser(db: Pool, email: string, passwordHash: string): Promise<UserRow | undefined> {
  const res = await db.query<UserRow>(
    `insert into users (email, password_hash, email_verified_at) values ($1, $2, now())
     on conflict (email) do nothing
     returning id, email, password_hash, email_verified_at`,
    [email, passwordHash],
  );
  return res.rows[0];
}

/**
 * S16: an account that waits for its emailed link. Signing up again with an email that is still unconfirmed
 * replaces the password and the link, at most once a minute; a confirmed or deleted account is never touched.
 * Returns undefined when nothing was written.
 */
export async function upsertUnverifiedUser(db: Pool, email: string, passwordHash: string, tokenHash: string, expiresAt: Date): Promise<UserRow | undefined> {
  const res = await db.query<UserRow>(
    `insert into users (email, password_hash, verify_token_hash, verify_expires_at, verify_sent_at) values ($1, $2, $3, $4, now())
     on conflict (email) do update set password_hash = excluded.password_hash, verify_token_hash = excluded.verify_token_hash,
       verify_expires_at = excluded.verify_expires_at, verify_sent_at = now()
     where users.email_verified_at is null and users.deletion_requested_at is null
       and users.verify_sent_at < now() - interval '1 minute'
     returning id, email, password_hash, email_verified_at`,
    [email, passwordHash, tokenHash, expiresAt],
  );
  return res.rows[0];
}

/** S16 "Send again": a new link for an unconfirmed account, at most once a minute. The old link stops working. */
export async function replaceVerifyToken(db: Pool, email: string, tokenHash: string, expiresAt: Date): Promise<boolean> {
  const res = await db.query(
    `update users set verify_token_hash = $2, verify_expires_at = $3, verify_sent_at = now()
     where email = $1 and email_verified_at is null and deletion_requested_at is null
       and (verify_sent_at is null or verify_sent_at < now() - interval '1 minute')`,
    [email, tokenHash, expiresAt],
  );
  return (res.rowCount ?? 0) > 0;
}

/** S16: the emailed link. Marks the account confirmed and forgets the token. */
export async function confirmByToken(db: Pool, tokenHash: string): Promise<boolean> {
  const res = await db.query(
    `update users set email_verified_at = now(), verify_token_hash = null, verify_expires_at = null
     where verify_token_hash = $1 and verify_expires_at > now() and deletion_requested_at is null`,
    [tokenHash],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function findActiveUserByEmail(db: Pool, email: string): Promise<UserRow | undefined> {
  const res = await db.query<UserRow>(
    'select id, email, password_hash, email_verified_at from users where email = $1 and deletion_requested_at is null',
    [email],
  );
  return res.rows[0];
}

export async function findEmail(db: Pool, userId: string): Promise<string | undefined> {
  const res = await db.query<{ email: string }>('select email from users where id = $1', [userId]);
  return res.rows[0]?.email;
}

export async function insertSession(db: Pool, userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
  await db.query('insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)', [tokenHash, userId, expiresAt]);
}

export async function findSessionUserId(db: Pool, tokenHash: string): Promise<string | undefined> {
  const res = await db.query<{ user_id: string }>(
    `select s.user_id from sessions s join users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now() and u.deletion_requested_at is null`,
    [tokenHash],
  );
  return res.rows[0]?.user_id;
}

export async function deleteSession(db: Pool, tokenHash: string): Promise<void> {
  await db.query('delete from sessions where token_hash = $1', [tokenHash]);
}

export async function findActivePasswordHash(db: Db, userId: string): Promise<string | undefined> {
  const res = await db.query<{ password_hash: string }>('select password_hash from users where id = $1 and deletion_requested_at is null', [userId]);
  return res.rows[0]?.password_hash;
}

/** R2-9: from now on sign-in and requireUser refuse this User. Keeps the first time if called again. */
export async function markDeletionRequested(db: Db, userId: string, at: Date): Promise<void> {
  await db.query('update users set deletion_requested_at = coalesce(deletion_requested_at, $2) where id = $1', [userId, at]);
}

/** The last deletion step: the User row, and its sessions with it (on delete cascade). */
export async function deleteUser(db: Db, userId: string): Promise<void> {
  await db.query('delete from users where id = $1', [userId]);
}

/** Tick task (architecture 8): sessions last 30 days. */
export async function purgeExpiredSessionsSystem(db: Db, now: Date): Promise<number> {
  const res = await db.query('delete from sessions where expires_at <= $1', [now]);
  return res.rowCount ?? 0;
}
