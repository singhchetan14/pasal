import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can, normalisePhone } from '@pasal/shared';
import { tx, type Db } from '../db.js';
import { me, requirePerm } from '../auth.js';
import { audit } from '../audit.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { hashPin, isWeakPin } from '../pin.js';
import { paisa, parse, pinSchema, uuid } from '../validate.js';

const phone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalisePhone(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Enter a Nepal phone number, like 9841-234567' });
      return z.NEVER;
    }
    return n;
  });

const customerIn = z.object({
  name: z.string().trim().min(1).max(120),
  phone: phone.nullable().optional(),
  area: z.string().trim().max(60).default(''),
  note: z.string().trim().max(300).default(''),
});

const staffIn = z.object({
  name: z.string().trim().min(1).max(80),
  phone: phone.nullable().optional(),
  role: z.enum(['admin', 'manager', 'cashier']),
  pin: pinSchema,
});

const staffPatch = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  phone: phone.nullable().optional(),
  role: z.enum(['admin', 'manager', 'cashier']).optional(),
  pin: pinSchema.optional(),
  active: z.boolean().optional(),
});

const CUSTOMER_STATS = `
  SELECT c.id, c.name, c.phone, c.area, c.note, c.created_at,
         count(s.id)::int AS visits,
         (COALESCE(sum(s.total), 0) - COALESCE((SELECT sum(r.balance) FROM returns r JOIN sales s2 ON s2.id = r.sale_id WHERE s2.customer_id = c.id), 0))::bigint AS spent,
         max(s.created_at) AS last_visit
    FROM customers c LEFT JOIN sales s ON s.customer_id = c.id`;

export function peopleRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/customers', async (req) => {
    const staff = me(req);
    const q = parse(
      z.object({
        q: z.string().trim().max(60).optional(),
        filter: z.enum(['regulars', 'lapsed']).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(200),
      }),
      req.query,
    );
    // Cashiers can look people up to put them on a bill, nothing more.
    if (!can(staff.role, 'customers') && !q.q) return { customers: [], counts: null };
    const digits = q.q?.replace(/\D/g, '') ?? '';
    const r = await db.query(
      `${CUSTOMER_STATS}
        WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR ($2 <> '' AND c.phone LIKE '%' || $2 || '%'))
        GROUP BY c.id
       HAVING ($3::text IS NULL
               OR ($3 = 'regulars' AND count(s.id) >= 5)
               OR ($3 = 'lapsed' AND (max(s.created_at) IS NULL OR max(s.created_at) < now() - interval '60 days')))
        ORDER BY max(s.created_at) DESC NULLS LAST, c.name LIMIT $4`,
      [q.q || null, digits, q.filter ?? null, can(staff.role, 'customers') ? q.limit : 8],
    );
    const counts = await db.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE created_at >= date_trunc('month', now()))::int AS new_this_month
         FROM customers`,
    );
    return { customers: r.rows, counts: counts.rows[0] };
  });

  app.get('/api/customers/:id', async (req) => {
    requirePerm(req, 'customers');
    const { id } = parse(z.object({ id: uuid }), req.params);
    const r = await db.query(`${CUSTOMER_STATS} WHERE c.id = $1 GROUP BY c.id`, [id]);
    if (!r.rows[0]) throw notFound('Customer');
    const bills = await db.query(
      `SELECT s.id, s.bill_no, s.created_at, s.total,
              (SELECT sum(quantity)::int FROM sale_lines WHERE sale_id = s.id) AS items,
              (SELECT count(*)::int FROM returns r WHERE r.sale_id = s.id AND r.given_value = 0) AS refunds,
              (SELECT count(*)::int FROM returns r WHERE r.sale_id = s.id AND r.given_value > 0) AS exchanges
         FROM sales s WHERE s.customer_id = $1 ORDER BY s.created_at DESC LIMIT 50`,
      [id],
    );
    // Usual sizes: what they bought and kept most, latest first on ties.
    const sizes = await db.query<{ kind: string; size: string }>(
      `SELECT DISTINCT ON (p.kind) p.kind, v.size
         FROM (SELECT v.id AS variant_id, sum(l.quantity - l.returned_qty) AS kept, max(s.created_at) AS last
                 FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN variants v ON v.id = l.variant_id
                WHERE s.customer_id = $1 GROUP BY v.id
               UNION ALL
               SELECT e.variant_id, sum(e.quantity), max(r.created_at)
                 FROM exchange_lines e JOIN returns r ON r.id = e.return_id JOIN sales s ON s.id = r.sale_id
                WHERE s.customer_id = $1 GROUP BY e.variant_id) k
         JOIN variants v ON v.id = k.variant_id JOIN products p ON p.id = v.product_id
        WHERE k.kept > 0
        ORDER BY p.kind, k.last DESC`,
      [id],
    );
    return { ...r.rows[0], bills: bills.rows, usualSizes: sizes.rows };
  });

  app.post('/api/customers', async (req) => {
    const staff = requirePerm(req, 'sell');
    const input = parse(customerIn, req.body);
    try {
      const r = await db.query(
        'INSERT INTO customers (name, phone, area, note) VALUES ($1, $2, $3, $4) RETURNING id, name, phone, area',
        [input.name, input.phone ?? null, input.area, input.note],
      );
      await audit(db, staff.id, 'create', 'customer', r.rows[0].id, { name: input.name });
      return r.rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '23505')
        throw conflict('A customer with this phone already exists');
      throw e;
    }
  });

  app.patch('/api/customers/:id', async (req) => {
    const staff = requirePerm(req, 'customers');
    const { id } = parse(z.object({ id: uuid }), req.params);
    const input = parse(customerIn.partial(), req.body);
    const r = await db
      .query(
        `UPDATE customers SET name = COALESCE($2, name),
         phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
         area = COALESCE($5, area), note = COALESCE($6, note)
       WHERE id = $1 RETURNING id`,
        [
          id,
          input.name ?? null,
          input.phone !== undefined,
          input.phone ?? null,
          input.area ?? null,
          input.note ?? null,
        ],
      )
      .catch((e) => {
        if (e.code === '23505') throw conflict('A customer with this phone already exists');
        throw e;
      });
    if (!r.rows[0]) throw notFound('Customer');
    await audit(db, staff.id, 'update', 'customer', id, input);
    return { ok: true };
  });

  // ---- Staff (admin only) ----

  app.get('/api/staff', async (req) => {
    requirePerm(req, 'staff');
    const r = await db.query(
      `SELECT s.id, s.name, s.phone, s.role, s.active, s.last_active_at, s.created_at, (s.locked_until > now()) AS locked,
              EXISTS (SELECT 1 FROM sessions se WHERE se.staff_id = s.id AND se.expires_at > now()
                       AND se.last_seen_at > now() - interval '15 minutes') AS online
         FROM staff s ORDER BY s.active DESC, CASE s.role WHEN 'admin' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, s.name`,
    );
    return { staff: r.rows };
  });

  app.post('/api/staff', async (req) => {
    const admin = requirePerm(req, 'staff');
    const input = parse(staffIn, req.body);
    if (isWeakPin(input.pin))
      throw badRequest('Choose a PIN that is harder to guess than 1234 or 0000');
    const r = await db.query(
      'INSERT INTO staff (name, phone, role, pin_hash) VALUES ($1, $2, $3, $4) RETURNING id, name, role, phone',
      [input.name, input.phone ?? null, input.role, await hashPin(input.pin)],
    );
    await audit(db, admin.id, 'create', 'staff', r.rows[0].id, {
      name: input.name,
      role: input.role,
    });
    return r.rows[0];
  });

  app.patch('/api/staff/:id', async (req) => {
    const admin = requirePerm(req, 'staff');
    const { id } = parse(z.object({ id: uuid }), req.params);
    const input = parse(staffPatch, req.body);
    if (input.pin && isWeakPin(input.pin))
      throw badRequest('Choose a PIN that is harder to guess than 1234 or 0000');
    await tx(db, async (c) => {
      const cur = await c.query('SELECT role, active FROM staff WHERE id = $1 FOR UPDATE', [id]);
      if (!cur.rows[0]) throw notFound('Employee');
      const demoting = (input.role && input.role !== 'admin') || input.active === false;
      if (cur.rows[0].role === 'admin' && demoting) {
        const admins = await c.query(
          "SELECT count(*)::int AS n FROM staff WHERE role = 'admin' AND active AND id <> $1",
          [id],
        );
        if (admins.rows[0].n === 0) throw forbidden('The shop needs at least one active admin');
      }
      await c.query(
        `UPDATE staff SET name = COALESCE($2, name), phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
           role = COALESCE($5, role), active = COALESCE($6, active),
           pin_hash = COALESCE($7, pin_hash),
           failed_pins = CASE WHEN $7 IS NULL THEN failed_pins ELSE 0 END,
           locked_until = CASE WHEN $7 IS NULL THEN locked_until END
         WHERE id = $1`,
        [
          id,
          input.name ?? null,
          input.phone !== undefined,
          input.phone ?? null,
          input.role ?? null,
          input.active ?? null,
          input.pin ? await hashPin(input.pin) : null,
        ],
      );
      // Role change or deactivation logs them out everywhere.
      if (input.role || input.active === false || input.pin) {
        await c.query('DELETE FROM sessions WHERE staff_id = $1 AND staff_id <> $2', [
          id,
          admin.id,
        ]);
      }
      await audit(c, admin.id, 'update', 'staff', id, {
        ...input,
        pin: input.pin ? 'changed' : undefined,
      });
    });
    return { ok: true };
  });

  // ---- Shop settings ----

  app.patch('/api/settings', async (req) => {
    const admin = requirePerm(req, 'staff');
    const input = parse(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        tagline: z.string().trim().max(80).optional(),
        address: z.string().trim().max(120).optional(),
        pan: z.string().trim().max(20).optional(),
        opening_cash: paisa.optional(),
        return_days: z.number().int().min(0).max(365).optional(),
      }),
      req.body,
    );
    await db.query(
      `UPDATE shop SET name = COALESCE($1, name), tagline = COALESCE($2, tagline), address = COALESCE($3, address),
         pan = COALESCE($4, pan), opening_cash = COALESCE($5, opening_cash), return_days = COALESCE($6, return_days) WHERE id = 1`,
      [
        input.name ?? null,
        input.tagline ?? null,
        input.address ?? null,
        input.pan ?? null,
        input.opening_cash ?? null,
        input.return_days ?? null,
      ],
    );
    await audit(db, admin.id, 'update', 'settings', null, input);
    return { ok: true };
  });

  app.get('/api/audit', async (req) => {
    requirePerm(req, 'staff');
    const r = await db.query(
      `SELECT a.id, a.created_at, a.action, a.entity, a.entity_id, a.data, s.name AS staff
         FROM audit_log a LEFT JOIN staff s ON s.id = a.staff_id ORDER BY a.id DESC LIMIT 200`,
    );
    return { entries: r.rows };
  });
}
