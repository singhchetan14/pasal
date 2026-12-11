import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Db } from './db.js';
import type { Env } from './env.js';
import { AppError } from './errors.js';
import { makeAuthHook } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { catalogRoutes } from './routes/catalog.js';
import { stockRoutes } from './routes/stock.js';
import { salesRoutes } from './routes/sales.js';
import { peopleRoutes } from './routes/people.js';
import { homeRoutes } from './routes/home.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    public?: boolean;
  }
}

export async function buildApp(db: Db, env: Env): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      env.NODE_ENV === 'test'
        ? false
        : { level: env.LOG_LEVEL, redact: ['req.headers.cookie', 'req.body.pin'] },
    trustProxy: (_addr: string, hop: number) => hop < env.TRUST_PROXY_HOPS,
    bodyLimit: 2 * 1024 * 1024, // product photos
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // onnxruntime-web compiles WebAssembly for photo clean-up.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'blob:', 'data:'],
        workerSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: env.cookieSecure ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(rateLimit, { global: false });

  // Cross-site request protection: state changes must come from our own page.
  app.addHook('onRequest', async (req) => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && req.url.startsWith('/api/')) {
      if (req.headers['x-pasal'] !== '1') throw new AppError(403, 'csrf', 'Missing request header');
    }
  });

  const authenticate = makeAuthHook(db);
  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.routeOptions.config?.public) return;
    await authenticate(req);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply
        .code(err.status)
        .send({ error: err.code, message: err.message, details: err.details });
    }
    const e = err as { statusCode?: number; code?: string; message: string; validation?: unknown };
    if (e.statusCode === 429) {
      return reply
        .code(429)
        .send({ error: 'rate_limited', message: 'Too many tries. Wait a minute.' });
    }
    if (e.code === '23514' || e.code === 'P0001' || e.code === 'P0002') {
      req.log.warn({ err }, 'database rule refused a change');
      return reply.code(409).send({ error: 'conflict', message: 'That change is not allowed' });
    }
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: 'bad_request', message: e.message });
    }
    req.log.error({ err }, 'unhandled error');
    return reply
      .code(500)
      .send({ error: 'server_error', message: 'Something went wrong. Nothing was saved.' });
  });

  app.get('/api/health', { config: { public: true } }, async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });

  authRoutes(app, db, env);
  catalogRoutes(app, db);
  stockRoutes(app, db);
  salesRoutes(app, db);
  peopleRoutes(app, db);
  homeRoutes(app, db);

  app.setNotFoundHandler((req, reply) => {
    const isFile = /\.[a-z0-9]{2,5}$/i.test(req.url.split('?')[0] ?? '');
    if (
      req.url.startsWith('/api/') ||
      isFile ||
      (req.method !== 'GET' && req.method !== 'HEAD') ||
      !webRoot
    ) {
      return reply.code(404).send({ error: 'not_found', message: 'Not found' });
    }
    return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
  });

  const webRoot = env.WEB_DIST ? path.resolve(env.WEB_DIST) : '';
  if (webRoot && existsSync(webRoot)) {
    await app.register(fastifyStatic, {
      root: webRoot,
      setHeaders(reply, file) {
        const r = reply as unknown as {
          setHeader?: (k: string, v: string) => void;
          header?: (k: string, v: string) => void;
        };
        const res = {
          setHeader: (k: string, v: string) => (r.setHeader ? r.setHeader(k, v) : r.header?.(k, v)),
        };
        if (file.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });
  }
  return app;
}
