import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1).default('postgres://pasal:pasal@localhost:5432/pasal'),
  /** Neon and most hosted Postgres need TLS. */
  DATABASE_SSL: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /** Set to 'true' behind HTTPS. Defaults to true in production. */
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  /** Number of proxies in front (Cloudflare + Render = 2). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  SESSION_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(12),
  /** Folder with the built web app to serve; empty to serve the API only. */
  WEB_DIST: z.string().default(''),
  /** Log-in attempts allowed per IP per minute. */
  LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).default(20),
  LOG_LEVEL: z.string().default('info'),
  /** On start: run migrations, and add demo data to an empty database. */
  AUTO_MIGRATE: z.enum(['true', 'false']).default('true'),
  SEED_DEMO: z.enum(['true', 'false']).default('false'),
});

export type Env = z.infer<typeof schema> & { cookieSecure: boolean };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const env = schema.parse(source);
  return {
    ...env,
    cookieSecure:
      env.COOKIE_SECURE !== undefined
        ? env.COOKIE_SECURE === 'true'
        : env.NODE_ENV === 'production',
  };
}
