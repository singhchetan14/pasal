import { bsLong, formatRs, sizeLabel, type Kind } from '@pasal/shared';

export { formatRs, sizeLabel };

const TZ = 'Asia/Kathmandu';

export function rs(paisa: number | null | undefined, always2 = false): string {
  return formatRs(paisa ?? 0, { always2 });
}

export function time(d: string | Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(d));
}

export function shortDate(d: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' }).format(
    new Date(d),
  );
}

export function longDate(d: string | Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(d));
}

/** "Thursday, 11 Dec 2026 · 25 Mangsir 2083" */
export function todayLine(d = new Date()): string {
  const wd = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long' }).format(d);
  return `${wd}, ${longDate(d)} · ${bsLong(d)}`;
}

export function shortTodayLine(d = new Date()): string {
  const wd = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' }).format(d);
  const dm = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
  }).format(d);
  return `${wd} ${dm} · ${bsLong(d)}`;
}

function nepalDayKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
}

/** "Today 11:42", "Yesterday 17:05", or "10 Dec 17:05". */
export function when(d: string | Date): string {
  const date = new Date(d);
  const t = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  const key = nepalDayKey(date);
  if (key === nepalDayKey(new Date())) return `Today ${t}`;
  if (key === nepalDayKey(new Date(Date.now() - 86400000))) return `Yesterday ${t}`;
  return `${shortDate(date)} ${t}`;
}

export function greeting(d = new Date()): string {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: 'numeric', hour12: false }).format(d),
  );
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1]![0] : '')).toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export function variantLabel(kind: Kind, colour: string, size: string): string {
  return `${colour} · ${sizeLabel(kind, size)}`;
}

export function todayIso(): string {
  return nepalDayKey(new Date());
}
