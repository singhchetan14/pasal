import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { formatPhone } from '@pasal/shared';
import { api, ApiError } from '../lib/api';
import { useDebounced } from '../lib/useFetch';
import type { Customer } from '../lib/types';
import { Avatar, Modal } from './ui';

export function CustomerPicker({
  onPick,
  onClose,
}: {
  onPick: (c: Customer | null) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [list, setList] = useState<Customer[]>([]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [area, setArea] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dq.trim()) {
      setList([]);
      return;
    }
    void api<{ customers: Customer[] }>(`/api/customers?q=${encodeURIComponent(dq)}&limit=8`).then(
      (r) => setList(r.customers),
    );
  }, [dq]);

  const add = async () => {
    setError(null);
    try {
      const c = await api<Customer>('/api/customers', {
        method: 'POST',
        body: { name, phone: phone || null, area },
      });
      onPick(c);
    } catch (e) {
      setError((e as ApiError).message);
    }
  };

  return (
    <Modal title="Customer" onClose={onClose}>
      {!adding ? (
        <div className="col">
          <div className="search">
            <Search />
            <input
              className="input"
              autoFocus
              placeholder="Name or phone"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div>
            {list.map((c) => (
              <button
                key={c.id}
                className="me-card"
                style={{ background: 'none', marginBottom: 4 }}
                onClick={() => onPick(c)}
              >
                <Avatar name={c.name} />
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{c.name}</div>
                  <div className="tiny muted">
                    {c.phone ? formatPhone(c.phone) : 'No phone'}
                    {c.area ? ` · ${c.area}` : ''}
                  </div>
                </div>
              </button>
            ))}
            {dq && list.length === 0 && <div className="muted small">No customer found.</div>}
          </div>
          <div className="row">
            <button className="btn grow" onClick={() => onPick(null)}>
              Walk-in
            </button>
            <button
              className="btn primary grow"
              onClick={() => {
                setAdding(true);
                if (/^\d[\d-\s]+$/.test(q)) setPhone(q);
                else setName(q);
              }}
            >
              New customer
            </button>
          </div>
        </div>
      ) : (
        <div className="col">
          <label className="field">
            Name
            <input
              className="input"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            Phone
            <input
              className="input"
              inputMode="tel"
              placeholder="98XX-XXXXXX"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label className="field">
            Area (optional)
            <input
              className="input"
              placeholder="Patan"
              value={area}
              onChange={(e) => setArea(e.target.value)}
            />
          </label>
          {error && <div className="notice err">{error}</div>}
          <div className="row">
            <button className="btn grow" onClick={() => setAdding(false)}>
              Back
            </button>
            <button className="btn primary grow" disabled={!name.trim()} onClick={add}>
              Add and use
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
