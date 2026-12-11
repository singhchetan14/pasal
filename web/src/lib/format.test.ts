import { describe, expect, it } from 'vitest';
import { initials, rs, variantLabel } from './format';

describe('format', () => {
  it('shows money and labels', () => {
    expect(rs(72973)).toBe('Rs 729.73');
    expect(rs(720000, true)).toBe('Rs 7,200.00');
    expect(initials('Sita Maharjan')).toBe('SM');
    expect(initials('Ram')).toBe('R');
    expect(variantLabel('shoes', 'Black', '42')).toBe('Black · EU 42');
  });
});
