import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { allSizes, colourHex, productCode, sortSizes, type Kind } from '@pasal/shared';
import { tx, type Db, type Tx } from '../db.js';
import { me, requirePerm } from '../auth.js';
import { audit } from '../audit.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { paisa, parse, uuid } from '../validate.js';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const colourIn = z.object({ name: z.string().trim().min(1).max(40), hex: hex.optional() });
const photoIn = z
  .string()
  .max(1_500_000)
  .regex(/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/, 'Photo must be an image');

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['shoes', 'clothing']),
  sizes: z.array(z.string()).min(1).max(20),
  colours: z.array(colourIn).min(1).max(12),
  price: paisa.min(1),
  cost: paisa.nullable().optional(),
  barcode: z.string().trim().min(3).max(40).nullable().optional(),
  photo: photoIn.nullable().optional(),
});

const updateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  price: paisa.min(1).optional(),
  cost: paisa.nullable().optional(),
  barcode: z.string().trim().min(3).max(40).nullable().optional(),
  addSizes: z.array(z.string()).max(20).optional(),
  addColours: z.array(colourIn).max(12).optional(),
  photo: photoIn.nullable().optional(),
  active: z.boolean().optional(),
});

function decodePhoto(dataUrl: string): { mime: string; data: Buffer } {
  const m = /^data:(image\/(?:webp|jpeg|png));base64,(.+)$/.exec(dataUrl);
  if (!m) throw badRequest('Photo must be an image');
  const data = Buffer.from(m[2]!, 'base64');
  if (data.length > 1_048_576) throw badRequest('Photo is too large (over 1 MB)');
  return { mime: m[1]!, data };
}

function checkSizes(kind: Kind, sizes: string[]): string[] {
  const allowed = allSizes(kind);
  for (const s of sizes)
    if (!allowed.includes(s)) throw badRequest(`Size ${s} is not a ${kind} size`);
  return sortSizes(kind, [...new Set(sizes)]);
}

async function addColoursAndVariants(
  c: Tx,
  productId: string,
  colours: { name: string; hex?: string }[],
  sizes: string[],
): Promise<void> {
  const pos = await c.query<{ n: number }>(
    'SELECT COALESCE(max(position) + 1, 0)::int AS n FROM colours WHERE product_id = $1',
    [productId],
  );
  let p = pos.rows[0]?.n ?? 0;
  for (const col of colours) {
    await c.query(
      `INSERT INTO colours (product_id, name, hex, position) VALUES ($1, $2, $3, $4)
       ON CONFLICT (product_id, name) DO NOTHING`,
      [productId, col.name, col.hex ?? colourHex(col.name), p++],
    );
  }
  // Every colour × size has a box, even when it starts at zero.
  await c.query(
    `INSERT INTO variants (product_id, colour_id, size)
     SELECT $1, co.id, s FROM colours co CROSS JOIN unnest($2::text[]) AS s WHERE co.product_id = $1
     ON CONFLICT (colour_id, size) DO NOTHING`,
    [productId, sizes],
  );
}

export async function createProduct(
  c: Tx,
  staffId: string,
  input: z.infer<typeof createSchema>,
): Promise<string> {
  const sizes = checkSizes(input.kind, input.sizes);
  const seq = input.kind === 'shoes' ? 'product_shoes_seq' : 'product_clothing_seq';
  const n = await c.query<{ n: number }>(`SELECT nextval('${seq}')::int AS n`);
  const code = productCode(input.kind, n.rows[0]!.n);
  const r = await c.query<{ id: string }>(
    `INSERT INTO products (code, name, kind, price, cost, sizes, barcode, has_photo)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      code,
      input.name,
      input.kind,
      input.price,
      input.cost ?? null,
      sizes,
      input.barcode ?? null,
      Boolean(input.photo),
    ],
  );
  const id = r.rows[0]!.id;
  await addColoursAndVariants(c, id, input.colours, sizes);
  if (input.photo) {
    const ph = decodePhoto(input.photo);
    await c.query('INSERT INTO product_photos (product_id, mime, data) VALUES ($1, $2, $3)', [
      id,
      ph.mime,
      ph.data,
    ]);
  }
  await audit(c, staffId, 'create', 'product', id, { code, name: input.name, price: input.price });
  return id;
}

export async function productDetail(db: Db | Tx, id: string) {
  const p = await db.query(
    `SELECT id, code, name, kind, price, cost, sizes, barcode, has_photo, active,
            extract(epoch FROM updated_at)::bigint AS version
       FROM products WHERE id = $1`,
    [id],
  );
  const product = p.rows[0];
  if (!product) throw notFound('Product');
  const colours = await db.query(
    'SELECT id, name, hex FROM colours WHERE product_id = $1 ORDER BY position, name',
    [id],
  );
  const variants = await db.query(
    'SELECT id, colour_id, size, on_hand FROM variants WHERE product_id = $1',
    [id],
  );
  const stats = await db.query<{ sold_month: number }>(
    `SELECT COALESCE(-sum(m.delta), 0)::int AS sold_month
       FROM stock_moves m JOIN variants v ON v.id = m.variant_id
      WHERE v.product_id = $1 AND m.kind = 'sale'
        AND m.created_at >= (date_trunc('month', now() AT TIME ZONE 'Asia/Kathmandu') AT TIME ZONE 'Asia/Kathmandu')`,
    [id],
  );
  const last = await db.query(
    `SELECT m.created_at, m.kind, s.bill_no, r.credit_no
       FROM stock_moves m JOIN variants v ON v.id = m.variant_id
       LEFT JOIN sales s ON s.id = m.sale_id LEFT JOIN returns r ON r.id = m.return_id
      WHERE v.product_id = $1 ORDER BY m.id DESC LIMIT 1`,
    [id],
  );
  const total = variants.rows.reduce((a, v) => a + (v.on_hand as number), 0);
  return {
    ...product,
    colours: colours.rows,
    variants: variants.rows,
    total,
    value: total * (product.price as number),
    soldThisMonth: stats.rows[0]?.sold_month ?? 0,
    lastChange: last.rows[0] ?? null,
  };
}

export function catalogRoutes(app: FastifyInstance, db: Db) {
  app.get('/api/products', async (req) => {
    me(req);
    const q = parse(
      z.object({
        q: z.string().max(80).optional(),
        kind: z.enum(['shoes', 'clothing']).optional(),
        filter: z.enum(['low', 'out']).optional(),
        size: z.string().max(4).optional(),
      }),
      req.query,
    );
    const r = await db.query(
      `WITH agg AS (
         SELECT v.product_id,
                sum(v.on_hand)::int AS total,
                count(*) FILTER (WHERE v.on_hand BETWEEN 1 AND 2)::int AS low,
                count(*) FILTER (WHERE v.on_hand = 0)::int AS out,
                bool_or(v.size = $4 AND v.on_hand > 0) AS has_size
           FROM variants v GROUP BY v.product_id)
       SELECT p.id, p.code, p.name, p.kind, p.price, p.sizes, p.has_photo, p.barcode,
              COALESCE(a.total, 0) AS total, COALESCE(a.low, 0) AS low, COALESCE(a.out, 0) AS out,
              (SELECT json_agg(json_build_object('id', co.id, 'name', co.name, 'hex', co.hex) ORDER BY co.position, co.name)
                 FROM colours co WHERE co.product_id = p.id) AS colours
         FROM products p LEFT JOIN agg a ON a.product_id = p.id
        WHERE p.active
          AND ($1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.code ILIKE $1 || '%' OR p.barcode = $1)
          AND ($2::text IS NULL OR p.kind = $2)
          AND ($3::text IS NULL OR ($3 = 'low' AND a.low > 0) OR ($3 = 'out' AND a.out > 0))
          AND ($4::text IS NULL OR a.has_size)
        ORDER BY p.kind DESC, p.code`,
      [q.q?.trim() || null, q.kind ?? null, q.filter ?? null, q.size ?? null],
    );
    const counts = await db.query(
      `SELECT count(*)::int AS all,
              count(*) FILTER (WHERE kind = 'shoes')::int AS shoes,
              count(*) FILTER (WHERE kind = 'clothing')::int AS clothing,
              (SELECT count(*)::int FROM variants v JOIN products p2 ON p2.id = v.product_id WHERE p2.active AND v.on_hand BETWEEN 1 AND 2) AS low,
              (SELECT count(*)::int FROM variants v JOIN products p2 ON p2.id = v.product_id WHERE p2.active AND v.on_hand = 0) AS out
         FROM products WHERE active`,
    );
    return { products: r.rows, counts: counts.rows[0] };
  });

  app.get('/api/products/:id', async (req) => {
    me(req);
    const { id } = parse(z.object({ id: uuid }), req.params);
    return productDetail(db, id);
  });

  app.get('/api/products/:id/photo', async (req, reply) => {
    me(req);
    const { id } = parse(z.object({ id: uuid }), req.params);
    const r = await db.query<{ mime: string; data: Buffer; updated_at: Date }>(
      'SELECT mime, data, updated_at FROM product_photos WHERE product_id = $1',
      [id],
    );
    const ph = r.rows[0];
    if (!ph) throw notFound('Photo');
    const etag = `"${ph.updated_at.getTime()}"`;
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply
      .header('Content-Type', ph.mime)
      .header('Cache-Control', 'private, max-age=86400')
      .header('ETag', etag)
      .send(ph.data);
  });

  app.post('/api/products', async (req) => {
    const staff = requirePerm(req, 'products.edit');
    const input = parse(createSchema, req.body);
    try {
      const id = await tx(db, (c) => createProduct(c, staff.id, input));
      return productDetail(db, id);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw conflict('That barcode is already used');
      throw e;
    }
  });

  app.patch('/api/products/:id', async (req) => {
    const staff = requirePerm(req, 'products.edit');
    const { id } = parse(z.object({ id: uuid }), req.params);
    const input = parse(updateSchema, req.body);
    await tx(db, async (c) => {
      const cur = await c.query<{ kind: Kind; sizes: string[]; price: number; name: string }>(
        'SELECT kind, sizes, price, name FROM products WHERE id = $1 FOR UPDATE',
        [id],
      );
      const p = cur.rows[0];
      if (!p) throw notFound('Product');
      const sizes = input.addSizes ? checkSizes(p.kind, [...p.sizes, ...input.addSizes]) : p.sizes;
      await c.query(
        `UPDATE products SET name = COALESCE($2, name), price = COALESCE($3, price),
           cost = CASE WHEN $4::boolean THEN $5 ELSE cost END,
           barcode = CASE WHEN $6::boolean THEN $7 ELSE barcode END,
           sizes = $8, active = COALESCE($9, active), updated_at = now()
         WHERE id = $1`,
        [
          id,
          input.name ?? null,
          input.price ?? null,
          input.cost !== undefined,
          input.cost ?? null,
          input.barcode !== undefined,
          input.barcode ?? null,
          sizes,
          input.active ?? null,
        ],
      );
      if (input.addColours?.length || input.addSizes?.length) {
        await addColoursAndVariants(c, id, input.addColours ?? [], sizes);
      }
      if (input.photo !== undefined) {
        if (input.photo === null) {
          await c.query('DELETE FROM product_photos WHERE product_id = $1', [id]);
          await c.query('UPDATE products SET has_photo = false WHERE id = $1', [id]);
        } else {
          const ph = decodePhoto(input.photo);
          await c.query(
            `INSERT INTO product_photos (product_id, mime, data) VALUES ($1, $2, $3)
             ON CONFLICT (product_id) DO UPDATE SET mime = $2, data = $3, updated_at = now()`,
            [id, ph.mime, ph.data],
          );
          await c.query('UPDATE products SET has_photo = true WHERE id = $1', [id]);
        }
      }
      await audit(c, staff.id, 'update', 'product', id, {
        ...input,
        photo: input.photo === undefined ? undefined : Boolean(input.photo),
        before: { name: p.name, price: p.price },
      });
    });
    return productDetail(db, id);
  });
}
