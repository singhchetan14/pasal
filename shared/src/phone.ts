/** Nepal mobile numbers: 97/98XXXXXXXX, shown as 98XX-XXXXXX. Landlines: 01-4XXXXXX. */
export function normalisePhone(input: string): string | null {
  let s = input.replace(/[\s\-()]/g, '');
  if (s.startsWith('+977')) s = s.slice(4);
  else if (s.startsWith('977') && s.length === 13) s = s.slice(3);
  if (/^9[678]\d{8}$/.test(s)) return s;
  if (/^0\d{1,2}\d{6,7}$/.test(s)) return s;
  return null;
}

export function formatPhone(p: string): string {
  if (/^9\d{9}$/.test(p)) return `${p.slice(0, 4)}-${p.slice(4)}`;
  if (p.startsWith('01') && p.length >= 8) return `01-${p.slice(2)}`;
  return p;
}
