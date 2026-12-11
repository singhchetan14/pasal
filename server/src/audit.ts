import type { Db, Tx } from './db.js';

export async function audit(
  db: Db | Tx,
  staffId: string | null,
  action: string,
  entity: string,
  entityId: string | null,
  data: Record<string, unknown> = {},
): Promise<void> {
  await db.query(
    'INSERT INTO audit_log (staff_id, action, entity, entity_id, data) VALUES ($1, $2, $3, $4, $5)',
    [staffId, action, entity, entityId, JSON.stringify(data)],
  );
}
