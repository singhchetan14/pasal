/**
 * Front door for Pasal at pasal.chetansingh.com.np: forwards every request to the app on
 * Render (set ORIGIN, e.g. https://pasal.onrender.com, as a plain-text variable).
 * Render's free plan sleeps after 15 idle minutes; while it wakes up we show a short page
 * that retries by itself.
 */
const WAKING = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="5"><title>Pasal</title>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#111827;background:#f6f7f9">
<div style="text-align:center"><div style="width:52px;height:52px;border-radius:14px;background:#0f766e;color:#fff;font:700 26px system-ui;display:grid;place-items:center;margin:auto">P</div>
<p style="margin-top:16px">Pasal is starting up. This page reloads by itself.</p></div>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, env.ORIGIN);
    const headers = new Headers(request.headers);
    headers.set('X-Forwarded-Host', url.host);
    headers.set('X-Forwarded-Proto', 'https');
    let res;
    try {
      res = await fetch(target, {
        method: request.method,
        headers,
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
        redirect: 'manual',
      });
    } catch {
      res = null;
    }
    const waking = !res || res.status === 502 || res.status === 503 || res.status === 504;
    if (waking) {
      if (url.pathname.startsWith('/api/')) {
        return Response.json(
          { error: 'waking', message: 'The server is waking up. Try again in a moment.' },
          { status: 503, headers: { 'Retry-After': '5' } },
        );
      }
      return new Response(WAKING, {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '5' },
      });
    }
    const out = new Response(res.body, res);
    out.headers.set('Strict-Transport-Security', 'max-age=31536000');
    return out;
  },
};
