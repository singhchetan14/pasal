import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { formatPhone, sizeLabel, type Kind } from '@pasal/shared';
import { api, ApiError } from '../lib/api';
import { useDebounced, useFetch, useIsMobile } from '../lib/useFetch';
import { longDate, rs, shortDate } from '../lib/format';
import type { Customer } from '../lib/types';
import { Avatar, ErrorNote, Loading, Modal, toast } from '../components/ui';

interface CustomerDetail extends Customer {
  visits: number;
  spent: number;
  bills: {
    id: string;
    bill_no: number;
    created_at: string;
    total: number;
    items: number;
    refunds: number;
    exchanges: number;
  }[];
  usualSizes: { kind: Kind; size: string }[];
}

export function Customers() {
  const { id } = useParams();
  const nav = useNavigate();
  const mobile = useIsMobile();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [filter, setFilter] = useState<'' | 'regulars' | 'lapsed'>('');
  const qs = new URLSearchParams();
  if (dq) qs.set('q', dq);
  if (filter) qs.set('filter', filter);
  const list = useFetch<{
    customers: Customer[];
    counts: { total: number; new_this_month: number } | null;
  }>(`/api/customers?${qs}`);
  const [adding, setAdding] = useState(false);
  const selected = id ?? (mobile ? null : (list.data?.customers[0]?.id ?? null));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Customers</h1>
          <div className="sub">
            {list.data?.counts
              ? `${list.data.counts.total} customers · ${list.data.counts.new_this_month} new this month`
              : ' '}
          </div>
        </div>
        <button className="btn primary" onClick={() => setAdding(true)}>
          <Plus /> Add customer
        </button>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: mobile || !selected ? '1fr' : '1fr 360px',
          gap: 20,
          alignItems: 'start',
        }}
      >
        {!(mobile && id) && (
          <div className="col">
            <div className="row wrap">
              <div className="search grow" style={{ minWidth: 220 }}>
                <Search />
                <input
                  className="input"
                  placeholder="Search by name or phone"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              {(
                [
                  ['', 'All'],
                  ['regulars', 'Regulars'],
                  ['lapsed', 'Not seen in 60 days'],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  className={`chip ${filter === k ? 'on' : ''}`}
                  onClick={() => setFilter(k)}
                >
                  {l}
                </button>
              ))}
            </div>
            <ErrorNote error={list.error} onRetry={list.reload} />
            <div className="card scroll-x">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Phone</th>
                    <th className="desk-only">Area</th>
                    <th className="right desk-only">Visits</th>
                    <th className="right">Total spent</th>
                    <th className="desk-only">Last visit</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data?.customers.map((c) => (
                    <tr
                      key={c.id}
                      className={`click ${selected === c.id ? 'sel' : ''}`}
                      onClick={() => nav(`/customers/${c.id}`)}
                    >
                      <td>
                        <span className="row" style={{ gap: 10 }}>
                          <Avatar name={c.name} />
                          <b style={{ fontWeight: 500 }}>{c.name}</b>
                        </span>
                      </td>
                      <td className="muted num">{c.phone ? formatPhone(c.phone) : '—'}</td>
                      <td className="desk-only">{c.area}</td>
                      <td className="right desk-only num">{c.visits}</td>
                      <td className="right num" style={{ fontWeight: 600 }}>
                        {rs(c.spent ?? 0)}
                      </td>
                      <td className="muted desk-only">
                        {c.last_visit ? shortDate(c.last_visit) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {list.data && list.data.customers.length === 0 && (
                <div className="empty">No customers found.</div>
              )}
            </div>
          </div>
        )}
        {selected && <CustomerPanel id={selected} />}
      </div>
      {adding && (
        <AddCustomer
          onClose={() => setAdding(false)}
          onDone={(c) => {
            setAdding(false);
            void list.reload();
            nav(`/customers/${c.id}`);
          }}
        />
      )}
    </div>
  );
}

function CustomerPanel({ id }: { id: string }) {
  const nav = useNavigate();
  const { data, error, reload } = useFetch<CustomerDetail>(`/api/customers/${id}`);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const shoe = data.usualSizes.find((u) => u.kind === 'shoes');
  const top = data.usualSizes.find((u) => u.kind === 'clothing');
  return (
    <div className="card pad col" style={{ gap: 14, position: 'sticky', top: 16 }}>
      <div className="row">
        <Avatar name={data.name} size="lg" />
        <div>
          <h2>{data.name}</h2>
          <div className="small muted">
            {data.phone ? formatPhone(data.phone) : 'No phone'}
            {data.area ? ` · ${data.area}` : ''}
          </div>
        </div>
      </div>
      <div className="grid-3" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="card" style={{ padding: 12 }}>
          <div className="tiny muted">Visits</div>
          <b style={{ fontSize: 20 }}>{data.visits}</b>
        </div>
        <div className="card" style={{ padding: 12 }}>
          <div className="tiny muted">Spent</div>
          <b style={{ fontSize: 20 }} className="num">
            {rs(data.spent)}
          </b>
        </div>
      </div>
      {(shoe || top) && (
        <div>
          <div className="tiny muted">Usual sizes</div>
          <div className="small" style={{ fontWeight: 500 }}>
            {[shoe && `Shoes ${sizeLabel('shoes', shoe.size)}`, top && `Tops ${top.size}`]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
      )}
      <div>
        <h3 style={{ marginBottom: 6 }}>Bills</h3>
        {data.bills.map((b) => (
          <button
            key={b.id}
            className="spread me-card"
            style={{
              background: 'none',
              padding: '8px 0',
              borderRadius: 0,
              borderBottom: '1px solid var(--line-soft)',
            }}
            onClick={() => nav(`/receipt/${b.id}`)}
          >
            <div>
              <div className="small" style={{ fontWeight: 500 }}>
                #{b.bill_no} · {longDate(b.created_at)}
              </div>
              <div className="tiny muted">
                {b.items} item{b.items === 1 ? '' : 's'}
                {b.refunds ? ` · ${b.refunds} refund` : ''}
                {b.exchanges ? ` · ${b.exchanges} exchange` : ''}
              </div>
            </div>
            <span className="num small" style={{ fontWeight: 600 }}>
              {rs(b.total)}
            </span>
          </button>
        ))}
        {data.bills.length === 0 && <div className="small muted">No bills yet.</div>}
      </div>
      <button className="btn primary" onClick={() => nav(`/sell?customer=${data.id}`)}>
        New sale for {data.name.split(' ')[0]}
      </button>
    </div>
  );
}

function AddCustomer({ onClose, onDone }: { onClose: () => void; onDone: (c: Customer) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [area, setArea] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    try {
      const c = await api<Customer>('/api/customers', {
        method: 'POST',
        body: { name, phone: phone || null, area },
      });
      toast(`${c.name} added`);
      onDone(c);
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };
  return (
    <Modal title="Add customer" onClose={onClose}>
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
          Area
          <input
            className="input"
            placeholder="Baneshwor"
            value={area}
            onChange={(e) => setArea(e.target.value)}
          />
        </label>
        {err && <div className="notice err">{err}</div>}
        <button className="btn primary big" disabled={!name.trim()} onClick={save}>
          Add customer
        </button>
      </div>
    </Modal>
  );
}
