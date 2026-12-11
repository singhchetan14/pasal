import type { Tx } from './db.js';
import { conflict, notFound } from './errors.js';

export type MoveKind =
  'stock_in' | 'sale' | 'return' | 'exchange_in' | 'exchange_out' | 'correction';

export interface MoveInput {
  variantId: string;
  delta: number;
  kind: MoveKind;
  saleId?: string;
  returnId?: string;
  receiptId?: string;
  unitCost?: number | null;
  note?: string;
  /** For corrections: the count the person saw. If stock moved since, refuse. */
  expectedBefore?: number;
  /** Only for seeding demo history. */
  at?: Date;
}

export interface VariantRow {
  id: string;
  product_id: string;
  size: string;
  on_hand: number;
  colour: string;
  product: string;
  kind: 'shoes' | 'clothing';
  price: number;
  active: boolean;
}

/** Locks the variants (in a fixed order, so two tills never deadlock) and returns them by id. */
export async function lockVariants(c: Tx, ids: string[]): Promise<Map<string, VariantRow>> {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return new Map();
  const r = await c.query<VariantRow>(
    `SELECT v.id, v.product_id, v.size, v.on_hand, co.name AS colour, p.name AS product, p.kind, p.price, p.active
       FROM variants v JOIN colours co ON co.id = v.colour_id JOIN products p ON p.id = v.product_id
      WHERE v.id = ANY($1::uuid[]) ORDER BY v.id FOR UPDATE OF v`,
    [unique],
  );
  const map = new Map(r.rows.map((v) => [v.id, v]));
  for (const id of unique) if (!map.has(id)) throw notFound('That size');
  return map;
}

/**
 * Applies stock changes: one ledger row per change, with the count before and after.
 * Never lets a count go below zero. Must run inside a transaction.
 */
export async function applyMoves(c: Tx, staffId: string, moves: MoveInput[]): Promise<void> {
  const locked = await lockVariants(
    c,
    moves.map((m) => m.variantId),
  );
  for (const m of moves) {
    if (!Number.isInteger(m.delta) || m.delta === 0) continue;
    const v = locked.get(m.variantId)!;
    if (m.expectedBefore !== undefined && m.expectedBefore !== v.on_hand) {
      throw conflict(
        `${v.product} ${v.colour} ${v.size} changed to ${v.on_hand} while you were counting. Check it and try again.`,
        { variantId: v.id, onHand: v.on_hand },
      );
    }
    const after = v.on_hand + m.delta;
    if (after < 0) {
      throw conflict(`Only ${v.on_hand} left of ${v.product} · ${v.colour} · ${v.size}`, {
        variantId: v.id,
        onHand: v.on_hand,
      });
    }
    await c.query(
      `INSERT INTO stock_moves (variant_id, delta, before_qty, after_qty, kind, sale_id, return_id, receipt_id, unit_cost, note, staff_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12, now()))`,
      [
        v.id,
        m.delta,
        v.on_hand,
        after,
        m.kind,
        m.saleId ?? null,
        m.returnId ?? null,
        m.receiptId ?? null,
        m.unitCost ?? null,
        m.note ?? '',
        staffId,
        m.at ?? null,
      ],
    );
    await c.query('UPDATE variants SET on_hand = $2 WHERE id = $1', [v.id, after]);
    v.on_hand = after;
  }
}
