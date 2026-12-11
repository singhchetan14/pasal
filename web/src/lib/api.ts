export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Listener = () => void;
const onUnauthorized = new Set<Listener>();
export function whenLoggedOut(fn: Listener): () => void {
  onUnauthorized.add(fn);
  return () => onUnauthorized.delete(fn);
}

let lastSaved: Date | null = null;
const savedListeners = new Set<(d: Date) => void>();
export function onSaved(fn: (d: Date) => void): () => void {
  savedListeners.add(fn);
  return () => savedListeners.delete(fn);
}
export const getLastSaved = () => lastSaved;

export async function api<T = unknown>(
  path: string,
  opts: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown } = {},
): Promise<T> {
  const method = opts.method ?? 'GET';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        'x-pasal': '1',
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(
      0,
      'offline',
      'No connection to the shop server. Nothing was saved. Try again.',
    );
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; message?: string; details?: unknown };
    if (res.status === 401 && d.error === 'unauthorized') onUnauthorized.forEach((f) => f());
    if (res.status === 503) {
      throw new ApiError(503, 'waking', 'The server is waking up. Try again in a moment.');
    }
    throw new ApiError(
      res.status,
      d.error ?? 'error',
      d.message ?? `Request failed (${res.status})`,
      d.details,
    );
  }
  if (method !== 'GET') {
    lastSaved = new Date();
    savedListeners.forEach((f) => f(lastSaved!));
  }
  return data as T;
}

export function newKey(): string {
  return crypto.randomUUID();
}
