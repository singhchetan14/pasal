/**
 * Demo data for a shoe and clothing shop in Kathmandu: 30 products, 40 customers, staff with
 * PINs, three weeks of sales and deliveries. All stock goes through the ledger, so the demo
 * history is as consistent as real use. Dates are relative to today.
 *
 * Runs only on an empty database (no staff yet).
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { computeBill, NOTES } from '@pasal/shared';
import { tx, type Db, type Tx } from './db.js';
import { hashPin } from './pin.js';
import { applyMoves } from './stock.js';
import { createProduct } from './routes/catalog.js';

export const DEMO_PINS = { Ram: '2468', Mina: '1357', Anita: '1470', Sunil: '2580', Bimal: '3690' };

const SHOES: [string, number, number, string[], string[]][] = [
  // name, price (Rs), cost (Rs), colours, sizes
  [
    'Everyday Runner',
    3450,
    2400,
    ['Black', 'White', 'Navy'],
    ['38', '39', '40', '41', '42', '43', '44'],
  ],
  ['Trail Runner Pro', 4950, 3500, ['Grey', 'Olive'], ['39', '40', '41', '42', '43', '44']],
  [
    'Classic Canvas Low',
    1850,
    1100,
    ['White', 'Red', 'Black'],
    ['36', '37', '38', '39', '40', '41', '42', '43'],
  ],
  ['Leather Oxford', 5800, 4100, ['Black', 'Brown'], ['39', '40', '41', '42', '43', '44']],
  ['Chelsea Boot', 6500, 4600, ['Tan', 'Black'], ['39', '40', '41', '42', '43', '44']],
  ['Slip-on Loafer', 3200, 2200, ['Brown', 'Navy'], ['39', '40', '41', '42', '43']],
  ['School Shoe', 1650, 1050, ['Black'], ['36', '37', '38', '39', '40', '41', '42']],
  ['Ladies Ballet Flat', 1950, 1250, ['Black', 'Beige', 'Pink'], ['36', '37', '38', '39', '40']],
  ['Sports Sandal', 1450, 900, ['Black', 'Grey'], ['38', '39', '40', '41', '42', '43', '44']],
  ['Waterproof Hiking Boot', 7900, 5600, ['Brown', 'Grey'], ['39', '40', '41', '42', '43', '44']],
  ['High-top Sneaker', 3650, 2500, ['White', 'Black'], ['38', '39', '40', '41', '42', '43']],
  ['Ladies Block Heel', 2850, 1900, ['Black', 'Tan'], ['36', '37', '38', '39', '40']],
  ['Kids Velcro Sneaker', 1550, 950, ['Blue', 'Pink'], ['36', '37', '38']],
  ['Formal Derby', 4600, 3200, ['Black'], ['39', '40', '41', '42', '43', '44']],
  ['Court Sneaker', 3850, 2650, ['White', 'Green'], ['38', '39', '40', '41', '42', '43']],
];

const CLOTHES: [string, number, number, string[], string[]][] = [
  ['Cotton Crew T-shirt', 750, 420, ['White', 'Black', 'Maroon'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Polo Shirt', 1450, 900, ['Navy', 'White', 'Green'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Formal Shirt', 1850, 1150, ['White', 'Blue'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Hooded Sweatshirt', 2450, 1600, ['Grey', 'Black', 'Navy'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Slim Fit Jeans', 2650, 1700, ['Blue', 'Black'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Chino Trousers', 2250, 1450, ['Beige', 'Navy', 'Olive'], ['S', 'M', 'L', 'XL']],
  ['Kurta Suruwal Set', 3800, 2500, ['Cream', 'Maroon'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Puffer Jacket', 5500, 3800, ['Black', 'Navy', 'Olive'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Track Pants', 1650, 1000, ['Black', 'Grey'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Wool Sweater', 2200, 1400, ['Maroon', 'Grey', 'Navy'], ['S', 'M', 'L', 'XL']],
  ['Ladies Kurti', 1950, 1200, ['Pink', 'Yellow', 'Blue'], ['S', 'M', 'L', 'XL']],
  ['Denim Jacket', 3950, 2700, ['Blue'], ['S', 'M', 'L', 'XL']],
  ['Thermal Inner Set', 1200, 750, ['Black', 'Grey'], ['S', 'M', 'L', 'XL', 'XXL']],
  ['Cargo Shorts', 1350, 850, ['Olive', 'Beige'], ['S', 'M', 'L', 'XL']],
  ['Cotton Pyjama Set', 1550, 950, ['Navy', 'Maroon'], ['S', 'M', 'L', 'XL', 'XXL']],
];

const CUSTOMERS: [string, string, string][] = [
  ['Sita Maharjan', '9841234567', 'Patan'],
  ['Aarav Shrestha', '9851076432', 'Baneshwor'],
  ['Ramesh Thapa', '9803118920', 'Kalanki'],
  ['Anjali Karki', '9818552014', 'Koteshwor'],
  ['Bikash Gurung', '9841907713', 'Chabahil'],
  ['Pooja Tamang', '9860224581', 'Boudha'],
  ['Suman Adhikari', '9849331276', 'Kirtipur'],
  ['Nisha Rai', '9813640098', 'Lazimpat'],
  ['Prakash Bhattarai', '9851112349', 'Maharajgunj'],
  ['Kabita Lama', '9803776512', 'Boudha'],
  ['Rajesh Khadka', '9841458830', 'Balaju'],
  ['Sunita Basnet', '9818090217', 'Thamel'],
  ['Dipesh Manandhar', '9849665401', 'Kirtipur'],
  ['Manisha Shakya', '9841552390', 'Jhamsikhel'],
  ['Hari Prasad Poudel', '9851203344', 'Sinamangal'],
  ['Gita Joshi', '9803442187', 'Naxal'],
  ['Kiran Magar', '9860118845', 'Gongabu'],
  ['Sarita Dahal', '9849021765', 'Kalimati'],
  ['Binod Pandey', '9841870023', 'Swayambhu'],
  ['Asmita KC', '9818334109', 'Bhaktapur'],
  ['Roshan Bajracharya', '9851447728', 'Asan'],
  ['Laxmi Sapkota', '9803560092', 'Tokha'],
  ['Nabin Chaudhary', '9861205583', 'Satdobato'],
  ['Pramila Ghimire', '9841309946', 'Budhanilkantha'],
  ['Sanjay Rana', '9849778201', 'Lalitpur'],
  ['Rita Shrestha', '9851661138', 'New Road'],
  ['Ashok Tuladhar', '9803221476', 'Indrachowk'],
  ['Srijana Neupane', '9818775320', 'Kapan'],
  ['Deepak Bista', '9841026659', 'Thankot'],
  ['Kamala Thapa Magar', '9860493317', 'Sitapaila'],
  ['Utsav Pradhan', '9849104582', 'Sanepa'],
  ['Bimala Acharya', '9851338804', 'Dillibazar'],
  ['Saroj Lamichhane', '9803887415', 'Samakhusi'],
  ['Puja Sharma', '9841662207', 'Battisputali'],
  ['Mohan Kunwar', '9818203396', 'Imadol'],
  ['Shristi Malla', '9861770541', 'Jawalakhel'],
  ['Arjun Subedi', '9849556120', 'Mulpani'],
  ['Kusum Bhandari', '9851009273', 'Gwarko'],
  ['Niraj Karmacharya', '9803315698', 'Thimi'],
  ['Elina Gurung', '9841781430', 'Kupondole'],
];

/** Small deterministic random generator, so every demo looks the same. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A moment on a Nepal calendar day `daysAgo` days before today, at hh:mm Nepal time. */
function npt(daysAgo: number, hh: number, mm: number): Date {
  const now = new Date();
  const nepal = new Date(now.getTime() + 345 * 60000);
  const day = Date.UTC(
    nepal.getUTCFullYear(),
    nepal.getUTCMonth(),
    nepal.getUTCDate() - daysAgo,
    hh,
    mm,
  );
  return new Date(day - 345 * 60000);
}

interface V {
  id: string;
  product: string;
  colour: string;
  size: string;
  price: number;
  cost: number;
  final: number;
}

export async function seedIfEmpty(
  db: Db,
  log: (m: string) => void = console.log,
): Promise<boolean> {
  const has = await db.query('SELECT 1 FROM staff LIMIT 1');
  if (has.rows[0]) return false;
  await tx(db, (c) => seed(c));
  log('demo data added');
  return true;
}

async function seed(c: Tx): Promise<void> {
  const rand = rng(2083);
  const pick = <T>(a: T[]): T => a[Math.floor(rand() * a.length)]!;

  await c.query(
    `INSERT INTO shop (id, name, tagline, address, opening_cash, return_days)
     VALUES (1, 'Pasal', 'Himal Shoes & Fashion', 'New Road, Kathmandu', 500000, 15)
     ON CONFLICT (id) DO NOTHING`,
  );

  const staff: Record<string, string> = {};
  const people: [string, string, string, string, boolean][] = [
    ['Ram', 'Ram Shrestha', 'admin', '9851004412', true],
    ['Mina', 'Mina Rai', 'manager', '9841662190', true],
    ['Anita', 'Anita Gurung', 'cashier', '9803551287', true],
    ['Sunil', 'Sunil Tamang', 'cashier', '9818330945', true],
    ['Bimal', 'Bimal Karki', 'cashier', '9860117730', false],
  ];
  for (const [key, name, role, phone, active] of people) {
    const pin =
      process.env[`SEED_PIN_${key.toUpperCase()}`] ?? DEMO_PINS[key as keyof typeof DEMO_PINS];
    const r = await c.query<{ id: string }>(
      `INSERT INTO staff (name, role, phone, pin_hash, active, created_at, last_active_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        name,
        role,
        phone,
        await hashPin(pin),
        active,
        npt(30, 9, 0),
        active ? npt(0, 9, 0) : npt(39, 17, 0),
      ],
    );
    staff[key] = r.rows[0]!.id;
  }
  const ram = staff.Ram!;

  // Products, with the counts the shop should end up with today.
  const variants: V[] = [];
  const DESIGN_RUNNER: Record<string, number[]> = {
    Black: [3, 5, 0, 6, 4, 2, 1],
    White: [2, 4, 5, 5, 4, 3, 2],
    Navy: [1, 2, 3, 4, 4, 3, 1],
  };
  const all = [
    ...SHOES.map((s) => ({ kind: 'shoes' as const, s })),
    ...CLOTHES.map((s) => ({ kind: 'clothing' as const, s })),
  ];
  for (const { kind, s } of all) {
    const [name, price, cost, colours, sizes] = s;
    const id = await createProduct(c, ram, {
      name,
      kind,
      sizes,
      colours: colours.map((n) => ({ name: n })),
      price: price * 100,
      cost: cost * 100,
    });
    await c.query('UPDATE products SET created_at = $2, updated_at = $2 WHERE id = $1', [
      id,
      npt(23, 10, 0),
    ]);
    const vs = await c.query<{ id: string; colour: string; size: string }>(
      `SELECT v.id, co.name AS colour, v.size FROM variants v JOIN colours co ON co.id = v.colour_id
        WHERE v.product_id = $1 ORDER BY co.position, v.size`,
      [id],
    );
    for (const v of vs.rows) {
      let final: number;
      if (name === 'Everyday Runner') final = DESIGN_RUNNER[v.colour]![sizes.indexOf(v.size)]!;
      else if (name === 'Thermal Inner Set') final = 0;
      else if (name === 'Court Sneaker' && v.colour === 'White' && v.size === '41') final = 1;
      else if (name === 'Wool Sweater' && v.colour === 'Maroon' && v.size === 'M') final = 0;
      else if (name === 'Hooded Sweatshirt' && v.colour === 'Navy' && v.size === 'XXL') final = 2;
      else {
        const r = rand();
        final =
          r < 0.015
            ? 0
            : r < 0.12
              ? 1 + Math.floor(rand() * 2)
              : kind === 'shoes'
                ? 3 + Math.floor(rand() * 5)
                : 4 + Math.floor(rand() * 9);
      }
      variants.push({
        id: v.id,
        product: name,
        colour: v.colour,
        size: v.size,
        price: price * 100,
        cost: cost * 100,
        final,
      });
    }
  }
  const byName = (p: string, colour: string, size: string) =>
    variants.find((v) => v.product === p && v.colour === colour && v.size === size)!;

  // Customers.
  const customers: string[] = [];
  for (const [i, [name, phone, area]] of CUSTOMERS.entries()) {
    const r = await c.query<{ id: string }>(
      'INSERT INTO customers (name, phone, area, created_at) VALUES ($1, $2, $3, $4) RETURNING id',
      [name, phone, area, npt(i < 34 ? 60 + i : 3 + (i - 34), 12, 0)],
    );
    customers.push(r.rows[0]!.id);
  }

  // Plan three weeks of bills (day 22 ago … today). Bill #1012 is Sita's from the design.
  type Bill = {
    at: Date;
    staff: string;
    customer: string | null;
    lines: { v: V; q: number }[];
    discount: number;
    method: 'cash' | 'esewa' | 'fonepay' | 'card';
  };
  const bills: Bill[] = [];
  const cashiers = ['Anita', 'Sunil'];
  const sellable = variants.filter((v) => v.product !== 'Everyday Runner' || v.final > 0);
  const addRandom = (daysAgo: number, hh: number, mm: number) => {
    const n = rand() < 0.6 ? 1 : rand() < 0.75 ? 2 : 3;
    const lines: { v: V; q: number }[] = [];
    for (let i = 0; i < n; i++) {
      const v = pick(sellable);
      if (!lines.some((l) => l.v.id === v.id))
        lines.push({ v, q: v.price < 100000 && rand() < 0.3 ? 2 : 1 });
    }
    const m = rand();
    bills.push({
      at: npt(daysAgo, hh, mm),
      staff: staff[pick(cashiers)]!,
      customer: rand() < 0.65 ? pick(customers) : null,
      lines,
      discount: rand() < 0.15 ? 5000 : 0,
      method: m < 0.55 ? 'cash' : m < 0.75 ? 'esewa' : m < 0.9 ? 'fonepay' : 'card',
    });
  };
  for (let i = 0; i < 11; i++) addRandom(22 - Math.floor(i * 1.2), 11 + (i % 6), (i * 17) % 60);
  bills.push({
    at: npt(8, 15, 20),
    staff: staff.Anita!,
    customer: customers[0]!,
    lines: [
      { v: byName('Everyday Runner', 'Black', '42'), q: 1 },
      { v: byName('Cotton Crew T-shirt', 'White', 'L'), q: 2 },
      { v: byName('Hooded Sweatshirt', 'Grey', 'XL'), q: 1 },
    ],
    discount: 20000,
    method: 'cash',
  });
  for (let d = 7; d >= 1; d--)
    for (let i = 0; i < 4 + (d % 2); i++) addRandom(d, 10 + i * 2, (d * 13 + i * 7) % 60);
  // Today: bills spread over the last few hours, never in the future.
  const now = Date.now();
  for (let i = 6; i >= 1; i--) {
    addRandom(0, 0, 0);
    bills[bills.length - 1]!.at = new Date(now - i * 25 * 60000);
  }

  // How much each size sells, so opening stock covers it.
  const sold = new Map<string, number>();
  for (const b of bills) for (const l of b.lines) sold.set(l.v.id, (sold.get(l.v.id) ?? 0) + l.q);

  // Deliveries: opening stock 23 days ago, then three top-ups. Top-ups never exceed today's
  // count, so stock is never negative at any point in the past.
  const topUps: { daysAgo: number; ref: string; note: string; share: number }[] = [
    { daysAgo: 16, ref: 'Delivery bill 2190', note: '', share: 0.3 },
    { daysAgo: 9, ref: 'Festival restock', note: 'Tihar stock', share: 0.2 },
    { daysAgo: 3, ref: 'Delivery bill 2219', note: 'Winter stock', share: 0.25 },
  ];
  const plan = new Map<string, number[]>();
  for (const v of variants) {
    const parts = topUps.map((t) => Math.floor(v.final * t.share));
    let used = 0;
    const capped = parts.map((p) => {
      const q = Math.min(p, v.final - used);
      used += q;
      return q;
    });
    plan.set(v.id, capped);
  }

  type Ev = { at: Date; run: () => Promise<void> };
  const events: Ev[] = [];
  const receipt = (at: Date, ref: string, note: string, lines: { v: V; q: number }[]) =>
    events.push({
      at,
      run: async () => {
        const items = lines.reduce((a, l) => a + l.q, 0);
        if (items === 0) return;
        const r = await c.query<{ id: string }>(
          `INSERT INTO stock_receipts (received_on, reference, note, staff_id, items, value_at_cost, created_at)
           VALUES (($1::timestamptz AT TIME ZONE 'Asia/Kathmandu')::date, $2, $3, $4, $5, $6, $1) RETURNING id`,
          [at, ref, note, ram, items, lines.reduce((a, l) => a + l.q * l.v.cost, 0)],
        );
        await applyMoves(
          c,
          ram,
          lines
            .filter((l) => l.q > 0)
            .map((l) => ({
              variantId: l.v.id,
              delta: l.q,
              kind: 'stock_in' as const,
              receiptId: r.rows[0]!.id,
              unitCost: l.v.cost,
              note: ref,
              at,
            })),
        );
      },
    });
  receipt(
    npt(23, 9, 15),
    'Opening stock',
    'Counted when we started using Pasal',
    variants.map((v) => ({
      v,
      q: v.final + (sold.get(v.id) ?? 0) - plan.get(v.id)!.reduce((a, b) => a + b, 0),
    })),
  );
  topUps.forEach((t, i) =>
    receipt(
      npt(t.daysAgo, 9, 30),
      t.ref,
      t.note,
      variants.map((v) => ({ v, q: plan.get(v.id)![i]! })),
    ),
  );

  // One drawer shift per day: opened by the first bill, closed at 6 PM with an exact count.
  const shiftFor = new Map<string, string>();
  const dayKey = (d: Date) => new Date(d.getTime() + 345 * 60000).toISOString().slice(0, 10);
  // Each past day's shift closes at 6 PM with a perfect count; today's stays open.
  const closeShift = async (key: string, shiftId: string) => {
    const exp = await c.query<{ v: number }>(
      "SELECT (500000 + COALESCE(sum(total) FILTER (WHERE method = 'cash'), 0))::bigint AS v FROM sales WHERE shift_id = $1",
      [shiftId],
    );
    const expected = exp.rows[0]!.v;
    const closeAt = new Date(Date.parse(`${key}T18:00:00+05:45`));
    const notes: Record<string, number> = {};
    let left = expected;
    for (const n of NOTES) {
      notes[String(n)] = Math.floor(left / n);
      left -= notes[String(n)]! * n;
    }
    notes.coins = left;
    await c.query(
      `UPDATE shifts SET closed_at = $2, closed_by = staff_id, expected_cash = $3::bigint, counted_cash = $3::bigint, denominations = $4,
         handed_to = $5, handed_over = $3::bigint - 500000, kept_for_next = 500000 WHERE id = $1`,
      [shiftId, closeAt, expected, JSON.stringify(notes), ram],
    );
  };
  let openKey: string | null = null;
  for (const b of bills) {
    events.push({
      at: b.at,
      run: async () => {
        const key = dayKey(b.at);
        let shiftId = shiftFor.get(key);
        if (!shiftId) {
          if (openKey) await closeShift(openKey, shiftFor.get(openKey)!);
          openKey = key;
          const r = await c.query<{ id: string }>(
            'INSERT INTO shifts (staff_id, opening_cash, opened_at) VALUES ($1, 500000, $2) RETURNING id',
            [b.staff, new Date(b.at.getTime() - 60 * 60000)],
          );
          shiftId = r.rows[0]!.id;
          shiftFor.set(key, shiftId);
        }
        const bill = computeBill(
          b.lines.map((l) => ({ quantity: l.q, unitPrice: l.v.price })),
          b.discount,
        );
        const cashReceived = b.method === 'cash' ? Math.ceil(bill.total / 50000) * 50000 : null;
        const s = await c.query<{ id: string }>(
          `INSERT INTO sales (customer_id, staff_id, shift_id, subtotal, discount, total, vat, method, cash_received, discount_approved_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [
            b.customer,
            b.staff,
            shiftId,
            bill.subtotal,
            bill.discount,
            bill.total,
            bill.vat,
            b.method,
            cashReceived,
            b.discount > 10000 ? ram : null,
            b.at,
          ],
        );
        let n = 1;
        for (const [i, l] of bill.lines.entries()) {
          await c.query(
            `INSERT INTO sale_lines (sale_id, line_no, variant_id, quantity, unit_price, gross, discount_share, net)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              s.rows[0]!.id,
              n++,
              b.lines[i]!.v.id,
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
          b.staff,
          b.lines.map((l) => ({
            variantId: l.v.id,
            delta: -l.q,
            kind: 'sale' as const,
            saleId: s.rows[0]!.id,
            at: b.at,
          })),
        );
      },
    });
  }

  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const e of events) await e.run();
  if (openKey && openKey !== dayKey(new Date())) await closeShift(openKey, shiftFor.get(openKey)!);

  // Staff who are "on shift" today.
  for (const [k, hh] of [
    ['Anita', 9],
    ['Sunil', 12],
  ] as const) {
    await c.query(
      `INSERT INTO sessions (token_hash, staff_id, created_at, expires_at, last_seen_at)
       VALUES (encode(sha256(gen_random_uuid()::text::bytea), 'hex'), $1, LEAST($2, now()), now() + interval '8 hours', now())`,
      [staff[k], npt(0, hh, 0)],
    );
  }
  await c.query(
    "INSERT INTO audit_log (staff_id, action, entity, data) VALUES ($1, 'seed', 'shop', '{\"demo\": true}')",
    [ram],
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { loadEnv } = await import('./env.js');
  const { createPool } = await import('./db.js');
  const { migrate } = await import('./migrate.js');
  const env = loadEnv();
  const db = createPool(env.DATABASE_URL, env.DATABASE_SSL);
  await migrate(db);
  const done = await seedIfEmpty(db);
  if (!done) console.log('database already has staff; demo data not added');
  else console.log('demo PINs:', DEMO_PINS);
  await db.end();
}
