export const ROLES = ['admin', 'manager', 'cashier'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'sell',
  'cashdown',
  'discount', // any amount; cashiers are limited, see CASHIER_DISCOUNT_LIMIT
  'returns', // without someone else's approval
  'stock.add',
  'stock.correct',
  'products.edit', // add products, change prices
  'reports', // see sales totals and history
  'customers',
  'staff', // add staff and change roles
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  manager: [
    'sell',
    'cashdown',
    'discount',
    'returns',
    'stock.add',
    'stock.correct',
    'reports',
    'customers',
  ],
  cashier: ['sell', 'cashdown'],
};

/** Cashiers may give up to Rs 100 off a bill without approval. */
export const CASHIER_DISCOUNT_LIMIT = 100_00;

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].includes(permission);
}

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Admin',
  manager: 'Manager',
  cashier: 'Cashier',
};
