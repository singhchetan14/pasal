import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Plus, ScanLine, X } from 'lucide-react';
import {
  CASHIER_DISCOUNT_LIMIT,
  changeDue,
  computeBill,
  formatPhone,
  parseRs,
  PAYMENT_LABEL,
  PAYMENT_METHODS,
  sizeLabel,
  stockLevel,
  type PaymentMethod,
} from '@pasal/shared';
import { api, ApiError, newKey } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useDebounced, useFetch, useIsMobile } from '../lib/useFetch';
import { initials, rs } from '../lib/format';
import type { Customer, ProductDetail, ProductRow, Sale } from '../lib/types';
import { Dot, ErrorNote, Stepper, toast } from '../components/ui';
import { ProductThumb } from '../components/ProductThumb';
import { CustomerPicker } from '../components/CustomerPicker';
import { ApprovalDialog, type Approval } from '../components/Approval';

interface Line {
  variantId: string;
  productId: string;
  name: string;
  kind: ProductRow['kind'];
  colour: string;
  size: string;
  price: number;
  qty: number;
  max: number;
}

interface Draft {
  lines: Line[];
  customer: Customer | null;
  discount: number;
  method: PaymentMethod;
  key: string;
}

const STORE = 'pasal:bill';
const emptyDraft = (): Draft => ({
  lines: [],
  customer: null,
  discount: 0,
  method: 'cash',
  key: newKey(),
});

function loadDraft(): Draft {
  try {
    const d = JSON.parse(sessionStorage.getItem(STORE) ?? '') as Draft;
    if (Array.isArray(d.lines)) return d;
  } catch {
    /* new bill */
  }
  return emptyDraft();
}

export function Sell() {
  const nav = useNavigate();
  const { me } = useAuth();
  const mobile = useIsMobile();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 200);
  const [kind, setKind] = useState<'' | 'shoes' | 'clothing'>('');
  const list = useFetch<{ products: ProductRow[] }>(
    `/api/products?kind=${kind}&q=${encodeURIComponent(dq)}`.replace('kind=&', ''),
  );
  const [open, setOpen] = useState<ProductDetail | null>(null);
  const [colourId, setColourId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [cashText, setCashText] = useState('');
  const [discountText, setDiscountText] = useState('');
  const [showDiscount, setShowDiscount] = useState(false);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [approval, setApproval] = useState<{ error: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => sessionStorage.setItem(STORE, JSON.stringify(draft)), [draft]);

  // "New sale for Sita" from Customers.
  useEffect(() => {
    const cid = params.get('customer');
    if (!cid) return;
    void api<Customer>(`/api/customers/${cid}`)
      .then((c) => setDraft((d) => ({ ...d, customer: c })))
      .catch(() => undefined);
  }, [params]);

  const bill = useMemo(() => {
    try {
      return computeBill(
        draft.lines.map((l) => ({ quantity: l.qty, unitPrice: l.price })),
        draft.discount,
      );
    } catch {
      return computeBill(
        draft.lines.map((l) => ({ quantity: l.qty, unitPrice: l.price })),
        0,
      );
    }
  }, [draft]);
  const discountTooBig = draft.discount > bill.subtotal;
  const cash = parseRs(cashText);
  const change = cash != null ? changeDue(bill.total, cash) : null;
  const cashier = me?.staff.role === 'cashier';

  const openProduct = async (p: ProductRow) => {
    setPicked(null);
    if (open?.id === p.id) {
      setOpen(null);
      return;
    }
    const d = await api<ProductDetail>(`/api/products/${p.id}`);
    setOpen(d);
    const firstWithStock = d.colours.find((c) =>
      d.variants.some((v) => v.colour_id === c.id && v.on_hand > 0),
    );
    setColourId((firstWithStock ?? d.colours[0])?.id ?? null);
  };

  const addVariant = (variantId: string) => {
    if (!open) return;
    const v = open.variants.find((x) => x.id === variantId)!;
    const colour = open.colours.find((c) => c.id === v.colour_id)!;
    setDraft((d) => {
      const existing = d.lines.find((l) => l.variantId === variantId);
      const inBill = existing?.qty ?? 0;
      if (inBill >= v.on_hand) {
        toast(
          `Only ${v.on_hand} left of ${open.name} ${colour.name} ${sizeLabel(open.kind, v.size)}`,
          true,
        );
        return d;
      }
      const lines = existing
        ? d.lines.map((l) =>
            l.variantId === variantId ? { ...l, qty: l.qty + 1, max: v.on_hand } : l,
          )
        : [
            ...d.lines,
            {
              variantId,
              productId: open.id,
              name: open.name,
              kind: open.kind,
              colour: colour.name,
              size: v.size,
              price: open.price,
              qty: 1,
              max: v.on_hand,
            },
          ];
      return { ...d, lines };
    });
    if (mobile) {
      setOpen(null);
      toast(`${sizeLabel(open.kind, v.size)} ${colour.name} added`);
    } else setPicked(variantId);
  };

  const onSearchEnter = async () => {
    const term = q.trim();
    if (!term) return;
    const r = await api<{ products: ProductRow[] }>(`/api/products?q=${encodeURIComponent(term)}`);
    if (r.products.length === 1) {
      await openProduct(r.products[0]!);
      setQ('');
    }
  };

  const charge = async (appr?: Approval) => {
    setError(null);
    if (draft.method === 'cash' && (cash == null || change == null)) {
      setError('Enter the cash received (at least the total).');
      return;
    }
    if (cashier && draft.discount > CASHIER_DISCOUNT_LIMIT && !appr) {
      setApproval({ error: null });
      return;
    }
    setBusy(true);
    try {
      const sale = await api<Sale>('/api/sales', {
        method: 'POST',
        body: {
          customerId: draft.customer?.id ?? null,
          lines: draft.lines.map((l) => ({ variantId: l.variantId, quantity: l.qty })),
          discount: draft.discount,
          method: draft.method,
          cashReceived: draft.method === 'cash' ? cash : null,
          approval: appr,
          idempotencyKey: draft.key,
        },
      });
      setApproval(null);
      setDraft(emptyDraft());
      setCashText('');
      setDiscountText('');
      setShowDiscount(false);
      setOpen(null);
      void list.reload();
      nav(`/receipt/${sale.id}?new=1`);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'needs_approval') setApproval({ error: null });
      else if (approval && (err.status === 401 || err.status === 423 || err.status === 403))
        setApproval({ error: err.message });
      else {
        setApproval(null);
        setError(err.message);
        // Stock changed under us: get fresh counts.
        if (err.status === 409) void list.reload();
      }
    } finally {
      setBusy(false);
    }
  };

  const colour = open?.colours.find((c) => c.id === colourId);
  const sizes = open ? open.sizes : [];

  const billPanel = (
    <aside className="sell-bill">
      <div className="spread">
        <h2 style={{ fontSize: 20 }}>
          {draft.lines.length
            ? `Bill · ${draft.lines.reduce((a, l) => a + l.qty, 0)} items`
            : 'New bill'}
        </h2>
        {draft.lines.length > 0 && (
          <button
            className="link-btn"
            style={{ color: 'var(--red)' }}
            onClick={() => {
              setDraft(emptyDraft());
              setCashText('');
              setDiscountText('');
            }}
          >
            Clear
          </button>
        )}
      </div>
      <div className="cust-box" style={{ marginTop: 14 }}>
        {draft.customer ? (
          <>
            <span className="avatar">{initials(draft.customer.name)}</span>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{draft.customer.name}</div>
              <div className="tiny muted">
                {draft.customer.phone ? formatPhone(draft.customer.phone) : ''}
              </div>
            </div>
          </>
        ) : (
          <div className="grow muted">Walk-in customer</div>
        )}
        <button className="link-btn" onClick={() => setPickCustomer(true)}>
          {draft.customer ? 'Change' : 'Add customer'}
        </button>
      </div>

      <div style={{ marginTop: 8 }}>
        {draft.lines.map((l) => (
          <div className="bill-line" key={l.variantId}>
            <div className="what">
              <div style={{ fontWeight: 500 }}>{l.name}</div>
              <div className="tiny muted">
                {l.colour} · {sizeLabel(l.kind, l.size)}
              </div>
            </div>
            <Stepper
              small
              label={l.name}
              value={l.qty}
              min={0}
              max={l.max}
              onChange={(n) =>
                setDraft((d) => ({
                  ...d,
                  lines:
                    n === 0
                      ? d.lines.filter((x) => x.variantId !== l.variantId)
                      : d.lines.map((x) => (x.variantId === l.variantId ? { ...x, qty: n } : x)),
                }))
              }
            />
            <div className="amt num">{rs(l.price * l.qty)}</div>
          </div>
        ))}
        {draft.lines.length === 0 && (
          <div className="empty small">Scan or tap a product, then pick colour and size.</div>
        )}
        {draft.lines.length > 0 && (
          <div className="spread" style={{ padding: '14px 0' }}>
            <span className="muted">Discount</span>
            {showDiscount || draft.discount > 0 ? (
              <span className="row" style={{ gap: 6 }}>
                <input
                  className="input"
                  style={{ width: 110, minHeight: 34, padding: '6px 10px', textAlign: 'right' }}
                  inputMode="decimal"
                  placeholder="Rs 0"
                  value={discountText}
                  autoFocus={showDiscount && draft.discount === 0}
                  onChange={(e) => {
                    setDiscountText(e.target.value);
                    setDraft((d) => ({ ...d, discount: parseRs(e.target.value) ?? 0 }));
                  }}
                />
                {cashier && draft.discount > CASHIER_DISCOUNT_LIMIT && (
                  <span className="badge low">needs approval</span>
                )}
              </span>
            ) : (
              <button className="link-btn" onClick={() => setShowDiscount(true)}>
                Add discount
              </button>
            )}
          </div>
        )}
      </div>

      <div style={{ marginTop: 'auto', paddingTop: 16 }} className="col">
        <div className="total-box">
          <div className="spread">
            <span style={{ fontWeight: 600 }}>Total to pay</span>
            <span className="big num">{rs(bill.total, true)}</span>
          </div>
          <div className="tiny muted" style={{ marginTop: 4 }}>
            {bill.discount > 0 &&
              `${rs(bill.subtotal, true)} − ${rs(bill.discount, true)} discount · `}
            VAT 13% included: {rs(bill.vat, true)}
          </div>
          {discountTooBig && <div className="tiny red">Discount is more than the bill.</div>}
        </div>
        <div className="pay-methods">
          {PAYMENT_METHODS.map((m) => (
            <button
              key={m}
              className={draft.method === m ? 'on' : ''}
              onClick={() => setDraft((d) => ({ ...d, method: m }))}
            >
              {PAYMENT_LABEL[m]}
            </button>
          ))}
        </div>
        {draft.method === 'cash' && (
          <div className="card" style={{ padding: '10px 14px' }}>
            <div className="spread tiny muted">
              <span>Cash received</span>
              <span>Give change</span>
            </div>
            <div className="spread">
              <input
                className="input"
                style={{
                  border: 0,
                  padding: 0,
                  minHeight: 32,
                  fontSize: 18,
                  fontWeight: 700,
                  boxShadow: 'none',
                  width: '55%',
                }}
                inputMode="decimal"
                placeholder="Rs 0"
                value={cashText}
                onChange={(e) => setCashText(e.target.value)}
                aria-label="Cash received"
              />
              <span className="teal num" style={{ fontSize: 18, fontWeight: 700 }}>
                {change != null ? rs(change, true) : '—'}
              </span>
            </div>
          </div>
        )}
        {error && <div className="notice err">{error}</div>}
        <button
          className="btn primary big"
          disabled={busy || draft.lines.length === 0 || discountTooBig}
          onClick={() => charge()}
        >
          {busy ? <span className="spinner" /> : <Check />} Charge {rs(bill.total, true)}
        </button>
      </div>
    </aside>
  );

  return (
    <div className="sell">
      <div className="sell-products">
        {mobile && (
          <div className="spread" style={{ marginBottom: 12 }}>
            <h1>Sell</h1>
            {draft.lines.length > 0 && (
              <a href="#bill" className="small" style={{ fontWeight: 600 }}>
                Bill · {draft.lines.reduce((a, l) => a + l.qty, 0)} items
              </a>
            )}
          </div>
        )}
        <div className="search">
          <ScanLine />
          <input
            ref={searchRef}
            className="input"
            style={{ minHeight: 48 }}
            placeholder="Scan barcode or type product name…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void onSearchEnter()}
            autoFocus={!mobile}
          />
        </div>
        <div className="row wrap" style={{ marginTop: 16, gap: 8 }}>
          {(
            [
              ['', 'All'],
              ['shoes', 'Shoes'],
              ['clothing', 'Clothing'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} className={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <ErrorNote error={list.error} onRetry={list.reload} />
        <div className="prod-grid">
          {list.data?.products.map((p) => (
            <button
              key={p.id}
              className={`prod-card ${open?.id === p.id ? 'on' : ''}`}
              onClick={() => void openProduct(p)}
            >
              {(!mobile || p.has_photo) && (
                <div className="thumb">
                  <ProductThumb id={p.id} hasPhoto={p.has_photo} colours={p.colours} />
                </div>
              )}
              <div className="grow">
                <div className="name">{p.name}</div>
                {mobile && (
                  <div className="row" style={{ gap: 4, marginTop: 4 }}>
                    {p.colours.map((c) => (
                      <Dot key={c.id} name={c.name} hex={c.hex} />
                    ))}
                    <span className="left" style={{ marginLeft: 4 }}>
                      {p.total} left
                    </span>
                  </div>
                )}
              </div>
              <div className="meta">
                <span className="num" style={{ fontWeight: 600 }}>
                  {rs(p.price)}
                </span>
                {!mobile && (
                  <span className={`left ${p.total <= 5 ? 'amber' : ''}`}>{p.total} left</span>
                )}
              </div>
            </button>
          ))}
        </div>
        {list.data && list.data.products.length === 0 && (
          <div className="empty">No product matches “{dq}”.</div>
        )}

        {open && (
          <div className="picker">
            <div className="spread">
              <div>
                <h3 style={{ fontSize: 16 }}>{open.name} · pick colour and size</h3>
                {mobile && <div className="tiny muted">{rs(open.price)}</div>}
              </div>
              <button className="icon-btn" onClick={() => setOpen(null)} aria-label="Close">
                <X size={20} />
              </button>
            </div>
            <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
              {open.colours.map((c) => (
                <button
                  key={c.id}
                  className={`chip ${colourId === c.id ? 'on' : ''}`}
                  onClick={() => {
                    setColourId(c.id);
                    setPicked(null);
                  }}
                >
                  <Dot name={c.name} hex={c.hex} /> {c.name}
                </button>
              ))}
            </div>
            <div className="size-btns">
              {sizes.map((s) => {
                const v = open.variants.find((x) => x.colour_id === colourId && x.size === s);
                const n = v?.on_hand ?? 0;
                const inBill = draft.lines.find((l) => l.variantId === v?.id)?.qty ?? 0;
                const left = n - inBill;
                const lvl = stockLevel(left);
                return (
                  <button
                    key={s}
                    className={`size-btn ${left <= 0 ? 'none' : lvl === 'low' ? 'low' : ''} ${picked === v?.id ? 'on' : ''}`}
                    disabled={!v || left <= 0}
                    onClick={() => v && (mobile ? setPicked(v.id) : addVariant(v.id))}
                  >
                    <b>{s}</b>
                    <span>{left <= 0 ? 'none' : `${left} left`}</span>
                  </button>
                );
              })}
            </div>
            {mobile && (
              <button
                className="btn primary big"
                style={{ marginTop: 14 }}
                disabled={!picked}
                onClick={() => picked && addVariant(picked)}
              >
                <Plus />{' '}
                {picked
                  ? `Add ${sizeLabel(open.kind, open.variants.find((v) => v.id === picked)!.size)} ${colour?.name ?? ''} to bill`
                  : 'Pick a size'}{' '}
                · {rs(open.price)}
              </button>
            )}
          </div>
        )}
      </div>
      <div id="bill">{billPanel}</div>
      {pickCustomer && (
        <CustomerPicker
          onClose={() => setPickCustomer(false)}
          onPick={(c) => {
            setDraft((d) => ({ ...d, customer: c }));
            setPickCustomer(false);
          }}
        />
      )}
      {approval && (
        <ApprovalDialog
          what={`A discount of ${rs(draft.discount)} is over the cashier limit of ${rs(CASHIER_DISCOUNT_LIMIT)}`}
          error={approval.error}
          onClose={() => setApproval(null)}
          onApprove={(a) => void charge(a)}
        />
      )}
    </div>
  );
}
