import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CASHIER_DISCOUNT_LIMIT,
  can,
  computeBill,
  unitShare,
  vatFromInclusive,
} from '@pasal/shared';
import { tx, type Db, type Tx } from '../db.js';
import { approve, me, requirePerm } from '../auth.js';
import { audit } from '../audit.js';
import { applyMoves, lockVariants } from '../stock.js';
import { openShift } from '../shift.js';
import { badRequest, conflict, forbidden, notFound } from '../errors.js';
import { approvalSchema, method, paisa, parse, uuid } from '../validate.js';

const saleSchema = z.object({
  customerId: uuid.nullable().optional(),
  lines: z
    .array(z.object({ variantId: uuid, quantity: z.number().int().min(1).max(100) }))
    .min(1)
    .max(100),
  discount: paisa.default(0),
  method,
  cashReceived: paisa.nullable().optional(),
  approval: approvalSchema,
  idempotencyKey: uuid,
});

const returnSchema = z.object({
  saleId: uuid,
  lines: z
    .array(
      z.object({
        saleLineId: uuid,
        quantity: z.number().int().min(1).max(100),
        mode: z.enum(['refund', 'exchange']).default('refund'),
        restock: z.boolean().default(true),
      }),
    )
    .min(1)
    .max(100),
  exchange: z
    .array(z.object({ variantId: uuid, quantity: z.number().int().min(1).max(100) }))
    .max(100)
    .default([]),
  method: method.default('cash'),
  reason: z.string().trim().max(300).default(''),
  approval: approvalSchema,
  idempotencyKey: uuid,
});

export async function saleDetail(db: Db | Tx, id: string) {
  const s = await db.query(
    `SELECT s.id, s.bill_no, s.created_at, s.subtotal, s.discount, s.total, s.vat, s.method, s.cash_received,
            s.customer_id, c.name AS customer, c.phone AS customer_phone, st.name AS staff, ap.name AS discount_approved_by
       FROM sales s JOIN staff st ON st.id = s.staff_id
       LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN staff ap ON ap.id = s.discount_approved_by
      WHERE s.id = $1`,
    [id],
  );
  const sale = s.rows[0];
  if (!sale) throw notFound('Bill');
  const lines = await db.query(
    `SELECT l.id, l.line_no, l.variant_id, l.quantity, l.unit_price, l.gross, l.discount_share, l.net, l.returned_qty,
            v.size, co.name AS colour, p.id AS product_id, p.name AS product, p.kind, p.code
       FROM sale_lines l JOIN variants v ON v.id = l.variant_id JOIN colours co ON co.id = v.colour_id
       JOIN products p ON p.id = v.product_id
      WHERE l.sale_id = $1 ORDER BY l.line_no`,
    [id],
  );
  const returns = await db.query(
    `SELECT r.id, r.credit_no, r.created_at, r.balance, r.method FROM returns r WHERE r.sale_id = $1 ORDER BY r.created_at`,
    [id],
  );
  return {
    ...sale,
    change:
      sale.method === 'cash' && sale.cash_received != null ? sale.cash_received - sale.total : null,
    lines: lines.rows.map((l) => ({
      ...l,
      // What one more unit would refund, given what has come back already.
      next_unit_refund:
        l.returned_qty < l.quantity ? unitShare(l.net, l.quantity, l.returned_qty, 1) : 0,
    })),
    returns: returns.rows,
  };
}

export function salesRoutes(app: FastifyInstance, db: Db) {
  app.post('/api/sales', async (req) => {
    const staff = requirePerm(req, 'sell');
    const input = parse(saleSchema, req.body);

    const repeat = await db.query('SELECT id FROM sales WHERE idempotency_key = $1', [
      input.idempotencyKey,
    ]);
    if (repeat.rows[0]) return saleDetail(db, repeat.rows[0].id);

    // Same size listed twice: add them up.
    const qty = new Map<string, number>();
    for (const l of input.lines) qty.set(l.variantId, (qty.get(l.variantId) ?? 0) + l.quantity);

    // PINs are checked outside the transaction so a wrong PIN still counts towards the lockout.
    let approvedBy: string | null = null;
    if (input.discount > CASHIER_DISCOUNT_LIMIT && !can(staff.role, 'discount')) {
      approvedBy = (await approve(db, input.approval, 'discount', 'A discount over Rs 100')).id;
    }

    const id = await tx(db, async (c) => {
      const variants = await lockVariants(c, [...qty.keys()]);
      const lines = [...qty.entries()].map(([variantId, quantity]) => {
        const v = variants.get(variantId)!;
        if (!v.active) throw badRequest(`${v.product} is no longer sold`);
        return { variantId, quantity, unitPrice: v.price };
      });
      const bill = computeBill(lines, input.discount);

      if (input.method === 'cash') {
        if (input.cashReceived == null) throw badRequest('Enter the cash received');
        if (input.cashReceived < bill.total)
          throw badRequest('Cash received is less than the total');
      }
      if (input.customerId) {
        const cu = await c.query('SELECT 1 FROM customers WHERE id = $1', [input.customerId]);
        if (!cu.rows[0]) throw notFound('Customer');
      }
      const shift = await openShift(c, staff.id);
      const s = await c.query<{ id: string; bill_no: number }>(
        `INSERT INTO sales (customer_id, staff_id, shift_id, subtotal, discount, total, vat, method, cash_received, discount_approved_by, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, bill_no`,
        [
          input.customerId ?? null,
          staff.id,
          shift.id,
          bill.subtotal,
          bill.discount,
          bill.total,
          bill.vat,
          input.method,
          input.method === 'cash' ? input.cashReceived : null,
          approvedBy,
          input.idempotencyKey,
        ],
      );
      const sale = s.rows[0]!;
      let n = 1;
      for (const l of bill.lines) {
        await c.query(
          `INSERT INTO sale_lines (sale_id, line_no, variant_id, quantity, unit_price, gross, discount_share, net)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            sale.id,
            n++,
            (l as { variantId?: string }).variantId,
            l.quantity,
            l.unitPrice,
            l.gross,
            l.discountShare,
            l.net,
          ],
        );
      }
      await applyMoves(
        c,
        staff.id,
        lines.map((l) => ({
          variantId: l.variantId,
          delta: -l.quantity,
          kind: 'sale' as const,
          saleId: sale.id,
        })),
      );
      await audit(c, staff.id, 'sale', 'sale', sale.id, {
        bill: sale.bill_no,
        total: bill.total,
        discount: bill.discount,
        method: input.method,
        approvedBy,
      });
      return sale.id;
    }).catch((e) => {
      if (
        (e as { code?: string }).code === '23505' &&
        String((e as Error).message).includes('idempotency')
      ) {
        return db
          .query('SELECT id FROM sales WHERE idempotency_key = $1', [input.idempotencyKey])
          .then((r) => r.rows[0].id as string);
      }
      throw e;
    });
    return saleDetail(db, id);
  });

  app.get('/api/sales', async (req) => {
    const staff = me(req);
    const q = parse(
      z.object({
        limit: z.coerce.number().int().min(1).max(200).default(20),
        day: z.iso.date().optional(),
        mine: z.enum(['true', 'false']).optional(),
      }),
      req.query,
    );
    const mineOnly = !can(staff.role, 'reports') || q.mine === 'true';
    const r = await db.query(
      `SELECT s.id, s.bill_no, s.created_at, s.total, s.method, c.name AS customer, st.name AS staff,
              (SELECT sum(quantity)::int FROM sale_lines WHERE sale_id = s.id) AS items
         FROM sales s JOIN staff st ON st.id = s.staff_id LEFT JOIN customers c ON c.id = s.customer_id
        WHERE ($1::date IS NULL OR (s.created_at AT TIME ZONE 'Asia/Kathmandu')::date = $1)
          AND ($2::uuid IS NULL OR s.staff_id = $2)
        ORDER BY s.created_at DESC LIMIT $3`,
      [q.day ?? null, mineOnly ? staff.id : null, q.limit],
    );
    return { sales: r.rows };
  });

  /** Find a bill for a return, by bill number. */
  app.get('/api/sales/lookup', async (req) => {
    requirePerm(req, 'sell');
    const q = parse(z.object({ bill: z.string().trim().max(12) }), req.query);
    const n = Number(q.bill.replace(/^#/, ''));
    if (!Number.isInteger(n) || n <= 0) throw badRequest('Type a bill number, like #1012');
    const r = await db.query<{ id: string }>('SELECT id FROM sales WHERE bill_no = $1', [n]);
    if (!r.rows[0]) throw notFound(`Bill #${n}`);
    const detail = await saleDetail(db, r.rows[0].id);
    const shop = await db.query<{ return_days: number }>(
      'SELECT return_days FROM shop WHERE id = 1',
    );
    const days = Math.floor((Date.now() - new Date(detail.created_at).getTime()) / 86400000);
    // Sizes of the same products, for exchanges.
    const productIds = [...new Set(detail.lines.map((l: { product_id: string }) => l.product_id))];
    const options = await db.query(
      `SELECT v.id, v.product_id, v.size, v.on_hand, co.name AS colour, co.hex, p.price
         FROM variants v JOIN colours co ON co.id = v.colour_id JOIN products p ON p.id = v.product_id
        WHERE v.product_id = ANY($1::uuid[]) ORDER BY co.position, v.size`,
      [productIds],
    );
    return {
      ...detail,
      daysAgo: days,
      returnDays: shop.rows[0]?.return_days ?? 15,
      withinWindow: days <= (shop.rows[0]?.return_days ?? 15),
      exchangeOptions: options.rows,
    };
  });

  app.get('/api/sales/:id', async (req) => {
    me(req);
    const { id } = parse(z.object({ id: uuid }), req.params);
    return saleDetail(db, id);
  });

  app.post('/api/returns', async (req) => {
    const staff = requirePerm(req, 'sell');
    const input = parse(returnSchema, req.body);
    const repeat = await db.query('SELECT id FROM returns WHERE idempotency_key = $1', [
      input.idempotencyKey,
    ]);
    if (repeat.rows[0]) return returnDetail(db, repeat.rows[0].id);

    let approvedBy: string | null = null;
    let approverRole: string | null = null;
    if (!can(staff.role, 'returns')) {
      const a = await approve(db, input.approval, 'returns', 'A return');
      approvedBy = a.id;
      approverRole = a.role;
    }

    const id = await tx(db, async (c) => {
      const sale = await c.query<{ id: string; bill_no: number; created_at: Date }>(
        'SELECT id, bill_no, created_at FROM sales WHERE id = $1',
        [input.saleId],
      );
      const s = sale.rows[0];
      if (!s) throw notFound('Bill');
      const shop = await c.query<{ return_days: number }>(
        'SELECT return_days FROM shop WHERE id = 1',
      );
      const days = (Date.now() - s.created_at.getTime()) / 86400000;
      if (days > (shop.rows[0]?.return_days ?? 15) + 1) {
        if (staff.role !== 'admin' && approverRole !== 'admin') {
          throw forbidden(
            `Bill #${s.bill_no} is past the return window. Only the admin can take it back.`,
          );
        }
      }
      const lines = await c.query<{
        id: string;
        variant_id: string;
        quantity: number;
        net: number;
        returned_qty: number;
      }>(
        'SELECT id, variant_id, quantity, net, returned_qty FROM sale_lines WHERE sale_id = $1 ORDER BY id FOR UPDATE',
        [s.id],
      );
      const byId = new Map(lines.rows.map((l) => [l.id, l]));
      const seen = new Set<string>();
      let returnedValue = 0;
      const back: {
        line: (typeof lines.rows)[number];
        qty: number;
        amount: number;
        mode: string;
        restock: boolean;
      }[] = [];
      for (const r of input.lines) {
        const line = byId.get(r.saleLineId);
        if (!line) throw badRequest('That item is not on this bill');
        if (seen.has(line.id)) throw badRequest('The same item is listed twice');
        seen.add(line.id);
        const left = line.quantity - line.returned_qty;
        if (r.quantity > left) throw conflict(`Only ${left} of that item can still come back`);
        const amount = unitShare(line.net, line.quantity, line.returned_qty, r.quantity);
        returnedValue += amount;
        back.push({ line, qty: r.quantity, amount, mode: r.mode, restock: r.restock });
      }
      // Items given in exchange are charged at today's price.
      const given = new Map<string, number>();
      for (const g of input.exchange)
        given.set(g.variantId, (given.get(g.variantId) ?? 0) + g.quantity);
      const variants = await lockVariants(c, [
        ...given.keys(),
        ...back.map((b) => b.line.variant_id),
      ]);
      let givenValue = 0;
      const givenLines = [...given.entries()].map(([variantId, quantity]) => {
        const v = variants.get(variantId)!;
        givenValue += v.price * quantity;
        return { variantId, quantity, unitPrice: v.price };
      });
      const balance = returnedValue - givenValue;
      const shift = await openShift(c, staff.id);
      const ret = await c.query<{ id: string; credit_no: number }>(
        `INSERT INTO returns (sale_id, staff_id, shift_id, approved_by, returned_value, given_value, balance, refund_vat, method, reason, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id, credit_no`,
        [
          s.id,
          staff.id,
          shift.id,
          approvedBy,
          returnedValue,
          givenValue,
          balance,
          balance > 0 ? vatFromInclusive(balance) : 0,
          input.method,
          input.reason,
          input.idempotencyKey,
        ],
      );
      const r = ret.rows[0]!;
      for (const b of back) {
        await c.query(
          'INSERT INTO return_lines (return_id, sale_line_id, quantity, amount, restock) VALUES ($1, $2, $3, $4, $5)',
          [r.id, b.line.id, b.qty, b.amount, b.restock],
        );
        await c.query('UPDATE sale_lines SET returned_qty = returned_qty + $2 WHERE id = $1', [
          b.line.id,
          b.qty,
        ]);
      }
      for (const g of givenLines) {
        await c.query(
          'INSERT INTO exchange_lines (return_id, variant_id, quantity, unit_price, amount) VALUES ($1, $2, $3, $4, $5)',
          [r.id, g.variantId, g.quantity, g.unitPrice, g.unitPrice * g.quantity],
        );
      }
      await applyMoves(c, staff.id, [
        ...back
          .filter((b) => b.restock)
          .map((b) => ({
            variantId: b.line.variant_id,
            delta: b.qty,
            kind: (b.mode === 'exchange' ? 'exchange_in' : 'return') as 'exchange_in' | 'return',
            returnId: r.id,
          })),
        ...givenLines.map((g) => ({
          variantId: g.variantId,
          delta: -g.quantity,
          kind: 'exchange_out' as const,
          returnId: r.id,
        })),
      ]);
      await audit(c, staff.id, 'return', 'return', r.id, {
        bill: s.bill_no,
        creditNote: r.credit_no,
        returnedValue,
        givenValue,
        balance,
        method: input.method,
        approvedBy,
      });
      return r.id;
    });
    return returnDetail(db, id);
  });

  app.get('/api/returns/:id', async (req) => {
    me(req);
    const { id } = parse(z.object({ id: uuid }), req.params);
    return returnDetail(db, id);
  });
}

export async function returnDetail(db: Db | Tx, id: string) {
  const r = await db.query(
    `SELECT r.id, r.credit_no, r.created_at, r.returned_value, r.given_value, r.balance, r.refund_vat, r.method, r.reason,
            s.bill_no, s.id AS sale_id, c.name AS customer, st.name AS staff, ap.name AS approved_by
       FROM returns r JOIN sales s ON s.id = r.sale_id JOIN staff st ON st.id = r.staff_id
       LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN staff ap ON ap.id = r.approved_by
      WHERE r.id = $1`,
    [id],
  );
  if (!r.rows[0]) throw notFound('Return');
  const back = await db.query(
    `SELECT rl.quantity, rl.amount, rl.restock, p.name AS product, co.name AS colour, v.size, p.kind
       FROM return_lines rl JOIN sale_lines l ON l.id = rl.sale_line_id JOIN variants v ON v.id = l.variant_id
       JOIN colours co ON co.id = v.colour_id JOIN products p ON p.id = v.product_id WHERE rl.return_id = $1`,
    [id],
  );
  const given = await db.query(
    `SELECT e.quantity, e.unit_price, e.amount, p.name AS product, co.name AS colour, v.size, p.kind
       FROM exchange_lines e JOIN variants v ON v.id = e.variant_id
       JOIN colours co ON co.id = v.colour_id JOIN products p ON p.id = v.product_id WHERE e.return_id = $1`,
    [id],
  );
  return { ...r.rows[0], back: back.rows, given: given.rows };
}
