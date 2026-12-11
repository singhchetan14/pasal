import pg from 'pg';

// bigint (int8) columns hold paisa and counts. They are well inside 2^53, so read them as numbers.
pg.types.setTypeParser(20, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`int8 out of range: ${v}`);
  return n;
});
// Keep "date" columns as YYYY-MM-DD strings.
pg.types.setTypeParser(1082, (v) => v);

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(url: string, ssl = false): pg.Pool {
  return new pg.Pool({
    connectionString: url,
    ssl: ssl ? { rejectUnauthorized: true } : undefined,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'pasal',
  });
}

/**
 * Runs `fn` in a transaction. Retries on serialization failures and deadlocks, which
 * Postgres may raise when two tills touch the same stock at once.
 */
export async function tx<T>(db: Db, fn: (c: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      const code = (err as { code?: string }).code;
      if ((code === '40001' || code === '40P01') && attempt < 4) continue;
      throw err;
    } finally {
      c.release();
    }
  }
}
