import { z } from 'zod';
import { badRequest } from './errors.js';

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.length ? `${first.path.join('.')}: ` : '';
    throw badRequest(`${where}${first?.message ?? 'Invalid input'}`, r.error.issues);
  }
  return r.data;
}

export const uuid = z.uuid();
export const paisa = z.number().int().min(0).max(100_000_000_00); // up to Rs 10 crore
export const pinSchema = z.string().regex(/^\d{4}$/, 'PIN must be 4 digits');
export const approvalSchema = z.object({ staffId: uuid, pin: pinSchema }).optional();
export const method = z.enum(['cash', 'esewa', 'fonepay', 'card']);
