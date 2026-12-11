import { adToBs, BS_MONTHS_EN } from './nepaliDate.js';

export const SHOP_TZ = 'Asia/Kathmandu';

/** "25 Mangsir 2083". */
export function bsLong(date: Date | string): string {
  const bs = adToBs(date);
  return bs ? `${bs.day} ${BS_MONTHS_EN[bs.month - 1]} ${bs.year}` : '';
}

/** Calendar date in Nepal as YYYY-MM-DD. */
export function nepalDay(date: Date | string = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TZ }).format(d);
}
