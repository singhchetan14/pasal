import type { FastifyReply, FastifyRequest } from 'fastify';
import { can, type Permission, type Role } from '@pasal/shared';
import type { Db, Tx } from './db.js';
import { AppError, forbidden, unauthorized } from './errors.js';
import { hashToken, newToken, verifyPin } from './pin.js';

export const COOKIE = 'pasal_session';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export interface Staff {
  id: string;
  name: string;
  role: Role;
  phone: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    staff?: Staff;
  }
}

type Queryable = Db | Tx;

/**
 * Checks a PIN for one person. Five wrong PINs in a row lock that person out for 15 minutes,
 * so a 4-digit PIN cannot be guessed by trying them all.
 */
export async function checkPin(db: Queryable, staffId: string, pin: string): Promise<Staff> {
  const r = await db.query<{
    id: string;
    name: string;
    role: Role;
    phone: string | null;
    pin_hash: string;
    active: boolean;
    locked_until: Date | null;
  }>('SELECT id, name, role, phone, pin_hash, active, locked_until FROM staff WHERE id = $1', [
    staffId,
  ]);
  const s = r.rows[0];
  if (!s || !s.active) throw new AppError(401, 'bad_pin', 'Wrong PIN');
  if (s.locked_until && s.locked_until > new Date()) {
    const mins = Math.ceil((s.locked_until.getTime() - Date.now()) / 60000);
    throw new AppError(
      423,
      'locked',
      `Too many wrong PINs. Try again in ${mins} minute${mins === 1 ? '' : 's'}, or ask the admin.`,
    );
  }
  if (!(await verifyPin(pin, s.pin_hash))) {
    const u = await db.query<{ failed_pins: number }>(
      `UPDATE staff SET failed_pins = failed_pins + 1,
         locked_until = CASE WHEN failed_pins + 1 >= $2 THEN now() + make_interval(mins => $3) END
       WHERE id = $1 RETURNING failed_pins`,
      [staffId, MAX_FAILED, LOCK_MINUTES],
    );
    const left = MAX_FAILED - (u.rows[0]?.failed_pins ?? 0);
    throw new AppError(
      401,
      'bad_pin',
      left > 0
        ? `Wrong PIN. ${left} tr${left === 1 ? 'y' : 'ies'} left.`
        : 'Wrong PIN. Locked for 15 minutes.',
    );
  }
  await db.query(
    'UPDATE staff SET failed_pins = 0, locked_until = NULL, last_active_at = now() WHERE id = $1',
    [staffId],
  );
  return { id: s.id, name: s.name, role: s.role, phone: s.phone };
}

export async function createSession(db: Db, staffId: string, hours: number): Promise<string> {
  const token = newToken();
  await db.query(
    `INSERT INTO sessions (token_hash, staff_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))`,
    [hashToken(token), staffId, hours],
  );
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  return token;
}

export async function endSession(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

export function makeAuthHook(db: Db) {
  return async function authenticate(req: FastifyRequest): Promise<void> {
    const token = req.cookies[COOKIE];
    if (!token) throw unauthorized();
    const r = await db.query<Staff>(
      `UPDATE sessions se SET last_seen_at = now()
         FROM staff s
        WHERE se.token_hash = $1 AND se.expires_at > now() AND s.id = se.staff_id AND s.active
        RETURNING s.id, s.name, s.role, s.phone`,
      [hashToken(token)],
    );
    const staff = r.rows[0];
    if (!staff) throw unauthorized();
    req.staff = staff;
  };
}

export function me(req: FastifyRequest): Staff {
  if (!req.staff) throw unauthorized();
  return req.staff;
}

export function requirePerm(req: FastifyRequest, perm: Permission): Staff {
  const s = me(req);
  if (!can(s.role, perm)) throw forbidden();
  return s;
}

/**
 * For a cashier action that needs a manager or admin: they pick their name and enter their PIN
 * on the same screen. Returns the approver.
 */
export async function approve(
  db: Queryable,
  approval: { staffId: string; pin: string } | undefined,
  perm: Permission,
  what: string,
): Promise<Staff> {
  if (!approval) throw new AppError(403, 'needs_approval', `${what} needs a manager or admin PIN`);
  const s = await checkPin(db, approval.staffId, approval.pin);
  if (!can(s.role, perm)) throw forbidden(`${s.name} cannot approve this`);
  return s;
}

export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  secure: boolean,
  hours: number,
): void {
  reply.setCookie(COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
    maxAge: hours * 3600,
  });
}
