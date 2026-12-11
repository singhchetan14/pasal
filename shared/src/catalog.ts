export const KINDS = ['shoes', 'clothing'] as const;
export type Kind = (typeof KINDS)[number];

export const SHOE_SIZES = [
  '36',
  '37',
  '38',
  '39',
  '40',
  '41',
  '42',
  '43',
  '44',
  '45',
  '46',
] as const;
export const CLOTHING_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'] as const;

export function allSizes(kind: Kind): readonly string[] {
  return kind === 'shoes' ? SHOE_SIZES : CLOTHING_SIZES;
}

/** Sorts sizes in shop order (EU numbers ascending, then XS…XXL). */
export function sortSizes(kind: Kind, sizes: string[]): string[] {
  const order = allSizes(kind);
  return [...sizes].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

export function sizeLabel(kind: Kind, size: string): string {
  return kind === 'shoes' ? `EU ${size}` : size;
}

/** Common colours with swatches; any other name gets a neutral swatch. */
export const COLOURS: Record<string, string> = {
  Black: '#111827',
  White: '#ffffff',
  Navy: '#1e3a8a',
  Blue: '#2563eb',
  Grey: '#9ca3af',
  Red: '#dc2626',
  Maroon: '#7f1d1d',
  Green: '#16a34a',
  Olive: '#65a30d',
  Tan: '#b7895b',
  Brown: '#78350f',
  Beige: '#f1e7d0',
  Cream: '#f5efe0',
  Pink: '#f472b6',
  Yellow: '#facc15',
  Mustard: '#ca8a04',
};

export function colourHex(name: string): string {
  return COLOURS[name] ?? '#d1d5db';
}

/** Low stock means 1 or 2 left in a size and colour; 0 is out. */
export const LOW_STOCK_MAX = 2;

export type StockLevel = 'out' | 'low' | 'ok';
export function stockLevel(n: number): StockLevel {
  if (n <= 0) return 'out';
  if (n <= LOW_STOCK_MAX) return 'low';
  return 'ok';
}

/** "SH-001" / "CL-014". */
export function productCode(kind: Kind, n: number): string {
  return `${kind === 'shoes' ? 'SH' : 'CL'}-${String(n).padStart(3, '0')}`;
}

export const PAYMENT_METHODS = ['cash', 'esewa', 'fonepay', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  esewa: 'eSewa',
  fonepay: 'Fonepay',
  card: 'Card',
};

/** Notes counted at cash down, in paisa. */
export const NOTES = [1000_00, 500_00, 100_00, 50_00, 20_00, 10_00, 5_00] as const;

/** A short or over amount under Rs 10 is fine at cash down. */
export const CASH_TOLERANCE = 10_00;
