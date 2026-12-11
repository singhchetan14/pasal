import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Download, Pencil, Plus, Search } from 'lucide-react';
import { sizeLabel, stockLevel } from '@pasal/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useDebounced, useFetch, useIsMobile } from '../lib/useFetch';
import { rs, time, when } from '../lib/format';
import type { Move, ProductDetail, ProductRow } from '../lib/types';
import { Dot, ErrorNote, Loading, Modal, toast } from '../components/ui';
import { HistoryTable } from '../components/History';

interface ListData {
  products: ProductRow[];
  counts: { all: number; shoes: number; clothing: number; low: number; out: number };
}

export function Stock() {
  const { id } = useParams();
  const nav = useNavigate();
  const mobile = useIsMobile();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const filter = params.get('filter') ?? '';
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const qs = new URLSearchParams();
  if (dq) qs.set('q', dq);
  if (filter === 'shoes' || filter === 'clothing') qs.set('kind', filter);
  if (filter === 'low' || filter === 'out') qs.set('filter', filter);
  const list = useFetch<ListData>(`/api/products?${qs}`);
  const selected = id ?? (mobile ? null : (list.data?.products[0]?.id ?? null));

  const chips: [string, string, number | undefined][] = [
    ['', 'All', list.data?.counts.all],
    ['shoes', 'Shoes', list.data?.counts.shoes],
    ['clothing', 'Clothing', list.data?.counts.clothing],
    ['low', 'Low', list.data?.counts.low],
    ['out', 'Out', list.data?.counts.out],
  ];

  const listPanel = (
    <div
      className="card pad col"
      style={{ gap: 12, position: mobile ? 'static' : 'sticky', top: 16 }}
    >
      <div className="search">
        <Search />
        <input
          className="input"
          placeholder="Search name, code or scan"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        {chips.map(([k, label, n]) => (
          <button
            key={k}
            className={`chip ${filter === k ? 'on' : ''}`}
            style={{ padding: '5px 11px', fontSize: 13 }}
            onClick={() => setParams(k ? { filter: k } : {})}
          >
            {label} {n !== undefined && <span className="count">{n}</span>}
          </button>
        ))}
      </div>
      <ErrorNote error={list.error} onRetry={list.reload} />
      <div
        style={{
          maxHeight: mobile ? 'none' : 'calc(100vh - 290px)',
          overflow: 'auto',
          margin: '0 -8px',
        }}
      >
        {list.data?.products.map((p) => {
          const lvl =
            p.total === 0 ? 'out' : p.low > 0 || p.out > 0 ? (p.total <= 10 ? 'low' : '') : '';
          return (
            <Link
              key={p.id}
              to={`/stock/${p.id}${filter ? `?filter=${filter}` : ''}`}
              className="spread"
              style={{
                padding: '10px 10px',
                borderRadius: 8,
                color: 'inherit',
                background: selected === p.id ? 'var(--teal-soft)' : undefined,
              }}
            >
              <div className="grow">
                <div
                  style={{ fontWeight: 600, color: selected === p.id ? 'var(--teal)' : undefined }}
                >
                  {p.name}
                </div>
                <div className="tiny muted">
                  {p.code} · {rs(p.price)}
                </div>
              </div>
              {lvl === 'low' && <span className="badge low">low</span>}
              {lvl === 'out' && <span className="badge out">out</span>}
              <div className="right" style={{ minWidth: 44 }}>
                <div className="num" style={{ fontWeight: 600 }}>
                  {p.total}
                </div>
                <div className="tiny muted">in stock</div>
              </div>
            </Link>
          );
        })}
        {list.data && list.data.products.length === 0 && (
          <div className="empty small">Nothing here.</div>
        )}
      </div>
    </div>
  );

  if (mobile && id)
    return (
      <ProductStock
        id={id}
        onChanged={list.reload}
        back={() => nav(`/stock${filter ? `?filter=${filter}` : ''}`)}
      />
    );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Stock</h1>
          <div className="sub">Exact count of every size and colour in the shop right now</div>
        </div>
        <div className="row">
          {can('reports') && !mobile && (
            <a className="btn" href="/api/stock/history.csv" download>
              <Download /> Export history
            </a>
          )}
          {can('products.edit') && (
            <button className="btn primary" onClick={() => nav('/products/new')}>
              <Plus /> Add product
            </button>
          )}
        </div>
      </div>
      {mobile ? (
        listPanel
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '320px 1fr',
            gap: 20,
            alignItems: 'start',
          }}
        >
          {listPanel}
          {selected ? (
            <ProductStock id={selected} onChanged={list.reload} />
          ) : list.data ? (
            <div className="card pad empty">Pick a product.</div>
          ) : (
            <Loading />
          )}
        </div>
      )}
    </div>
  );
}

function ProductStock({
  id,
  onChanged,
  back,
}: {
  id: string;
  onChanged: () => void;
  back?: () => void;
}) {
  const { can } = useAuth();
  const nav = useNavigate();
  const product = useFetch<ProductDetail>(`/api/products/${id}`);
  const [cell, setCell] = useState<string | null>(null);
  const history = useFetch<{ moves: Move[] }>(
    `/api/stock/history?productId=${id}&limit=30${cell ? `&variantId=${cell}` : ''}`,
  );
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setCell(null);
    setEditing(false);
    setEdits({});
  }, [id]);

  const p = product.data;
  const grid = useMemo(() => {
    if (!p) return null;
    const by = new Map(p.variants.map((v) => [`${v.colour_id}|${v.size}`, v]));
    return { by };
  }, [p]);
  if (product.error) return <ErrorNote error={product.error} onRetry={product.reload} />;
  if (!p || !grid) return <Loading />;

  const changes = p.variants
    .filter(
      (v) => edits[v.id] !== undefined && edits[v.id] !== '' && Number(edits[v.id]) !== v.on_hand,
    )
    .map((v) => ({ v, newCount: Number(edits[v.id]) }));
  const colTotals = p.sizes.map((s) =>
    p.colours.reduce((a, c) => a + (grid.by.get(`${c.id}|${s}`)?.on_hand ?? 0), 0),
  );
  const lowBoxes = p.variants.filter((v) => stockLevel(v.on_hand) === 'low').length;
  const outBoxes = p.variants.filter((v) => v.on_hand === 0).length;
  const selectedV = p.variants.find((v) => v.id === cell);
  const selectedColour = selectedV && p.colours.find((c) => c.id === selectedV.colour_id);
  const unit = p.kind === 'shoes' ? 'pairs' : 'pcs';

  const save = async () => {
    setErr(null);
    try {
      await api('/api/stock/corrections', {
        method: 'POST',
        body: {
          note,
          counts: changes.map((c) => ({
            variantId: c.v.id,
            expectedBefore: c.v.on_hand,
            newCount: c.newCount,
          })),
        },
      });
      toast(`${changes.length} count${changes.length === 1 ? '' : 's'} corrected. History kept.`);
      setConfirm(false);
      setEditing(false);
      setEdits({});
      setNote('');
      void product.reload();
      void history.reload();
      onChanged();
    } catch (e) {
      setErr((e as ApiError).message);
      if ((e as ApiError).status === 409) void product.reload();
    }
  };

  return (
    <div className="col" style={{ gap: 16 }}>
      {back && (
        <button className="link-btn row" style={{ gap: 4 }} onClick={back}>
          <ArrowLeft size={16} /> Stock
        </button>
      )}
      <div className="card pad">
        <div className="spread" style={{ alignItems: 'flex-start', marginBottom: 16 }}>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            {p.has_photo && (
              <img
                src={`/api/products/${p.id}/photo`}
                alt=""
                style={{
                  width: 56,
                  height: 56,
                  objectFit: 'contain',
                  borderRadius: 8,
                  background: '#f3f4f6',
                }}
              />
            )}
            <div>
              <h2 style={{ fontSize: 20 }}>{p.name}</h2>
              <div className="small muted">
                {p.code} · {p.kind === 'shoes' ? 'Shoes' : 'Clothing'} · {rs(p.price)} per{' '}
                {p.kind === 'shoes' ? 'pair' : 'piece'} · VAT included
              </div>
            </div>
          </div>
          <div className="row">
            {can('products.edit') && (
              <button className="btn sm" onClick={() => nav(`/products/${p.id}/edit`)}>
                Edit
              </button>
            )}
            {can('stock.correct') && !editing && (
              <button className="btn sm" onClick={() => setEditing(true)}>
                <Pencil size={14} /> Correct count
              </button>
            )}
          </div>
        </div>
        <div className="grid-4" style={{ marginBottom: 12 }}>
          <div>
            <div className="tiny muted">In shop</div>
            <div style={{ fontWeight: 700, fontSize: 18 }}>
              {p.total} {unit}
            </div>
          </div>
          <div>
            <div className="tiny muted">Value</div>
            <div style={{ fontWeight: 700, fontSize: 18 }} className="num">
              {rs(p.value)}
            </div>
          </div>
          <div>
            <div className="tiny muted">Sold this month</div>
            <div style={{ fontWeight: 700, fontSize: 18 }}>
              {p.soldThisMonth} {unit}
            </div>
          </div>
          <div>
            <div className="tiny muted">Last change</div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              {p.lastChange
                ? `${time(p.lastChange.created_at)} · ${p.lastChange.bill_no ? `sale #${p.lastChange.bill_no}` : p.lastChange.kind.replace('_', ' ')}`
                : '—'}
            </div>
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
                <th className="total">Total</th>
              </tr>
            </thead>
            <tbody>
              {p.colours.map((c) => {
                const rowTotal = p.sizes.reduce(
                  (a, s) => a + (grid.by.get(`${c.id}|${s}`)?.on_hand ?? 0),
                  0,
                );
                return (
                  <tr key={c.id}>
                    <td className="colour">
                      <span className="row" style={{ gap: 8 }}>
                        <Dot name={c.name} hex={c.hex} /> {c.name}
                      </span>
                    </td>
                    {p.sizes.map((s) => {
                      const v = grid.by.get(`${c.id}|${s}`);
                      if (!v)
                        return (
                          <td key={s}>
                            <span className="cell na">—</span>
                          </td>
                        );
                      const lvl = stockLevel(v.on_hand);
                      if (editing) {
                        const val = edits[v.id] ?? String(v.on_hand);
                        const changed =
                          edits[v.id] !== undefined && Number(edits[v.id]) !== v.on_hand;
                        return (
                          <td key={s}>
                            <span className={`cell edit ${changed ? 'sel' : ''}`}>
                              <input
                                inputMode="numeric"
                                aria-label={`${c.name} ${s}`}
                                value={val}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) =>
                                  setEdits((x) => ({
                                    ...x,
                                    [v.id]: e.target.value.replace(/\D/g, '').slice(0, 5),
                                  }))
                                }
                              />
                            </span>
                          </td>
                        );
                      }
                      return (
                        <td key={s}>
                          <button
                            className={`cell ${lvl === 'ok' ? '' : lvl} ${cell === v.id ? 'sel' : ''}`}
                            onClick={() => setCell(cell === v.id ? null : v.id)}
                            title="Show history"
                          >
                            {v.on_hand}
                          </button>
                        </td>
                      );
                    })}
                    <td className="total num">{rowTotal}</td>
                  </tr>
                );
              })}
              <tr>
                <td className="colour muted">Total</td>
                {colTotals.map((t, i) => (
                  <td key={i} className="num" style={{ textAlign: 'center', fontWeight: 600 }}>
                    {t}
                  </td>
                ))}
                <td className="total num">{p.total}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {editing ? (
          <div className="spread" style={{ marginTop: 12 }}>
            <span className="small muted">
              Type the real count in each box you counted.{' '}
              {changes.length > 0 && <b className="teal">{changes.length} changed</b>}
            </span>
            <div className="row">
              <button
                className="btn sm"
                onClick={() => {
                  setEditing(false);
                  setEdits({});
                }}
              >
                Cancel
              </button>
              <button
                className="btn sm primary"
                disabled={changes.length === 0}
                onClick={() => setConfirm(true)}
              >
                Review {changes.length || ''} changes
              </button>
            </div>
          </div>
        ) : (
          <div className="row small muted" style={{ marginTop: 10, gap: 10 }}>
            <span className="badge out">0 = out</span>
            <span className="badge low">1–2 = low</span>
            <span>
              {lowBoxes} low, {outBoxes} out.{' '}
              {selectedV
                ? `${selectedColour?.name} ${sizeLabel(p.kind, selectedV.size)} selected.`
                : 'Click any box to see its history.'}
            </span>
          </div>
        )}
      </div>

      <div>
        <div className="spread" style={{ marginBottom: 10 }}>
          <h3>
            History ·{' '}
            {selectedV
              ? `${selectedColour?.name} ${sizeLabel(p.kind, selectedV.size)}`
              : 'all recent changes'}
          </h3>
          {cell && (
            <button className="link-btn" onClick={() => setCell(null)}>
              Show all
            </button>
          )}
        </div>
        <div className="card scroll-x">
          {history.data ? <HistoryTable moves={history.data.moves} /> : <Loading />}
        </div>
      </div>

      {confirm && (
        <Modal title="Correct the count" onClose={() => setConfirm(false)}>
          <div className="col">
            <div>
              {changes.map(({ v, newCount }) => {
                const c = p.colours.find((x) => x.id === v.colour_id)!;
                const d = newCount - v.on_hand;
                return (
                  <div key={v.id} className="spread small" style={{ padding: '4px 0' }}>
                    <span>
                      {c.name} · {sizeLabel(p.kind, v.size)}
                    </span>
                    <span className="num">
                      {v.on_hand} → {newCount}{' '}
                      <b className={d > 0 ? 'green' : 'red'}>({d > 0 ? `+${d}` : `−${-d}`})</b>
                    </span>
                  </div>
                );
              })}
            </div>
            <label className="field">
              Why? (kept in history)
              <input
                className="input"
                autoFocus
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Recount on shelf, 1 pair damaged…"
              />
            </label>
            <div className="tiny muted">
              Nothing is deleted. Each change is saved with your name, the time and the count before
              and after.
            </div>
            {err && <div className="notice err">{err}</div>}
            <button className="btn primary big" disabled={note.trim().length < 3} onClick={save}>
              Save corrections
            </button>
          </div>
        </Modal>
      )}
      <div className="tiny faint">Updated {when(new Date())}</div>
    </div>
  );
}
