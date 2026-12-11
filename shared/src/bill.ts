import { allocate, assertPaisa, vatFromInclusive } from './money.js';

export interface BillLineInput {
  quantity: number;
  unitPrice: number; // paisa, VAT included
}

export interface BillLine extends BillLineInput {
  gross: number;
  discountShare: number;
  net: number;
}

export interface Bill {
  lines: BillLine[];
  subtotal: number;
  discount: number;
  total: number;
  vat: number;
}

/**
 * Works out a bill: a single bill-level discount is shared across lines by price
 * (rounded so the shares add up exactly), and VAT is the 13/113 part of the total.
 */
export function computeBill(lines: BillLineInput[], discount: number): Bill {
  assertPaisa(discount, 'discount');
  const gross = lines.map((l) => {
    if (!Number.isInteger(l.quantity) || l.quantity < 1) throw new RangeError('quantity');
    assertPaisa(l.unitPrice, 'price');
    return l.quantity * l.unitPrice;
  });
  const subtotal = gross.reduce((a, b) => a + b, 0);
  if (discount < 0 || discount > subtotal) throw new RangeError('discount is more than the bill');
  const shares = allocate(discount, gross);
  const out = lines.map((l, i) => ({
    ...l,
    gross: gross[i]!,
    discountShare: shares[i]!,
    net: gross[i]! - shares[i]!,
  }));
  const total = subtotal - discount;
  return { lines: out, subtotal, discount, total, vat: vatFromInclusive(total) };
}

/** Change to give back for cash; null when not enough was received. */
export function changeDue(total: number, received: number): number | null {
  return received >= total ? received - total : null;
}
