import { describe, expect, it } from 'vitest';
import {
  allocate,
  changeDue,
  computeBill,
  formatRs,
  parseRs,
  unitShare,
  vatFromInclusive,
  bsLong,
  normalisePhone,
  formatPhone,
  can,
} from './index.js';

describe('money', () => {
  it('formats rupees the Nepali way', () => {
    expect(formatRs(345000)).toBe('Rs 3,450');
    expect(formatRs(23515000)).toBe('Rs 2,35,150');
    expect(formatRs(72973)).toBe('Rs 729.73');
    expect(formatRs(720000, { always2: true })).toBe('Rs 7,200.00');
    expect(formatRs(-72973)).toBe('− Rs 729.73');
  });
  it('parses typed amounts', () => {
    expect(parseRs('3,450')).toBe(345000);
    expect(parseRs('Rs 729.73')).toBe(72973);
    expect(parseRs('12.5')).toBe(1250);
    expect(parseRs('-1')).toBeNull();
    expect(parseRs('1.234')).toBeNull();
  });
  it('takes 13% VAT out of an inclusive price', () => {
    expect(vatFromInclusive(720000)).toBe(82832);
    expect(vatFromInclusive(72973)).toBe(8395);
  });
  it('allocates exactly', () => {
    expect(allocate(20000, [345000, 150000, 245000])).toEqual([9324, 4054, 6622]);
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    const big = allocate(9_999_999_999, [7_000_000_001, 3, 9_000_000_000]);
    expect(big.reduce((a, b) => a + b, 0)).toBe(9_999_999_999);
  });
});

describe('bill from the design (bill #1012)', () => {
  const bill = computeBill(
    [
      { quantity: 1, unitPrice: 345000 },
      { quantity: 2, unitPrice: 75000 },
      { quantity: 1, unitPrice: 245000 },
    ],
    20000,
  );
  it('totals', () => {
    expect(bill.subtotal).toBe(740000);
    expect(bill.total).toBe(720000);
    expect(bill.vat).toBe(82832);
  });
  it('shares the discount so each item has an exact paid price', () => {
    expect(bill.lines.map((l) => l.net)).toEqual([335676, 145946, 238378]);
    // One of the two T-shirts comes back: Rs 729.73.
    expect(unitShare(145946, 2, 0, 1)).toBe(72973);
    expect(unitShare(145946, 2, 1, 1)).toBe(72973);
    expect(unitShare(100, 3, 0, 1) + unitShare(100, 3, 1, 1) + unitShare(100, 3, 2, 1)).toBe(100);
  });
  it('refuses a discount above the bill', () => {
    expect(() => computeBill([{ quantity: 1, unitPrice: 100 }], 101)).toThrow();
  });
  it('change', () => {
    expect(changeDue(720000, 1000000)).toBe(280000);
    expect(changeDue(720000, 700000)).toBeNull();
  });
});

describe('dates, phones and roles', () => {
  it('shows the BS date from the design', () => {
    expect(bsLong(new Date('2026-12-11T06:00:00Z'))).toBe('25 Mangsir 2083');
  });
  it('normalises Nepal phones', () => {
    expect(normalisePhone('9841-234567')).toBe('9841234567');
    expect(normalisePhone('+977 9841234567')).toBe('9841234567');
    expect(normalisePhone('12345')).toBeNull();
    expect(formatPhone('9841234567')).toBe('9841-234567');
  });
  it('limits cashiers', () => {
    expect(can('cashier', 'sell')).toBe(true);
    expect(can('cashier', 'returns')).toBe(false);
    expect(can('manager', 'stock.correct')).toBe(true);
    expect(can('manager', 'staff')).toBe(false);
    expect(can('admin', 'staff')).toBe(true);
  });
});
