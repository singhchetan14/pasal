import { loadEnv } from './env.js';
import { createPool } from './db.js';
import { migrate } from './migrate.js';
import { buildApp } from './app.js';
import { seedIfEmpty } from './seed.js';

const env = loadEnv();
const db = createPool(env.DATABASE_URL, env.DATABASE_SSL);
if (env.AUTO_MIGRATE === 'true') await migrate(db);
if (env.SEED_DEMO === 'true') await seedIfEmpty(db);
const app = await buildApp(db, env);
await app.listen({ port: env.PORT, host: env.HOST });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
}
