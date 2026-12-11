import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, PERMISSIONS } from '@pasal/shared';
import { tx, type Db } from '../db.js';
import { badRequest, conflict } from '../errors.js';
import { hashPin, isWeakPin } from '../pin.js';
import type { Env } from '../env.js';
import {
  checkPin,
  COOKIE,
  createSession,
  endSession,
  me,
  setSessionCookie,
  type Staff,
} from '../auth.js';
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
    return {
      shop: shop.rows[0] ?? { name: 'Pasal', tagline: '' },
      staff: r.rows,
      needsSetup: r.rows.length === 0,
    };
  });

  /** First start of a real (not demo) shop: name the shop and create the admin. */
  app.post(
    '/api/setup',
    { config: { public: true, rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = parse(
        z.object({
          shopName: z.string().trim().min(1).max(80),
          tagline: z.string().trim().max(80).default(''),
          adminName: z.string().trim().min(1).max(80),
          pin: pinSchema,
        }),
        req.body,
      );
      if (isWeakPin(body.pin))
        throw badRequest('Choose a PIN that is harder to guess than 1234 or 0000');
      const staff = await tx(db, async (c) => {
        await c.query('LOCK TABLE staff IN EXCLUSIVE MODE');
        const any = await c.query('SELECT 1 FROM staff LIMIT 1');
        if (any.rows[0]) throw conflict('This shop is already set up');
        await c.query(
          `INSERT INTO shop (id, name, tagline) VALUES (1, $1, $2)
           ON CONFLICT (id) DO UPDATE SET name = $1, tagline = $2`,
          [body.shopName, body.tagline],
        );
        const r = await c.query<Staff>(
          "INSERT INTO staff (name, role, pin_hash) VALUES ($1, 'admin', $2) RETURNING id, name, role, phone",
          [body.adminName, await hashPin(body.pin)],
        );
        await audit(c, r.rows[0]!.id, 'setup', 'shop', null, { shopName: body.shopName });
        return r.rows[0]!;
      });
      const token = await createSession(db, staff.id, env.SESSION_HOURS);
      setSessionCookie(reply, token, env.cookieSecure, env.SESSION_HOURS);
      return { staff };
    },
  );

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
