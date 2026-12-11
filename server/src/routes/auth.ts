import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, PERMISSIONS } from '@pasal/shared';
import type { Db } from '../db.js';
import type { Env } from '../env.js';
import { checkPin, COOKIE, createSession, endSession, me, setSessionCookie } from '../auth.js';
import { audit } from '../audit.js';
import { parse, pinSchema, uuid } from '../validate.js';

export function authRoutes(app: FastifyInstance, db: Db, env: Env) {
  /** Who can log in on this device ("Who is working?"). */
  app.get('/api/auth/staff', { config: { public: true } }, async () => {
    const r = await db.query(
      `SELECT s.id, s.name, s.role, (s.locked_until > now()) AS locked,
              EXISTS (SELECT 1 FROM sessions se WHERE se.staff_id = s.id AND se.expires_at > now()
                       AND se.last_seen_at > now() - interval '12 hours') AS on_shift
         FROM staff s WHERE s.active
        ORDER BY CASE s.role WHEN 'admin' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, s.name`,
    );
    const shop = await db.query('SELECT name, tagline FROM shop WHERE id = 1');
    return { shop: shop.rows[0] ?? { name: 'Pasal', tagline: '' }, staff: r.rows };
  });

  app.post(
    '/api/auth/login',
    {
      config: { public: true, rateLimit: { max: env.LOGIN_RATE_LIMIT, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const body = parse(z.object({ staffId: uuid, pin: pinSchema }), req.body);
      const staff = await checkPin(db, body.staffId, body.pin);
      const token = await createSession(db, staff.id, env.SESSION_HOURS);
      setSessionCookie(reply, token, env.cookieSecure, env.SESSION_HOURS);
      await audit(db, staff.id, 'login', 'staff', staff.id, { ip: req.ip });
      return { staff };
    },
  );

  app.post('/api/auth/logout', { config: { public: true } }, async (req, reply) => {
    await endSession(db, req.cookies[COOKIE]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    const staff = me(req);
    const shop = await db.query(
      'SELECT name, tagline, address, pan, opening_cash, return_days FROM shop WHERE id = 1',
    );
    const since = await db.query<{ since: Date }>(
      `SELECT min(created_at) AS since FROM sessions WHERE staff_id = $1
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu') AT TIME ZONE 'Asia/Kathmandu')`,
      [staff.id],
    );
    return {
      staff: { ...staff, since: since.rows[0]?.since ?? null },
      permissions: PERMISSIONS.filter((p) => can(staff.role, p)),
      shop: shop.rows[0],
    };
  });
}
