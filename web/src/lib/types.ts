import type { Kind, Permission, Role } from '@pasal/shared';

export interface Me {
  staff: { id: string; name: string; role: Role; phone: string | null; since: string | null };
  permissions: Permission[];
  shop: {
    name: string;
    tagline: string;
    address: string;
    pan: string;
    opening_cash: number;
    return_days: number;
  };
}

export interface Colour {
  id: string;
  name: string;
  hex: string;
}

export interface ProductRow {
  id: string;
  code: string;
  name: string;
  kind: Kind;
  price: number;
  sizes: string[];
  has_photo: boolean;
  barcode: string | null;
  total: number;
  low: number;
  out: number;
  colours: Colour[];
}

export interface Variant {
  id: string;
  colour_id: string;
  size: string;
  on_hand: number;
}

export interface ProductDetail extends Omit<ProductRow, 'low' | 'out'> {
  cost: number | null;
  active: boolean;
  variants: Variant[];
  value: number;
  soldThisMonth: number;
  lastChange: {
    created_at: string;
    kind: string;
    bill_no: number | null;
    credit_no: number | null;
  } | null;
}

export interface Move {
  id: number;
  created_at: string;
  kind: 'stock_in' | 'sale' | 'return' | 'exchange_in' | 'exchange_out' | 'correction';
  delta: number;
  before_qty: number;
  after_qty: number;
  note: string;
  variant_id: string;
  size: string;
  colour: string;
  product: string;
  product_id: string;
  product_kind: Kind;
  bill_no: number | null;
  credit_no: number | null;
  return_bill_no: number | null;
  receipt_ref: string | null;
  staff: string;
}

export interface SaleLine {
  id: string;
  variant_id: string;
  quantity: number;
  unit_price: number;
  gross: number;
  discount_share: number;
  net: number;
  returned_qty: number;
  next_unit_refund: number;
  size: string;
  colour: string;
  product_id: string;
  product: string;
  kind: Kind;
  code: string;
}

export interface Sale {
  id: string;
  bill_no: number;
  created_at: string;
  subtotal: number;
  discount: number;
  total: number;
  vat: number;
  method: string;
  cash_received: number | null;
  change: number | null;
  customer_id: string | null;
  customer: string | null;
  customer_phone: string | null;
  staff: string;
  discount_approved_by: string | null;
  lines: SaleLine[];
  returns: { id: string; credit_no: number; created_at: string; balance: number; method: string }[];
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  area: string;
  visits?: number;
  spent?: number;
  last_visit?: string | null;
}

export interface StaffMember {
  id: string;
  name: string;
  role: Role;
  phone?: string | null;
  locked?: boolean;
  on_shift?: boolean;
}
