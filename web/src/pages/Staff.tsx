import { useState } from 'react';
import { Check, Minus, Plus, X } from 'lucide-react';
import { formatPhone, ROLE_LABEL, type Role } from '@pasal/shared';
import { api, ApiError } from '../lib/api';
import { useMe } from '../lib/auth';
import { useFetch } from '../lib/useFetch';
import { when } from '../lib/format';
import { Avatar, ErrorNote, Loading, Modal, toast } from '../components/ui';

interface Row {
  id: string;
  name: string;
  phone: string | null;
  role: Role;
  active: boolean;
  last_active_at: string | null;
  locked: boolean;
  online: boolean;
}

const MATRIX: [string, string | boolean, string | boolean][] = [
  ['Sell and take payment', true, true],
  ['Cash down (close the drawer)', true, true],
  ['Give a discount', true, 'up to Rs 100'],
  ['Returns and exchanges', true, 'needs approval'],
  ['Add and correct stock', true, false],
  ['Add products and change prices', false, false],
  ['See sales totals and history', true, false],
  ['Add staff and change roles', false, false],
];

const ROLE_HELP: Record<Role, string> = {
  cashier: 'Sell, take payment, cash down',
  manager: 'Also adds and corrects stock',
  admin: 'Everything, including staff',
};

function Mark({ v }: { v: string | boolean }) {
  if (v === true) return <Check size={16} className="green" />;
  if (v === false) return <Minus size={16} className="faint" />;
  return <span className="tiny amber">{v}</span>;
}

export function Staff() {
  const me = useMe();
  const { data, error, reload } = useFetch<{ staff: Row[] }>('/api/staff');
  const [form, setForm] = useState<Row | 'new' | null>(null);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Staff &amp; roles</h1>
          <div className="sub">
            Only the admin sees this page. Each person logs in with their own PIN.
          </div>
        </div>
        <button className="btn primary" onClick={() => setForm('new')}>
          <Plus /> Add employee
        </button>
      </div>
      <div
        style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: 20, alignItems: 'start' }}
        className="two-col"
      >
        <div className="col" style={{ gap: 20 }}>
          <div className="card scroll-x">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th className="desk-only">Phone</th>
                  <th>Last active</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.staff.map((s) => (
                  <tr
                    key={s.id}
                    className="click"
                    onClick={() => setForm(s)}
                    style={{ opacity: s.active ? 1 : 0.5 }}
                  >
                    <td>
                      <span className="row" style={{ gap: 10 }}>
                        <Avatar name={s.name} />
                        <span>
                          {s.name}
                          {s.id === me.staff.id && <span className="tiny muted"> (you)</span>}
                        </span>
                      </span>
                    </td>
                    <td>
                      <span
                        className={`badge ${s.role === 'admin' ? 'teal' : s.role === 'manager' ? 'blue' : 'grey'}`}
                      >
                        {ROLE_LABEL[s.role]}
                      </span>
                    </td>
                    <td className="muted desk-only num">{s.phone ? formatPhone(s.phone) : '—'}</td>
                    <td className="small">
                      {!s.active ? (
                        'Not active'
                      ) : s.locked ? (
                        <span className="red">Locked (wrong PINs)</span>
                      ) : s.online ? (
                        <span className="green">Now</span>
                      ) : s.last_active_at ? (
                        when(s.last_active_at)
                      ) : (
                        'Never'
                      )}
                    </td>
                    <td className="right">
                      <span className="link-btn">Edit</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <h3 style={{ marginBottom: 10 }}>What each role can do</h3>
            <div className="card">
              <table className="table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Manager</th>
                    <th>Cashier</th>
                  </tr>
                </thead>
                <tbody>
                  {MATRIX.map(([a, m, c]) => (
                    <tr key={a}>
                      <td>{a}</td>
                      <td>
                        <Mark v={m} />
                      </td>
                      <td>
                        <Mark v={c} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="tiny muted" style={{ marginTop: 8 }}>
              The admin can do everything. Five wrong PINs lock a person for 15 minutes.
            </div>
          </div>
        </div>
        {form && (
          <StaffForm
            row={form === 'new' ? null : form}
            isMe={form !== 'new' && form.id === me.staff.id}
            onClose={() => setForm(null)}
            onDone={() => {
              setForm(null);
              void reload();
            }}
          />
        )}
      </div>
    </div>
  );
}

function StaffForm({
  row,
  onClose,
  onDone,
  isMe,
}: {
  row: Row | null;
  onClose: () => void;
  onDone: () => void;
  isMe: boolean;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [phone, setPhone] = useState(row?.phone ? formatPhone(row.phone) : '');
  const [role, setRole] = useState<Role>(row?.role ?? 'cashier');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const first = name.trim().split(' ')[0] || 'They';

  const save = async () => {
    setErr(null);
    try {
      if (row) {
        await api(`/api/staff/${row.id}`, {
          method: 'PATCH',
          body: { name: name.trim(), phone: phone.trim() || null, role, ...(pin ? { pin } : {}) },
        });
        toast(`${first} updated`);
      } else {
        await api('/api/staff', {
          method: 'POST',
          body: { name: name.trim(), phone: phone.trim() || null, role, pin },
        });
        toast(`${first} added as ${ROLE_LABEL[role].toLowerCase()}`);
      }
      onDone();
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };

  const setActive = async (active: boolean) => {
    try {
      await api(`/api/staff/${row!.id}`, { method: 'PATCH', body: { active } });
      toast(active ? `${first} can log in again` : `${first} can no longer log in`);
      onDone();
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };

  const body = (
    <div className="col" style={{ gap: 14 }}>
      <label className="field">
        Full name
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Sabina Malla"
        />
      </label>
      <label className="field">
        Phone
        <input
          className="input"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="98XX-XXXXXX"
        />
      </label>
      <div className="field">
        Role
        {(['cashier', 'manager', 'admin'] as const).map((r) => (
          <label
            key={r}
            className="card row"
            style={{
              padding: '10px 12px',
              cursor: 'pointer',
              borderColor: role === r ? 'var(--teal)' : undefined,
              background: role === r ? 'var(--teal-softer)' : undefined,
            }}
          >
            <input
              type="radio"
              name="role"
              checked={role === r}
              onChange={() => setRole(r)}
              disabled={isMe}
              style={{ accentColor: 'var(--teal)' }}
            />
            <div>
              <div style={{ fontWeight: 600 }}>{ROLE_LABEL[r]}</div>
              <div className="tiny muted">{ROLE_HELP[r]}</div>
            </div>
          </label>
        ))}
      </div>
      <label className="field">
        {row ? 'New PIN (leave empty to keep)' : 'Login PIN (4 digits)'}
        <input
          className="input"
          inputMode="numeric"
          type="password"
          autoComplete="new-password"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          style={{ letterSpacing: 8, fontSize: 20 }}
        />
        <span className="field-hint">
          {first} uses this PIN to log in on the shop computer or phone.
        </span>
      </label>
      {err && <div className="notice err">{err}</div>}
      <button
        className="btn primary big"
        disabled={
          !name.trim() || (!row && pin.length !== 4) || (pin.length > 0 && pin.length !== 4)
        }
        onClick={save}
      >
        {row ? 'Save changes' : `Add ${first} as ${ROLE_LABEL[role].toLowerCase()}`}
      </button>
      {row && !isMe && (
        <button
          className={`btn ${row.active ? 'danger' : ''}`}
          onClick={() => void setActive(!row.active)}
        >
          {row.active ? 'Deactivate (cannot log in)' : 'Activate again'}
        </button>
      )}
    </div>
  );

  if (window.matchMedia('(max-width: 860px)').matches) {
    return (
      <Modal title={row ? `Edit ${row.name}` : 'Add employee'} onClose={onClose}>
        {body}
      </Modal>
    );
  }
  return (
    <div className="card pad" style={{ position: 'sticky', top: 16 }}>
      <div className="spread" style={{ marginBottom: 14 }}>
        <h2>{row ? `Edit ${row.name}` : 'Add employee'}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>
      </div>
      {body}
    </div>
  );
}
