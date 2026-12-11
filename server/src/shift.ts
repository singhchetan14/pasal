import type { Db, Tx } from './db.js';

export interface ShiftRow {
  id: string;
  staff_id: string;
  opened_at: Date;
  opening_cash: number;
}

/** The open drawer shift, opening one if there is none. Opening cash is what was kept last time. */
export async function openShift(c: Tx, staffId: string): Promise<ShiftRow> {
  const existing = await c.query<ShiftRow>(
    'SELECT id, staff_id, opened_at, opening_cash FROM shifts WHERE closed_at IS NULL',
  );
  if (existing.rows[0]) return existing.rows[0];
  await c.query(
    `INSERT INTO shifts (staff_id, opening_cash)
     SELECT $1, COALESCE(
       (SELECT kept_for_next FROM shifts WHERE closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1),
       (SELECT opening_cash FROM shop WHERE id = 1), 0)
     ON CONFLICT ((true)) WHERE closed_at IS NULL DO NOTHING`,
    [staffId],
  );
  const r = await c.query<ShiftRow>(
    'SELECT id, staff_id, opened_at, opening_cash FROM shifts WHERE closed_at IS NULL',
  );
  return r.rows[0]!;
}

export interface DrawerSummary {
  shiftId: string | null;
  openedAt: string | null;
  openedBy: string | null;
  opening: number;
  cashSales: number;
  cashSalesCount: number;
  cashRefunds: number;
  cashRefundsCount: number;
  cashCollected: number; // customers paying the difference on exchanges
  expected: number;
  other: { method: string; amount: number }[];
}

/** What should be in the drawer now. */
export async function drawerSummary(db: Db | Tx): Promise<DrawerSummary> {
  const s = await db.query<{ id: string; opened_at: Date; opening_cash: number; name: string }>(
    `SELECT sh.id, sh.opened_at, sh.opening_cash, st.name FROM shifts sh JOIN staff st ON st.id = sh.staff_id
      WHERE sh.closed_at IS NULL`,
  );
  const shift = s.rows[0];
  if (!shift) {
    const next = await db.query<{ v: number }>(
      `SELECT COALESCE(
         (SELECT kept_for_next FROM shifts WHERE closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 1),
         (SELECT opening_cash FROM shop WHERE id = 1), 0) AS v`,
    );
    const opening = next.rows[0]?.v ?? 0;
    return {
      shiftId: null,
      openedAt: null,
      openedBy: null,
      opening,
      cashSales: 0,
      cashSalesCount: 0,
      cashRefunds: 0,
      cashRefundsCount: 0,
      cashCollected: 0,
      expected: opening,
      other: [],
    };
  }
  const sales = await db.query<{ method: string; n: number; total: number }>(
    `SELECT method, count(*)::int AS n, COALESCE(sum(total), 0)::bigint AS total FROM sales WHERE shift_id = $1 GROUP BY method`,
    [shift.id],
  );
  const rets = await db.query<{ method: string; out_n: number; out_sum: number; in_sum: number }>(
    `SELECT method,
            count(*) FILTER (WHERE balance > 0)::int AS out_n,
            COALESCE(sum(balance) FILTER (WHERE balance > 0), 0)::bigint AS out_sum,
            COALESCE(-sum(balance) FILTER (WHERE balance < 0), 0)::bigint AS in_sum
       FROM returns WHERE shift_id = $1 GROUP BY method`,
    [shift.id],
  );
  const cash = sales.rows.find((r) => r.method === 'cash');
  const cashRet = rets.rows.find((r) => r.method === 'cash');
  const cashSales = cash?.total ?? 0;
  const cashRefunds = cashRet?.out_sum ?? 0;
  const cashCollected = cashRet?.in_sum ?? 0;
  const other = ['esewa', 'fonepay', 'card'].map((m) => {
    const sv = sales.rows.find((r) => r.method === m)?.total ?? 0;
    const rv = rets.rows.find((r) => r.method === m);
    return { method: m, amount: sv - (rv?.out_sum ?? 0) + (rv?.in_sum ?? 0) };
  });
  return {
    shiftId: shift.id,
    openedAt: shift.opened_at.toISOString(),
    openedBy: shift.name,
    opening: shift.opening_cash,
    cashSales,
    cashSalesCount: cash?.n ?? 0,
    cashRefunds,
    cashRefundsCount: cashRet?.out_n ?? 0,
    cashCollected,
    expected: shift.opening_cash + cashSales - cashRefunds + cashCollected,
    other,
  };
}
