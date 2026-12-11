import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, login, setup, variant, type Ctx } from './harness.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.db.end();
});

async function ensureStock(product: string, colour: string, size: string, n: number) {
  const admin = client(ctx, await login(ctx, 'Ram'));
  const v = await variant(ctx.db, product, colour, size);
  if (v.on_hand !== n) {
    const r = await admin.post('/api/stock/corrections', {
      note: 'test setup',
      counts: [{ variantId: v.id, expectedBefore: v.on_hand, newCount: n }],
    });
    expect(r.status).toBe(200);
  }
  return variant(ctx.db, product, colour, size);
}

describe('log in with PIN', () => {
  it('lists who can log in, without PINs', async () => {
    const r = await ctx.app.inject({ url: '/api/auth/staff' });
    const body = JSON.parse(r.body);
    expect(body.staff.map((s: { name: string }) => s.name)).toContain('Anita Gurung');
    expect(r.body).not.toContain('pin');
    expect(body.staff.some((s: { name: string }) => s.name === 'Bimal Karki')).toBe(false);
  });

  it('locks a person out after five wrong PINs', async () => {
    const send = (pin: string) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-pasal': '1' },
        payload: { staffId: ctx.staff.Sunil, pin },
      });
    for (let i = 0; i < 4; i++) expect((await send('0000')).statusCode).toBe(401);
    const fifth = await send('0000');
    expect(fifth.statusCode).toBe(401);
    const right = await send('2580');
    expect(right.statusCode).toBe(423);
    await ctx.db.query('UPDATE staff SET failed_pins = 0, locked_until = NULL WHERE id = $1', [
      ctx.staff.Sunil,
    ]);
  });

  it('refuses requests without a session or without the app header', async () => {
    expect((await ctx.app.inject({ url: '/api/me' })).statusCode).toBe(401);
    const cookie = await login(ctx, 'Ram');
    const r = await ctx.app.inject({
      method: 'POST',
      url: '/api/customers',
      headers: { cookie },
      payload: { name: 'X' },
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('roles', () => {
  it('cashiers only sell, return with approval, and cash down', async () => {
    const cashier = client(ctx, await login(ctx, 'Anita'));
    expect((await cashier.get('/api/home')).status).toBe(403);
    expect((await cashier.get('/api/staff')).status).toBe(403);
    expect((await cashier.post('/api/stock/corrections', { note: 'x', counts: [] })).status).toBe(
      403,
    );
    expect((await cashier.get('/api/shift')).status).toBe(200);
    const me = await cashier.get('/api/me');
    expect(me.body.permissions).toEqual(['sell', 'cashdown']);
  });

  it('managers add and correct stock but cannot manage staff', async () => {
    const m = client(ctx, await login(ctx, 'Mina'));
    expect((await m.get('/api/home')).status).toBe(200);
    expect((await m.get('/api/staff')).status).toBe(403);
  });
});

describe('selling', () => {
  it('sells, takes stock down with a ledger entry and works out VAT', async () => {
    const v = await ensureStock('Everyday Runner', 'Black', '42', 4);
    const cashier = client(ctx, await login(ctx, 'Anita'));
    const r = await cashier.post('/api/sales', {
      lines: [{ variantId: v.id, quantity: 1 }],
      discount: 0,
      method: 'cash',
      cashReceived: 500000,
      idempotencyKey: randomUUID(),
    });
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(345000);
    expect(r.body.vat).toBe(39690); // Rs 396.90 from the design
    expect(r.body.change).toBe(155000);
    expect((await variant(ctx.db, 'Everyday Runner', 'Black', '42')).on_hand).toBe(3);
    const m = await ctx.db.query(
      'SELECT delta, before_qty, after_qty, kind FROM stock_moves WHERE sale_id = $1',
      [r.body.id],
    );
    expect(m.rows).toEqual([{ delta: -1, before_qty: 4, after_qty: 3, kind: 'sale' }]);
  });

  it('never sells more than is in the shop, and saves nothing then', async () => {
    const v = await ensureStock('Chelsea Boot', 'Tan', '41', 1);
    const other = await ensureStock('Chelsea Boot', 'Tan', '42', 3);
    const cashier = client(ctx, await login(ctx, 'Anita'));
    const before = await ctx.db.query('SELECT count(*)::int AS n FROM sales');
    const r = await cashier.post('/api/sales', {
      lines: [
        { variantId: other.id, quantity: 1 },
        { variantId: v.id, quantity: 2 },
      ],
      method: 'esewa',
      idempotencyKey: randomUUID(),
    });
    expect(r.status).toBe(409);
    expect(r.body.message).toContain('Only 1 left');
    expect((await variant(ctx.db, 'Chelsea Boot', 'Tan', '42')).on_hand).toBe(3);
    expect((await ctx.db.query('SELECT count(*)::int AS n FROM sales')).rows[0].n).toBe(
      before.rows[0].n,
    );
  });

  it('two tills selling the last pair: exactly one wins', async () => {
    const v = await ensureStock('Leather Oxford', 'Brown', '42', 1);
    const a = client(ctx, await login(ctx, 'Anita'));
    const b = client(ctx, await login(ctx, 'Sunil'));
    const sale = (c: typeof a) =>
      c.post('/api/sales', {
        lines: [{ variantId: v.id, quantity: 1 }],
        method: 'card',
        idempotencyKey: randomUUID(),
      });
    const results = await Promise.all([sale(a), sale(b)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await variant(ctx.db, 'Leather Oxford', 'Brown', '42')).on_hand).toBe(0);
  });

  it('a repeated request (same key) does not sell twice', async () => {
    const v = await ensureStock('Polo Shirt', 'Navy', 'M', 5);
    const c = client(ctx, await login(ctx, 'Anita'));
    const key = randomUUID();
    const body = {
      lines: [{ variantId: v.id, quantity: 1 }],
      method: 'fonepay',
      idempotencyKey: key,
    };
    const r1 = await c.post('/api/sales', body);
    const r2 = await c.post('/api/sales', body);
    expect(r2.body.bill_no).toBe(r1.body.bill_no);
    expect((await variant(ctx.db, 'Polo Shirt', 'Navy', 'M')).on_hand).toBe(4);
  });

  it('cashier discounts over Rs 100 need a manager PIN', async () => {
    const v = await ensureStock('Polo Shirt', 'White', 'L', 5);
    const c = client(ctx, await login(ctx, 'Anita'));
    const base = { lines: [{ variantId: v.id, quantity: 1 }], method: 'card' };
    expect(
      (await c.post('/api/sales', { ...base, discount: 10000, idempotencyKey: randomUUID() }))
        .status,
    ).toBe(200);
    const no = await c.post('/api/sales', {
      ...base,
      discount: 20000,
      idempotencyKey: randomUUID(),
    });
    expect(no.status).toBe(403);
    expect(no.body.error).toBe('needs_approval');
    const wrong = await c.post('/api/sales', {
      ...base,
      discount: 20000,
      approval: { staffId: ctx.staff.Mina, pin: '9999' },
      idempotencyKey: randomUUID(),
    });
    expect(wrong.status).toBe(401);
    const ok = await c.post('/api/sales', {
      ...base,
      discount: 20000,
      approval: { staffId: ctx.staff.Mina, pin: '1357' },
      idempotencyKey: randomUUID(),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.discount_approved_by).toBe('Mina Rai');
    await ctx.db.query('UPDATE staff SET failed_pins = 0 WHERE id = $1', [ctx.staff.Mina]);
  });
});

describe('returns and exchanges (bill #1012 from the design)', () => {
  it('refunds exactly what was paid after the bill discount, and moves stock precisely', async () => {
    const cashier = client(ctx, await login(ctx, 'Anita'));
    const bill = await cashier.get('/api/sales/lookup?bill=%231012');
    expect(bill.status).toBe(200);
    expect(bill.body.total).toBe(720000);
    const runner = bill.body.lines.find(
      (l: { product: string }) => l.product === 'Everyday Runner',
    );
    const tee = bill.body.lines.find(
      (l: { product: string }) => l.product === 'Cotton Crew T-shirt',
    );
    expect(runner.next_unit_refund).toBe(335676);
    expect(tee.next_unit_refund).toBe(72973);
    const eu43 = await ensureStock('Everyday Runner', 'Black', '43', 2);
    const eu42 = await variant(ctx.db, 'Everyday Runner', 'Black', '42');
    const teeV = await variant(ctx.db, 'Cotton Crew T-shirt', 'White', 'L');

    const body = {
      saleId: bill.body.id,
      lines: [
        { saleLineId: runner.id, quantity: 1, mode: 'exchange' },
        { saleLineId: tee.id, quantity: 1, mode: 'refund' },
      ],
      exchange: [{ variantId: eu43.id, quantity: 1 }],
      method: 'cash',
      reason: 'Shoe too small; T-shirt not needed',
      idempotencyKey: randomUUID(),
    };
    // A cashier needs a manager or admin to approve.
    expect((await cashier.post('/api/returns', body)).status).toBe(403);
    const r = await cashier.post('/api/returns', {
      ...body,
      approval: { staffId: ctx.staff.Ram, pin: '2468' },
    });
    expect(r.status).toBe(200);
    // Same price exchange: Rs 3,356.76 back, Rs 3,450 given. Customer pays the difference.
    expect(r.body.returned_value).toBe(335676 + 72973);
    expect(r.body.given_value).toBe(345000);
    expect(r.body.balance).toBe(335676 + 72973 - 345000);
    expect(r.body.approved_by).toBe('Ram Shrestha');
    expect((await variant(ctx.db, 'Everyday Runner', 'Black', '43')).on_hand).toBe(
      eu43.on_hand - 1,
    );
    expect((await variant(ctx.db, 'Everyday Runner', 'Black', '42')).on_hand).toBe(
      eu42.on_hand + 1,
    );
    expect((await variant(ctx.db, 'Cotton Crew T-shirt', 'White', 'L')).on_hand).toBe(
      teeV.on_hand + 1,
    );

    // The second T-shirt also refunds Rs 729.73, and nothing more can come back after that.
    const again = await cashier.get('/api/sales/lookup?bill=1012');
    const tee2 = again.body.lines.find(
      (l: { product: string }) => l.product === 'Cotton Crew T-shirt',
    );
    expect(tee2.next_unit_refund).toBe(72973);
    const admin = client(ctx, await login(ctx, 'Ram'));
    const r2 = await admin.post('/api/returns', {
      saleId: bill.body.id,
      lines: [{ saleLineId: tee.id, quantity: 1 }],
      method: 'cash',
      idempotencyKey: randomUUID(),
    });
    expect(r2.body.balance).toBe(72973);
    expect(r2.body.refund_vat).toBe(8395); // Rs 83.95
    const r3 = await admin.post('/api/returns', {
      saleId: bill.body.id,
      lines: [{ saleLineId: tee.id, quantity: 1 }],
      method: 'cash',
      idempotencyKey: randomUUID(),
    });
    expect(r3.status).toBe(409);
  });
});

describe('stock', () => {
  it('adds a delivery all together or not at all', async () => {
    const admin = client(ctx, await login(ctx, 'Mina'));
    const a = await variant(ctx.db, 'Track Pants', 'Black', 'M');
    const bad = await admin.post('/api/stock/receipts', {
      receivedOn: '2026-12-11',
      lines: [
        { variantId: a.id, quantity: 5 },
        { variantId: randomUUID(), quantity: 1 },
      ],
    });
    expect(bad.status).toBe(404);
    expect((await variant(ctx.db, 'Track Pants', 'Black', 'M')).on_hand).toBe(a.on_hand);
    const ok = await admin.post('/api/stock/receipts', {
      receivedOn: '2026-12-11',
      reference: 'Delivery bill 2231',
      lines: [{ variantId: a.id, quantity: 5, unitCost: 100000 }],
    });
    expect(ok.status).toBe(200);
    expect((await variant(ctx.db, 'Track Pants', 'Black', 'M')).on_hand).toBe(a.on_hand + 5);
  });

  it('refuses a correction if the count changed while someone was counting', async () => {
    const v = await ensureStock('Formal Shirt', 'Blue', 'L', 6);
    const admin = client(ctx, await login(ctx, 'Ram'));
    const r = await admin.post('/api/stock/corrections', {
      note: 'recount',
      counts: [{ variantId: v.id, expectedBefore: 5, newCount: 4 }],
    });
    expect(r.status).toBe(409);
    expect((await variant(ctx.db, 'Formal Shirt', 'Blue', 'L')).on_hand).toBe(6);
  });

  it('history can never be edited, and stock cannot change outside the ledger', async () => {
    await expect(ctx.db.query('UPDATE stock_moves SET delta = 5 WHERE id = 1')).rejects.toThrow(
      /append-only/,
    );
    await expect(ctx.db.query('DELETE FROM stock_moves WHERE id = 1')).rejects.toThrow(
      /append-only/,
    );
    await expect(ctx.db.query('UPDATE variants SET on_hand = on_hand + 1')).rejects.toThrow(
      /ledger/,
    );
    const drift = await ctx.db.query('SELECT * FROM stock_drift');
    expect(drift.rows).toEqual([]);
  });
});

describe('cash down', () => {
  it('works out what should be in the drawer and closes the shift', async () => {
    const cashier = client(ctx, await login(ctx, 'Anita'));
    const s = await cashier.get('/api/shift');
    const d = s.body.drawer;
    expect(d.expected).toBe(d.opening + d.cashSales - d.cashRefunds + d.cashCollected);
    // Count Rs 20 short with no note: refused. Under Rs 10: fine.
    const notes = { '100000': Math.floor(d.expected / 100000) };
    const rest = d.expected - notes['100000'] * 100000;
    const short = await cashier.post('/api/shift/close', {
      shiftId: d.shiftId,
      notes,
      coins: Math.max(0, rest - 2000),
      handedTo: ctx.staff.Ram,
      keepForNext: 500000,
    });
    expect(short.status).toBe(rest >= 2000 ? 400 : 200);
    if (short.status === 400) {
      const ok = await cashier.post('/api/shift/close', {
        shiftId: d.shiftId,
        notes,
        coins: rest - 27,
        handedTo: ctx.staff.Ram,
        keepForNext: 500000,
      });
      expect(ok.status).toBe(200);
      expect(ok.body.diff).toBe(-27);
    }
    const next = await cashier.get('/api/shift');
    expect(next.body.drawer.shiftId).toBeNull();
    expect(next.body.drawer.opening).toBe(500000);
  });
});

describe('staff', () => {
  it('admin adds a cashier who can then log in; weak PINs are refused', async () => {
    const admin = client(ctx, await login(ctx, 'Ram'));
    expect(
      (await admin.post('/api/staff', { name: 'Sabina Malla', role: 'cashier', pin: '1234' }))
        .status,
    ).toBe(400);
    const r = await admin.post('/api/staff', {
      name: 'Sabina Malla',
      phone: '9861-018452',
      role: 'cashier',
      pin: '4826',
    });
    expect(r.status).toBe(200);
    expect(r.body.phone).toBe('9861018452');
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-pasal': '1' },
      payload: { staffId: r.body.id, pin: '4826' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('keeps at least one admin', async () => {
    const admin = client(ctx, await login(ctx, 'Ram'));
    const r = await admin.patch(`/api/staff/${ctx.staff.Ram}`, { role: 'manager' });
    expect(r.status).toBe(403);
  });
});
