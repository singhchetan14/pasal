import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CASH_TOLERANCE, NOTES } from '@pasal/shared';
import { tx, type Db } from '../db.js';
import { COOKIE, endSession, requirePerm } from '../auth.js';
import { audit } from '../audit.js';
import { drawerSummary } from '../shift.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { paisa, parse, uuid } from '../validate.js';

const TODAY = `(date_trunc('day', now() AT TIME ZONE 'Asia/Kathmandu') AT TIME ZONE 'Asia/Kathmandu')`;

export function homeRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/home', async (req) => {
    requirePerm(req, 'reports');
    const sales = await db.query(
      `SELECT COALESCE(sum(total), 0)::bigint AS total, count(*)::int AS bills,
              COALESCE(sum(total) FILTER (WHERE method = 'cash'), 0)::bigint AS cash,
              COALESCE(sum(total) FILTER (WHERE method <> 'cash'), 0)::bigint AS online,
              COALESCE((SELECT sum(quantity)::int FROM sale_lines l JOIN sales s2 ON s2.id = l.sale_id WHERE s2.created_at >= ${TODAY}), 0) AS items
         FROM sales WHERE created_at >= ${TODAY}`,
    );
    const rets = await db.query(
      `SELECT count(*)::int AS n, COALESCE(sum(balance) FILTER (WHERE balance > 0), 0)::bigint AS refunded
         FROM returns WHERE created_at >= ${TODAY}`,
    );
    const stock = await db.query(
      `SELECT count(*) FILTER (WHERE v.on_hand <= 2)::int AS needs, count(*) FILTER (WHERE v.on_hand = 0)::int AS out
         FROM variants v JOIN products p ON p.id = v.product_id WHERE p.active`,
    );
    const latest = await db.query(
      `SELECT s.id, s.bill_no, s.created_at, s.total, c.name AS customer, st.name AS staff
         FROM sales s JOIN staff st ON st.id = s.staff_id LEFT JOIN customers c ON c.id = s.customer_id
        ORDER BY s.created_at DESC LIMIT 6`,
    );
    // Running low: sizes with 1–2 left, then products with nothing left (shown once as "All sizes").
    const running = await db.query(
      `WITH t AS (SELECT product_id, sum(on_hand) AS total FROM variants GROUP BY product_id)
       (SELECT p.id AS product_id, p.name, p.kind, co.name AS colour, v.size, v.on_hand
          FROM variants v JOIN products p ON p.id = v.product_id JOIN colours co ON co.id = v.colour_id
          JOIN t ON t.product_id = p.id
         WHERE p.active AND t.total > 0 AND v.on_hand <= 2
         ORDER BY v.on_hand DESC, (SELECT -count(*) FROM stock_moves m WHERE m.variant_id = v.id AND m.kind = 'sale'), p.name
         LIMIT 4)
       UNION ALL
       (SELECT p.id, p.name, p.kind, NULL, NULL, 0
          FROM products p JOIN t ON t.product_id = p.id WHERE p.active AND t.total = 0 ORDER BY p.name LIMIT 2)`,
    );
    const onShift = await db.query(
      `SELECT st.id, st.name, st.role, min(se.created_at) AS since,
              (SELECT count(*)::int FROM sales s WHERE s.staff_id = st.id AND s.created_at >= ${TODAY}) AS bills
         FROM sessions se JOIN staff st ON st.id = se.staff_id
        WHERE se.expires_at > now() AND se.created_at >= ${TODAY} AND st.role <> 'admin'
        GROUP BY st.id ORDER BY since`,
    );
    const drawer = await drawerSummary(db);
    return {
      sales: sales.rows[0],
      returns: rets.rows[0],
      stock: stock.rows[0],
      drawer,
      latest: latest.rows,
      runningLow: running.rows,
      onShift: onShift.rows,
    };
  });

  app.get('/api/shift', async (req) => {
    requirePerm(req, 'cashdown');
    const drawer = await drawerSummary(db);
    const takers = await db.query(
      "SELECT id, name, role FROM staff WHERE active AND role IN ('admin', 'manager') ORDER BY role, name",
    );
    return { drawer, handOverTo: takers.rows };
  });

  /** Cash down: count the drawer, hand over the cash, keep some for tomorrow. */
  app.post('/api/shift/close', async (req, reply) => {
    const staff = requirePerm(req, 'cashdown');
    const input = parse(
      z.object({
        shiftId: uuid,
        notes: z.record(z.string(), z.number().int().min(0).max(100000)),
        coins: paisa.default(0),
        handedTo: uuid,
        keepForNext: paisa,
        note: z.string().trim().max(300).default(''),
        logout: z.boolean().default(false),
      }),
      req.body,
    );
    const allowed = new Set(NOTES.map(String));
    let counted = input.coins;
    for (const [k, n] of Object.entries(input.notes)) {
      if (!allowed.has(k)) throw badRequest(`Unknown note ${k}`);
      counted += Number(k) * n;
    }
    if (input.keepForNext > counted) throw badRequest('You cannot keep more than you counted');
    const result = await tx(db, async (c) => {
      const sh = await c.query(
        'SELECT id FROM shifts WHERE id = $1 AND closed_at IS NULL FOR UPDATE',
        [input.shiftId],
      );
      if (!sh.rows[0]) throw conflict('This shift is already closed');
      const taker = await c.query(
        "SELECT name FROM staff WHERE id = $1 AND active AND role IN ('admin', 'manager')",
        [input.handedTo],
      );
      if (!taker.rows[0]) throw notFound('Admin or manager');
      const d = await drawerSummary(c);
      if (d.shiftId !== input.shiftId)
        throw conflict('The drawer changed. Reload and count again.');
      const diff = counted - d.expected;
      if (Math.abs(diff) > CASH_TOLERANCE && input.note.length < 3) {
        throw badRequest('The count is off by more than Rs 10. Add a note to explain it.');
      }
      await c.query(
        `UPDATE shifts SET closed_at = now(), closed_by = $2, expected_cash = $3, counted_cash = $4, denominations = $5,
           handed_to = $6, handed_over = $7, kept_for_next = $8, note = $9 WHERE id = $1`,
        [
          input.shiftId,
          staff.id,
          d.expected,
          counted,
          JSON.stringify({ ...input.notes, coins: input.coins }),
          input.handedTo,
          counted - input.keepForNext,
          input.keepForNext,
          input.note,
        ],
      );
      await audit(c, staff.id, 'cash_down', 'shift', input.shiftId, {
        expected: d.expected,
        counted,
        diff,
        handedTo: input.handedTo,
      });
      return {
        expected: d.expected,
        counted,
        diff,
        handedOver: counted - input.keepForNext,
        kept: input.keepForNext,
      };
    });
    if (input.logout) {
      await endSession(db, req.cookies[COOKIE]);
      reply.clearCookie(COOKIE, { path: '/' });
    }
    return result;
  });
}
