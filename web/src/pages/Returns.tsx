import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Search } from 'lucide-react';
import {
  PAYMENT_LABEL,
  sizeLabel,
  unitShare,
  vatFromInclusive,
  type Kind,
  type PaymentMethod,
} from '@pasal/shared';
import { api, ApiError, newKey } from '../lib/api';
import { useAuth } from '../lib/auth';
import { initials, longDate, rs } from '../lib/format';
import type { Sale, SaleLine } from '../lib/types';
import { Dot, Stepper } from '../components/ui';
import { ApprovalDialog, type Approval } from '../components/Approval';

interface Option {
  id: string;
  product_id: string;
  size: string;
  on_hand: number;
  colour: string;
  hex: string;
  price: number;
}
interface Lookup extends Sale {
  daysAgo: number;
  returnDays: number;
  withinWindow: boolean;
  exchangeOptions: Option[];
}

interface Pick {
  on: boolean;
  qty: number;
  mode: 'refund' | 'exchange';
  restock: boolean;
  give: string | null; // variant id
  giveColour: string;
}

export function Returns() {
  const nav = useNavigate();
  const { me } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('bill') ? `#${params.get('bill')}` : '');
  const [bill, setBill] = useState<Lookup | null>(null);
  const [findError, setFindError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approval, setApproval] = useState<{ error: string | null } | null>(null);
  const [key, setKey] = useState(newKey);

  const find = async (term = q) => {
    setFindError(null);
    setBill(null);
    setError(null);
    if (!term.trim()) return;
    try {
      const b = await api<Lookup>(`/api/sales/lookup?bill=${encodeURIComponent(term.trim())}`);
      setBill(b);
      setKey(newKey());
      setPicks(
        Object.fromEntries(
          b.lines.map((l) => [
            l.id,
            {
              on: false,
              qty: Math.max(0, l.quantity - l.returned_qty) > 0 ? 1 : 0,
              mode: 'refund',
              restock: true,
              give: null,
              giveColour: l.colour,
            },
          ]),
        ),
      );
    } catch (e) {
      setFindError((e as ApiError).message);
    }
  };

  useEffect(() => {
    if (params.get('bill')) void find(params.get('bill')!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (id: string, p: Partial<Pick>) =>
    setPicks((s) => ({ ...s, [id]: { ...s[id]!, ...p } }));

  const calc = useMemo(() => {
    if (!bill) return null;
    let returned = 0;
    let given = 0;
    const back: { line: SaleLine; qty: number; amount: number; restock: boolean; mode: string }[] =
      [];
    const out: { opt: Option; line: SaleLine; qty: number }[] = [];
    for (const l of bill.lines) {
      const p = picks[l.id];
      if (!p?.on || p.qty <= 0) continue;
      const amount = unitShare(l.net, l.quantity, l.returned_qty, p.qty);
      returned += amount;
      back.push({ line: l, qty: p.qty, amount, restock: p.restock, mode: p.mode });
      if (p.mode === 'exchange' && p.give) {
        const opt = bill.exchangeOptions.find((o) => o.id === p.give)!;
        given += opt.price * p.qty;
        out.push({ opt, line: l, qty: p.qty });
      }
    }
    const missingGive = bill.lines.some(
      (l) => picks[l.id]?.on && picks[l.id]?.mode === 'exchange' && !picks[l.id]?.give,
    );
    return { returned, given, balance: returned - given, back, out, missingGive };
  }, [bill, picks]);

  const complete = async (appr?: Approval) => {
    if (!bill || !calc) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>('/api/returns', {
        method: 'POST',
        body: {
          saleId: bill.id,
          lines: calc.back.map((b) => ({
            saleLineId: b.line.id,
            quantity: b.qty,
            mode: b.mode,
            restock: b.restock,
          })),
          exchange: calc.out.map((o) => ({ variantId: o.opt.id, quantity: o.qty })),
          method,
          reason,
          approval: appr,
          idempotencyKey: key,
        },
      });
      nav(`/credit/${r.id}?new=1`);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'needs_approval') setApproval({ error: null });
      else if (approval && [401, 403, 423].includes(err.status))
        setApproval({ error: err.message });
      else {
        setApproval(null);
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const needsApproval = me?.staff.role === 'cashier';
  const anyPicked = Boolean(calc && calc.back.length > 0);
  const label = (l: { kind: Kind; size: string; colour: string }) =>
    `${l.colour} · ${sizeLabel(l.kind, l.size)}`;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Returns &amp; exchanges</h1>
          <div className="sub">
            Find the bill, tick what comes back, choose refund or exchange. Stock and money update
            together.
          </div>
        </div>
      </div>
      <div
        style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 20, alignItems: 'start' }}
        className="two-col"
      >
        <div className="col" style={{ gap: 16 }}>
          <div className="card pad">
            <h3 style={{ marginBottom: 12 }}>1&nbsp;&nbsp; Find the bill</h3>
            <div className="row">
              <div className="search grow">
                <Search />
                <input
                  className="input"
                  placeholder="Bill number, like #1012"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void find()}
                />
              </div>
              <button className="btn" onClick={() => void find()}>
                Find
              </button>
            </div>
            {findError && (
              <div className="notice err" style={{ marginTop: 12 }}>
                {findError}
              </div>
            )}
            {bill && (
              <div className="cust-box" style={{ marginTop: 12 }}>
                <span className="avatar">{bill.customer ? initials(bill.customer) : 'W'}</span>
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>
                    Bill #{bill.bill_no} · {longDate(bill.created_at)} ·{' '}
                    {bill.customer ?? 'Walk-in'}
                  </div>
                  <div className="tiny muted">
                    Paid {rs(bill.total, true)} by {PAYMENT_LABEL[bill.method as PaymentMethod]}
                    {bill.discount > 0 && ` · ${rs(bill.discount)} bill discount`} ·{' '}
                    {bill.daysAgo === 0
                      ? 'today'
                      : `${bill.daysAgo} day${bill.daysAgo === 1 ? '' : 's'} ago`}
                  </div>
                </div>
                {bill.withinWindow ? (
                  <span className="badge ok">Within {bill.returnDays}-day return window</span>
                ) : (
                  <span className="badge out">Past {bill.returnDays} days: admin only</span>
                )}
              </div>
            )}
          </div>

          {bill && (
            <div className="card pad">
              <h3 style={{ marginBottom: 6 }}>2&nbsp;&nbsp; What is coming back?</h3>
              {bill.lines.map((l, i) => {
                const p = picks[l.id]!;
                const left = l.quantity - l.returned_qty;
                const perItem = left > 0 ? unitShare(l.net, l.quantity, l.returned_qty, 1) : 0;
                const sameProduct = bill.exchangeOptions.filter(
                  (o) => o.product_id === l.product_id,
                );
                const colours = [...new Map(sameProduct.map((o) => [o.colour, o.hex])).entries()];
                const options = sameProduct.filter((o) => o.colour === p.giveColour);
                return (
                  <div
                    key={l.id}
                    style={{
                      padding: '14px 0',
                      borderTop: i ? '1px solid var(--line-soft)' : 0,
                      opacity: left === 0 ? 0.55 : 1,
                    }}
                  >
                    <div className="row" style={{ alignItems: 'flex-start' }}>
                      <input
                        type="checkbox"
                        style={{ width: 20, height: 20, accentColor: 'var(--teal)', marginTop: 2 }}
                        disabled={left === 0}
                        checked={p.on}
                        onChange={(e) => set(l.id, { on: e.target.checked })}
                        aria-label={`Return ${l.product}`}
                      />
                      <div className="grow">
                        <div style={{ fontWeight: 600 }}>{l.product}</div>
                        <div className="tiny muted">
                          {label(l)} ·{' '}
                          {left === 0
                            ? 'already returned'
                            : `returning ${p.on ? p.qty : 0} of ${left}`}
                          {l.returned_qty > 0 && left > 0 && ` (${l.returned_qty} returned before)`}
                        </div>
                      </div>
                      <div className="right">
                        <div className="num" style={{ fontWeight: 600 }}>
                          {rs(perItem, true)}
                        </div>
                        <div className="tiny muted">paid per item</div>
                      </div>
                    </div>
                    {p.on && (
                      <div style={{ paddingLeft: 32, marginTop: 10 }} className="col">
                        <div className="row wrap">
                          <div className="seg">
                            <button
                              className={p.mode === 'refund' ? 'on' : ''}
                              onClick={() => set(l.id, { mode: 'refund' })}
                            >
                              Refund
                            </button>
                            <button
                              className={p.mode === 'exchange' ? 'on' : ''}
                              onClick={() => set(l.id, { mode: 'exchange', restock: true })}
                            >
                              Exchange
                            </button>
                          </div>
                          {left > 1 && (
                            <Stepper
                              small
                              label="How many"
                              value={p.qty}
                              min={1}
                              max={left}
                              onChange={(n) => set(l.id, { qty: n })}
                            />
                          )}
                        </div>
                        {p.mode === 'exchange' ? (
                          <div className="col" style={{ gap: 8 }}>
                            {colours.length > 1 && (
                              <div className="row wrap" style={{ gap: 6 }}>
                                {colours.map(([c, hex]) => (
                                  <button
                                    key={c}
                                    className={`chip ${p.giveColour === c ? 'on' : ''}`}
                                    onClick={() => set(l.id, { giveColour: c, give: null })}
                                  >
                                    <Dot name={c} hex={hex} /> {c}
                                  </button>
                                ))}
                              </div>
                            )}
                            <div className="row wrap" style={{ gap: 6 }}>
                              <span className="small muted">Give instead:</span>
                              {options.map((o) => (
                                <button
                                  key={o.id}
                                  className={`size-btn ${p.give === o.id ? 'on' : ''} ${o.on_hand < p.qty ? 'none' : ''}`}
                                  style={{ minWidth: 64 }}
                                  disabled={o.on_hand < p.qty}
                                  onClick={() => set(l.id, { give: o.id })}
                                >
                                  <b style={{ fontSize: 14 }}>{sizeLabel(l.kind, o.size)}</b>
                                  <span>{o.on_hand > 0 ? `${o.on_hand} left` : 'none'}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="row wrap small">
                            <label className="row" style={{ gap: 6 }}>
                              <input
                                type="radio"
                                checked={p.restock}
                                onChange={() => set(l.id, { restock: true })}
                              />{' '}
                              Back to shelf as sellable stock
                            </label>
                            <label className="row" style={{ gap: 6 }}>
                              <input
                                type="radio"
                                checked={!p.restock}
                                onChange={() => set(l.id, { restock: false })}
                              />{' '}
                              Damaged, not back to stock
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {bill && (
            <label className="field">
              Reason (optional)
              <input
                className="input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Shoe too small; T-shirt not needed"
              />
            </label>
          )}
        </div>

        <div className="col" style={{ gap: 16 }}>
          <div className="card pad">
            <h3 style={{ marginBottom: 10 }}>Stock changes</h3>
            {!anyPicked && <div className="small muted">Tick the items that come back.</div>}
            {calc?.back.map((b) => (
              <div
                key={b.line.id}
                className="row"
                style={{ alignItems: 'flex-start', marginBottom: 8 }}
              >
                {b.restock ? (
                  <span className="badge ok">+{b.qty}</span>
                ) : (
                  <span className="badge grey">0</span>
                )}
                <div className="small">
                  <div>
                    {b.line.product} · {label(b.line)}
                  </div>
                  <div className="tiny muted">
                    {b.restock ? 'back to shelf' : 'damaged, kept out of stock'}
                  </div>
                </div>
              </div>
            ))}
            {calc?.out.map((o) => (
              <div
                key={o.opt.id}
                className="row"
                style={{ alignItems: 'flex-start', marginBottom: 8 }}
              >
                <span className="badge out">−{o.qty}</span>
                <div className="small">
                  <div>
                    {o.line.product} · {o.opt.colour} · {sizeLabel(o.line.kind, o.opt.size)}
                  </div>
                  <div className="tiny muted">given to customer</div>
                </div>
              </div>
            ))}
          </div>
          {calc && anyPicked && (
            <div className="card pad col" style={{ gap: 8 }}>
              <h3>Money</h3>
              {calc.back.map((b) => {
                const give = calc.out.find((o) => o.line.id === b.line.id);
                if (give) {
                  const diff = b.amount - give.opt.price * give.qty;
                  return (
                    <div key={b.line.id} className="spread small">
                      <span className="muted">
                        Exchange {sizeLabel(b.line.kind, b.line.size)} →{' '}
                        {give.opt.colour !== b.line.colour ? `${give.opt.colour} ` : ''}
                        {sizeLabel(b.line.kind, give.opt.size)}
                      </span>
                      <span className="num">
                        {diff >= 0 ? rs(diff, true) : `− ${rs(-diff, true)}`}
                      </span>
                    </div>
                  );
                }
                return (
                  <div key={b.line.id} className="spread small">
                    <span className="muted">
                      {b.mode === 'exchange'
                        ? 'Exchange (pick a size)'
                        : `Refund: ${b.line.product} × ${b.qty}`}
                    </span>
                    <span className="num">{rs(b.amount, true)}</span>
                  </div>
                );
              })}
              <div className="spread" style={{ marginTop: 6 }}>
                <b>{calc.balance >= 0 ? 'Give back to customer' : 'Customer pays'}</b>
                <span
                  className="num"
                  style={{
                    fontSize: 24,
                    fontWeight: 700,
                    color: calc.balance >= 0 ? 'var(--red)' : 'var(--teal)',
                  }}
                >
                  {rs(Math.abs(calc.balance), true)}
                </span>
              </div>
              {calc.balance > 0 && (
                <div className="tiny muted">
                  Includes VAT {rs(vatFromInclusive(calc.balance), true)} (a credit note is printed)
                </div>
              )}
              <div className="pay-methods three">
                {(['cash', 'esewa', 'fonepay'] as const).map((m) => (
                  <button key={m} className={method === m ? 'on' : ''} onClick={() => setMethod(m)}>
                    {PAYMENT_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {bill &&
            bill.discount > 0 &&
            calc &&
            calc.back.some((b) => b.mode === 'refund') &&
            (() => {
              const b = calc.back.find((x) => x.mode === 'refund')!;
              const per = unitShare(b.line.net, b.line.quantity, b.line.returned_qty, 1);
              return (
                <div className="notice warn">
                  <b>
                    Why {rs(per, true)} and not {rs(b.line.unit_price)}?
                  </b>
                  The bill had a {rs(bill.discount)} discount, shared across items by price. The
                  customer paid {rs(per, true)} for this {b.line.product}, so that is exactly what
                  is refunded. If an exchange item costs more, the customer pays the difference; if
                  it costs less, the difference is refunded.
                </div>
              );
            })()}
          {error && <div className="notice err">{error}</div>}
          {bill && (
            <button
              className="btn primary big"
              disabled={!anyPicked || busy || Boolean(calc?.missingGive)}
              onClick={() => (needsApproval ? setApproval({ error: null }) : void complete())}
            >
              {busy ? <span className="spinner" /> : <Check />}
              {calc?.missingGive
                ? 'Pick the size to give'
                : `Complete · ${calc && calc.balance > 0 ? `refund ${rs(calc.balance, true)} ${PAYMENT_LABEL[method].toLowerCase()}` : calc && calc.balance < 0 ? `take ${rs(-calc.balance, true)}` : 'no money'}`}
            </button>
          )}
          {needsApproval && bill && (
            <div className="tiny muted" style={{ textAlign: 'center' }}>
              A manager or the admin approves with their PIN.
            </div>
          )}
        </div>
      </div>
      {approval && (
        <ApprovalDialog
          what={
            calc && calc.balance > 0
              ? `Refund of ${rs(calc.balance, true)} on bill #${bill?.bill_no}`
              : `Exchange on bill #${bill?.bill_no}`
          }
          adminOnly={bill ? !bill.withinWindow : false}
          error={approval.error}
          onClose={() => setApproval(null)}
          onApprove={(a) => void complete(a)}
        />
      )}
    </div>
  );
}
