import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { formatRs, parseRs, sizeLabel } from '@pasal/shared';
import { api, ApiError, newKey } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useDebounced, useFetch } from '../lib/useFetch';
import { longDate, rs, todayIso } from '../lib/format';
import type { ProductDetail, ProductRow } from '../lib/types';
import { Dot, toast } from '../components/ui';

interface Entry {
  product: ProductDetail;
  adds: Record<string, string>; // variantId -> typed number
  cost: string;
  open: boolean;
}

const BIG = 50;

export function AddStock() {
  const nav = useNavigate();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [date, setDate] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [results, setResults] = useState<ProductRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState(newKey);
  const recent = useFetch<{
    receipts: {
      id: string;
      reference: string;
      received_on: string;
      items: number;
      staff: string;
    }[];
  }>('/api/stock/receipts');

  const addProduct = async (id: string) => {
    if (entries.some((e) => e.product.id === id)) return;
    const p = await api<ProductDetail>(`/api/products/${id}`);
    setEntries((es) => [
      ...es.map((e) => ({ ...e, open: false })),
      {
        product: p,
        adds: {},
        cost: p.cost != null ? formatRs(p.cost).replace('Rs ', '') : '',
        open: true,
      },
    ]);
    setQ('');
    setResults([]);
  };

  useEffect(() => {
    const pid = params.get('product');
    if (pid) void addProduct(pid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!dq.trim()) {
      setResults([]);
      return;
    }
    void api<{ products: ProductRow[] }>(`/api/products?q=${encodeURIComponent(dq)}`).then((r) =>
      setResults(r.products.slice(0, 8)),
    );
  }, [dq]);

  const update = (i: number, fn: (e: Entry) => Entry) =>
    setEntries((es) => es.map((e, j) => (j === i ? fn(e) : e)));

  const summary = useMemo(() => {
    let items = 0;
    let value = 0;
    let costKnown = true;
    let invalid = false;
    let big = false;
    const backIn: string[] = [];
    const lines: { variantId: string; quantity: number; unitCost: number | null }[] = [];
    const perProduct = entries.map((e) => {
      const cost = e.cost.trim() ? parseRs(e.cost) : null;
      if (e.cost.trim() && cost == null) invalid = true;
      let n = 0;
      for (const v of e.product.variants) {
        const raw = e.adds[v.id];
        if (raw === undefined || raw === '' || raw === '0') continue;
        const q = Number(raw);
        if (!Number.isInteger(q) || q < 0) {
          invalid = true;
          continue;
        }
        if (q > BIG) big = true;
        n += q;
        lines.push({ variantId: v.id, quantity: q, unitCost: cost });
        if (v.on_hand === 0) {
          const c = e.product.colours.find((x) => x.id === v.colour_id)!;
          backIn.push(`${e.product.name} ${c.name} ${sizeLabel(e.product.kind, v.size)}`);
        }
      }
      items += n;
      if (cost == null && n > 0) costKnown = false;
      value += (cost ?? 0) * n;
      return n;
    });
    return { items, value, costKnown, invalid, big, backIn, lines, perProduct };
  }, [entries]);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/api/stock/receipts', {
        method: 'POST',
        body: { receivedOn: date, reference, note, idempotencyKey: key, lines: summary.lines },
      });
      toast(`${summary.items} items added to stock.`);
      setEntries([]);
      setReference('');
      setNote('');
      setKey(newKey());
      void recent.reload();
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const addColour = async (i: number) => {
    const name = window.prompt('New colour name (e.g. Brown)');
    if (!name?.trim()) return;
    try {
      const p = await api<ProductDetail>(`/api/products/${entries[i]!.product.id}`, {
        method: 'PATCH',
        body: { addColours: [{ name: name.trim() }] },
      });
      update(i, (e) => ({ ...e, product: p }));
    } catch (e) {
      toast((e as ApiError).message, true);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Add stock</h1>
          <div className="sub">
            Type how many arrived in each box. You see the new count before you save.
          </div>
        </div>
        <button
          className="btn primary desk-only"
          disabled={busy || summary.items === 0 || summary.invalid}
          onClick={save}
        >
          <Check /> Save {summary.items} items
        </button>
      </div>
      <div
        style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 20, alignItems: 'start' }}
        className="two-col"
      >
        <div className="col" style={{ gap: 16 }}>
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <label className="field" style={{ width: 170 }}>
              Date
              <input
                className="input"
                type="date"
                value={date}
                max={todayIso()}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label className="field grow">
              Bill / reference (optional)
              <input
                className="input"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Delivery bill 2231"
              />
            </label>
            <label className="field grow">
              Note (optional)
              <input
                className="input"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Winter stock"
              />
            </label>
          </div>
          <div style={{ position: 'relative' }}>
            <div className="search">
              <Search />
              <input
                className="input"
                placeholder={
                  entries.length
                    ? 'Add another product: type name or scan barcode'
                    : 'Add a product: type name or scan barcode'
                }
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) =>
                  e.key === 'Enter' && results.length === 1 && void addProduct(results[0]!.id)
                }
              />
            </div>
            {results.length > 0 && (
              <div
                className="card"
                style={{ position: 'absolute', left: 0, right: 0, top: 46, zIndex: 10, padding: 6 }}
              >
                {results.map((r) => (
                  <button
                    key={r.id}
                    className="me-card"
                    style={{ background: 'none' }}
                    onClick={() => void addProduct(r.id)}
                  >
                    <div className="grow">
                      <div style={{ fontWeight: 600 }}>{r.name}</div>
                      <div className="tiny muted">
                        {r.code} · now {r.total} in shop
                      </div>
                    </div>
                    {entries.some((e) => e.product.id === r.id) && (
                      <span className="badge teal">added</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {entries.map((e, i) => {
            const p = e.product;
            const unit = p.kind === 'shoes' ? 'pairs' : 'pcs';
            const adding = summary.perProduct[i] ?? 0;
            const by = new Map(p.variants.map((v) => [`${v.colour_id}|${v.size}`, v]));
            if (!e.open) {
              return (
                <button
                  key={p.id}
                  className="card pad spread"
                  style={{ textAlign: 'left' }}
                  onClick={() => setEntries((es) => es.map((x, j) => ({ ...x, open: j === i })))}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{p.name}</div>
                    <div className="tiny muted">
                      {p.colours
                        .map(
                          (c) =>
                            `${c.name} ` +
                            p.sizes
                              .map((s) => {
                                const v = by.get(`${c.id}|${s}`);
                                const a = v ? Number(e.adds[v.id] || 0) : 0;
                                return a ? `${s} +${a}` : '';
                              })
                              .filter(Boolean)
                              .join(' · '),
                        )
                        .filter((t) => t.includes('+'))
                        .join(' | ') || 'Nothing typed yet'}
                    </div>
                  </div>
                  <span className="row teal" style={{ fontWeight: 600 }}>
                    +{adding} {unit} <ChevronDown size={16} />
                  </span>
                </button>
              );
            }
            return (
              <div key={p.id} className="card pad">
                <div className="spread" style={{ marginBottom: 12, alignItems: 'flex-start' }}>
                  <div>
                    <h3 style={{ fontSize: 17 }}>{p.name}</h3>
                    <div className="tiny muted">
                      {p.code} · now {p.total} {unit} in shop
                    </div>
                  </div>
                  <div className="row">
                    <div className="right">
                      <div className="teal" style={{ fontWeight: 700 }}>
                        +{adding} {unit}
                      </div>
                      <div className="tiny muted">
                        {p.total} → {p.total + adding} after saving
                      </div>
                    </div>
                    <button
                      className="icon-btn"
                      onClick={() =>
                        setEntries((es) => es.map((x, j) => (j === i ? { ...x, open: false } : x)))
                      }
                      aria-label="Collapse"
                    >
                      <ChevronUp size={18} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => setEntries((es) => es.filter((_, j) => j !== i))}
                      aria-label="Remove"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </div>
                <div className="scroll-x">
                  <table className="size-grid">
                    <thead>
                      <tr>
                        <th className="colour" />
                        {p.sizes.map((s) => (
                          <th key={s}>{sizeLabel(p.kind, s)}</th>
                        ))}
                        <th className="total">Adding</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.colours.map((c) => {
                        let rowAdd = 0;
                        return (
                          <tr key={c.id}>
                            <td className="colour">
                              <span className="row" style={{ gap: 8 }}>
                                <Dot name={c.name} hex={c.hex} />
                                {c.name}
                              </span>
                            </td>
                            {p.sizes.map((s) => {
                              const v = by.get(`${c.id}|${s}`);
                              if (!v) return <td key={s} />;
                              const raw = e.adds[v.id] ?? '';
                              const n = Number(raw || 0);
                              rowAdd += Number.isFinite(n) ? n : 0;
                              return (
                                <td key={s}>
                                  <div className="add-cell">
                                    <input
                                      className={`box ${n > 0 ? 'has' : ''}`}
                                      inputMode="numeric"
                                      aria-label={`${c.name} ${s}`}
                                      value={n > 0 ? `+${n}` : raw === '0' ? '0' : ''}
                                      placeholder="0"
                                      onFocus={(ev) => ev.target.select()}
                                      onChange={(ev) => {
                                        const val = ev.target.value.replace(/\D/g, '').slice(0, 4);
                                        update(i, (x) => ({
                                          ...x,
                                          adds: { ...x.adds, [v.id]: val },
                                        }));
                                      }}
                                    />
                                    <span
                                      className={`ba ${v.on_hand === 0 && n > 0 ? 'back' : ''}`}
                                    >
                                      {n > 0 ? `${v.on_hand} → ${v.on_hand + n}` : v.on_hand}
                                    </span>
                                  </div>
                                </td>
                              );
                            })}
                            <td className="total teal num">{rowAdd ? `+${rowAdd}` : 0}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div
                  className="row wrap"
                  style={{ marginTop: 12, justifyContent: 'space-between' }}
                >
                  <div className="row wrap" style={{ gap: 8 }}>
                    <button
                      className="btn sm"
                      onClick={() => {
                        const v = window.prompt('How many in every size and colour?', '1');
                        const n = Number(v);
                        if (!Number.isInteger(n) || n < 0) return;
                        update(i, (x) => ({
                          ...x,
                          adds: Object.fromEntries(p.variants.map((vv) => [vv.id, String(n)])),
                        }));
                      }}
                    >
                      Same number in every size
                    </button>
                    {can('products.edit') && (
                      <button className="btn sm" onClick={() => void addColour(i)}>
                        + Add a colour
                      </button>
                    )}
                    <button
                      className="btn sm ghost"
                      onClick={() => update(i, (x) => ({ ...x, adds: {} }))}
                    >
                      Clear
                    </button>
                  </div>
                  <label className="row small" style={{ gap: 8 }}>
                    <span className="muted">
                      Cost per {p.kind === 'shoes' ? 'pair' : 'piece'} (optional)
                    </span>
                    <input
                      className="input"
                      style={{ width: 110 }}
                      inputMode="decimal"
                      placeholder="Rs"
                      value={e.cost}
                      onChange={(ev) => update(i, (x) => ({ ...x, cost: ev.target.value }))}
                    />
                  </label>
                </div>
              </div>
            );
          })}
          {entries.length === 0 && (
            <div className="card pad empty">
              Search for a product above to start. Each delivery is saved all together.
            </div>
          )}
        </div>

        <div className="col" style={{ gap: 16 }}>
          <div className="card pad col" style={{ gap: 8 }}>
            <h3>This delivery</h3>
            {entries.map((e, i) => (
              <div key={e.product.id} className="spread small">
                <span>{e.product.name}</span>
                <span className="num">
                  {summary.perProduct[i]} {e.product.kind === 'shoes' ? 'pairs' : 'pcs'}
                </span>
              </div>
            ))}
            <div className="spread" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
              <b>Total</b>
              <b>{summary.items} items</b>
            </div>
            <div className="spread small">
              <span className="muted">Value at cost</span>
              <span className="num">
                {summary.costKnown
                  ? rs(summary.value)
                  : summary.value
                    ? `${rs(summary.value)}+`
                    : '—'}
              </span>
            </div>
          </div>
          {summary.items > 0 && (
            <div className="card pad">
              <h3 style={{ marginBottom: 8, fontSize: 14 }}>Checked before saving</h3>
              <ul className="checks">
                {summary.backIn.slice(0, 3).map((b) => (
                  <li key={b}>
                    <Check /> {b} was out of stock and is back
                  </li>
                ))}
                {summary.backIn.length > 3 && (
                  <li>
                    <Check /> and {summary.backIn.length - 3} more sizes back in stock
                  </li>
                )}
                <li>
                  <Check style={{ color: summary.invalid ? 'var(--red)' : undefined }} />{' '}
                  {summary.invalid ? 'Some numbers are not valid' : 'No negative or blank numbers'}
                </li>
                <li>
                  <Check style={{ color: summary.big ? 'var(--amber)' : undefined }} />{' '}
                  {summary.big
                    ? `A box is over ${BIG}. Check it is right.`
                    : `Nothing unusually large (no box over ${BIG})`}
                </li>
              </ul>
            </div>
          )}
          <div className="notice info">
            <b>Saved once, safely</b>
            All items are saved together or not at all, so the count never ends up half-updated.
            Every box is kept in history with your name.
          </div>
          {err && <div className="notice err">{err}</div>}
          <button
            className="btn primary big"
            disabled={busy || summary.items === 0 || summary.invalid}
            onClick={save}
          >
            {busy ? <span className="spinner" /> : <Check />} Save {summary.items} items
          </button>
          <div className="card pad">
            <h3 style={{ marginBottom: 8, fontSize: 14 }}>Recent deliveries</h3>
            {recent.data?.receipts.slice(0, 4).map((r) => (
              <div key={r.id} className="spread" style={{ padding: '6px 0' }}>
                <div>
                  <div className="small" style={{ fontWeight: 500 }}>
                    {r.reference || 'Stock in'}
                  </div>
                  <div className="tiny muted">
                    {longDate(r.received_on)} · by {r.staff.split(' ')[0]}
                  </div>
                </div>
                <span className="green small" style={{ fontWeight: 600 }}>
                  +{r.items} items
                </span>
              </div>
            ))}
          </div>
          <button className="btn ghost small" onClick={() => nav('/stock')}>
            Open Stock
          </button>
        </div>
      </div>
    </div>
  );
}
