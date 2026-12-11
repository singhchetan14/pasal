import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { StaffMember } from '../lib/types';
import { Avatar, Modal, PinPad } from './ui';
import { firstName } from '../lib/format';
import { ROLE_LABEL } from '@pasal/shared';

export interface Approval {
  staffId: string;
  pin: string;
}

/** A manager or admin approves on the cashier's screen with their own PIN. */
export function ApprovalDialog({
  what,
  onApprove,
  onClose,
  error,
  adminOnly,
}: {
  what: string;
  onApprove: (a: Approval) => void;
  onClose: () => void;
  error?: string | null;
  adminOnly?: boolean;
}) {
  const [people, setPeople] = useState<StaffMember[]>([]);
  const [who, setWho] = useState<string | null>(null);
  useEffect(() => {
    void api<{ staff: StaffMember[] }>('/api/auth/staff').then((r) => {
      const list = r.staff.filter((s) => (adminOnly ? s.role === 'admin' : s.role !== 'cashier'));
      setPeople(list);
      if (list.length === 1) setWho(list[0]!.id);
    });
  }, [adminOnly]);
  return (
    <Modal title="Approval needed" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        {what}. Ask {adminOnly ? 'the admin' : 'a manager or the admin'} to enter their PIN.
      </p>
      <div className="who" style={{ margin: '10px 0' }}>
        {people.map((p) => (
          <button
            key={p.id}
            className={who === p.id ? 'on' : ''}
            onClick={() => setWho(p.id)}
            type="button"
          >
            <Avatar name={p.name} size="lg" />
            <span className="n">{firstName(p.name)}</span>
            <span className="r">{ROLE_LABEL[p.role]}</span>
          </button>
        ))}
      </div>
      {error && (
        <div className="notice err" style={{ marginBottom: 12, textAlign: 'center' }}>
          {error}
        </div>
      )}
      {who ? (
        <PinPad resetKey={error} onDone={(pin) => onApprove({ staffId: who, pin })} />
      ) : (
        <p className="muted small" style={{ textAlign: 'center' }}>
          Choose who is approving.
        </p>
      )}
    </Modal>
  );
}
