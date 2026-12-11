import type { FastifyInstance } from 'fastify';
import { createPool, type Db } from '../db.js';
import { loadEnv } from '../env.js';
import { migrate } from '../migrate.js';
import { buildApp } from '../app.js';
import { seedIfEmpty, DEMO_PINS } from '../seed.js';

export const TEST_DB =
  process.env.TEST_DATABASE_URL ?? 'postgres://pasal:pasal@localhost:5432/pasal_test';

export interface Ctx {
  db: Db;
  app: FastifyInstance;
  staff: Record<string, string>;
}

export async function setup(): Promise<Ctx> {
  const db = createPool(TEST_DB);
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db, () => undefined);
  await seedIfEmpty(db, () => undefined);
  const app = await buildApp(
    db,
    loadEnv({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, LOGIN_RATE_LIMIT: '10000' }),
  );
  const r = await db.query<{ id: string; name: string }>('SELECT id, name FROM staff');
  const staff = Object.fromEntries(r.rows.map((s) => [s.name.split(' ')[0]!, s.id]));
  return { db, app, staff };
}

export async function login(ctx: Ctx, who: keyof typeof DEMO_PINS): Promise<string> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { 'x-pasal': '1' },
    payload: { staffId: ctx.staff[who], pin: DEMO_PINS[who] },
  });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  const c = res.cookies.find((x) => x.name === 'pasal_session');
  return `pasal_session=${c!.value}`;
}

export function client(ctx: Ctx, cookie: string) {
  const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => {
    const res = await ctx.app.inject({
      method,
      url,
      headers: { cookie, 'x-pasal': '1' },
      payload: payload as object | undefined,
    });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  return {
    get: (url: string) => call('GET', url),
    post: (url: string, body: unknown) => call('POST', url, body),
    patch: (url: string, body: unknown) => call('PATCH', url, body),
  };
}

export async function variant(db: Db, product: string, colour: string, size: string) {
  const r = await db.query<{ id: string; on_hand: number; price: number }>(
    `SELECT v.id, v.on_hand, p.price FROM variants v JOIN colours co ON co.id = v.colour_id JOIN products p ON p.id = v.product_id
      WHERE p.name = $1 AND co.name = $2 AND v.size = $3`,
    [product, colour, size],
  );
  return r.rows[0]!;
}
