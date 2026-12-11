import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { tx, type Db } from '../db.js';
import { me, requirePerm } from '../auth.js';
import { audit } from '../audit.js';
import { applyMoves, lockVariants } from '../stock.js';
import { badRequest } from '../errors.js';
import { paisa, parse, uuid } from '../validate.js';

const receiptSchema = z.object({
  receivedOn: z.iso.date(),
  reference: z.string().trim().max(80).default(''),
  note: z.string().trim().max(200).default(''),
  idempotencyKey: uuid.optional(),
  lines: z
    .array(
      z.object({
        variantId: uuid,
        quantity: z.number().int().min(1).max(1000),
        unitCost: paisa.nullable().optional(),
      }),
    )
    .min(1)
    .max(500),
});

const correctionSchema = z.object({
  note: z.string().trim().min(3, 'Say why the count is being corrected').max(200),
  counts: z
    .array(
      z.object({
        variantId: uuid,
        expectedBefore: z.number().int().min(0),
        newCount: z.number().int().min(0).max(100000),
      }),
    )
    .min(1)
    .max(500),
});

const HISTORY_SQL = `
  SELECT m.id, m.created_at, m.kind, m.delta, m.before_qty, m.after_qty, m.note, m.unit_cost,
         v.id AS variant_id, v.size, co.name AS colour, p.id AS product_id, p.name AS product, p.kind AS product_kind, p.code,
         s.bill_no, s.id AS sale_id, r.credit_no, r.id AS return_id, rs.bill_no AS return_bill_no,
         rc.reference AS receipt_ref, st.name AS staff
    FROM stock_moves m
    JOIN variants v ON v.id = m.variant_id
    JOIN colours co ON co.id = v.colour_id
    JOIN products p ON p.id = v.product_id
    JOIN staff st ON st.id = m.staff_id
    LEFT JOIN sales s ON s.id = m.sale_id
    LEFT JOIN returns r ON r.id = m.return_id
    LEFT JOIN sales rs ON rs.id = r.sale_id
    LEFT JOIN stock_receipts rc ON rc.id = m.receipt_id
   WHERE ($1::uuid IS NULL OR p.id = $1) AND ($2::uuid IS NULL OR v.id = $2)
   ORDER BY m.id DESC LIMIT $3`;

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheets from running formulas
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function stockRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/stock/history', async (req) => {
    me(req);
    const q = parse(
      z.object({
        productId: uuid.optional(),
        variantId: uuid.optional(),
        limit: z.coerce.number().int().min(1).max(500).default(50),
      }),
      req.query,
    );
    const r = await db.query(HISTORY_SQL, [q.productId ?? null, q.variantId ?? null, q.limit]);
    return { moves: r.rows };
  });

  app.get('/api/stock/history.csv', async (req, reply) => {
    requirePerm(req, 'reports');
    const q = parse(z.object({ productId: uuid.optional() }), req.query);
    const r = await db.query(HISTORY_SQL, [q.productId ?? null, null, 100000]);
    const head = [
      'when',
      'what',
      'product',
      'code',
      'colour',
      'size',
      'change',
      'before',
      'after',
      'bill',
      'credit_note',
      'reference',
      'note',
      'by',
    ];
    const lines = r.rows.map((m) =>
      [
        m.created_at,
        m.kind,
        m.product,
        m.code,
        m.colour,
        m.size,
        m.delta,
        m.before_qty,
        m.after_qty,
        m.bill_no ?? m.return_bill_no,
        m.credit_no,
        m.receipt_ref,
        m.note,
        m.staff,
      ]
        .map(csvCell)
        .join(','),
    );
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="stock-history.csv"')
      .send([head.join(','), ...lines].join('\n'));
  });

  app.get('/api/stock/receipts', async (req) => {
    me(req);
    const r = await db.query(
      `SELECT rc.id, rc.received_on, rc.reference, rc.note, rc.items, rc.value_at_cost, rc.created_at, st.name AS staff
         FROM stock_receipts rc JOIN staff st ON st.id = rc.staff_id ORDER BY rc.created_at DESC LIMIT 10`,
    );
    return { receipts: r.rows };
  });

  /** Add stock: every box goes up together, or nothing changes. */
  app.post('/api/stock/receipts', async (req) => {
    const staff = requirePerm(req, 'stock.add');
    const input = parse(receiptSchema, req.body);
    if (input.idempotencyKey) {
      const done = await db.query('SELECT id FROM stock_receipts WHERE idempotency_key = $1', [
        input.idempotencyKey,
      ]);
      if (done.rows[0]) return { id: done.rows[0].id, repeated: true };
    }
    const ids = input.lines.map((l) => l.variantId);
    if (new Set(ids).size !== ids.length) throw badRequest('The same size is listed twice');
    const result = await tx(db, async (c) => {
      const items = input.lines.reduce((a, l) => a + l.quantity, 0);
      const costKnown = input.lines.every((l) => l.unitCost != null);
      const value = costKnown
        ? input.lines.reduce((a, l) => a + l.quantity * (l.unitCost ?? 0), 0)
        : null;
      const r = await c.query<{ id: string }>(
        `INSERT INTO stock_receipts (received_on, reference, note, staff_id, items, value_at_cost, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          input.receivedOn,
          input.reference,
          input.note,
          staff.id,
          items,
          value,
          input.idempotencyKey ?? null,
        ],
      );
      const receiptId = r.rows[0]!.id;
      await applyMoves(
        c,
        staff.id,
        input.lines.map((l) => ({
          variantId: l.variantId,
          delta: l.quantity,
          kind: 'stock_in' as const,
          receiptId,
          unitCost: l.unitCost ?? null,
          note: input.reference,
        })),
      );
      await audit(c, staff.id, 'stock_in', 'stock_receipt', receiptId, {
        items,
        reference: input.reference,
      });
      return { id: receiptId, items };
    });
    return result;
  });

  /** Correct a count: the difference is recorded with a reason. History is never removed. */
  app.post('/api/stock/corrections', async (req) => {
    const staff = requirePerm(req, 'stock.correct');
    const input = parse(correctionSchema, req.body);
    const changes = input.counts.filter((x) => x.newCount !== x.expectedBefore);
    if (changes.length === 0) throw badRequest('No count was changed');
    return tx(db, async (c) => {
      await lockVariants(
        c,
        changes.map((x) => x.variantId),
      );
      await applyMoves(
        c,
        staff.id,
        changes.map((x) => ({
          variantId: x.variantId,
          delta: x.newCount - x.expectedBefore,
          expectedBefore: x.expectedBefore,
          kind: 'correction' as const,
          note: input.note,
        })),
      );
      await audit(c, staff.id, 'correct', 'stock', null, { note: input.note, changes });
      return { changed: changes.length };
    });
  });
}
