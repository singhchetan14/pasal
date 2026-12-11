import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Minus, Plus } from 'lucide-react';
import {
  CASH_TOLERANCE,
  NOTES,
  parseRs,
  PAYMENT_LABEL,
  ROLE_LABEL,
  formatRs,
  type PaymentMethod,
  type Role,
} from '@pasal/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useFetch, useIsMobile } from '../lib/useFetch';
import { initials, rs, shortDate, time } from '../lib/format';
import { ErrorNote, Loading, Stepper, toast } from '../components/ui';

interface ShiftData {
  drawer: {
    shiftId: string | null;
    openedAt: string | null;
    openedBy: string | null;
    opening: number;
    cashSales: number;
    cashSalesCount: number;
    cashRefunds: number;
    cashRefundsCount: number;
    cashCollected: number;
    expected: number;
    other: { method: PaymentMethod; amount: number }[];
  };
  handOverTo: { id: string; name: string; role: Role }[];
}

export function CashDown() {
  const nav = useNavigate();
  const mobile = useIsMobile();
  const { me, logout, refresh } = useAuth();
  const { data, error, reload } = useFetch<ShiftData>('/api/shift');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [coinsText, setCoinsText] = useState('');
  const [handTo, setHandTo] = useState<string | null>(null);
  const [keepText, setKeepText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const coins = parseRs(coinsText) ?? 0;
  const counted = useMemo(
    () => NOTES.reduce((a, n) => a + n * (counts[String(n)] ?? 0), 0) + coins,
    [counts, coins],
  );
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const d = data.drawer;
  const diff = counted - d.expected;
  const keep = parseRs(keepText) ?? Math.min(d.opening, counted);
  const taker = handTo ?? data.handOverTo[0]?.id ?? null;
  const takerName = data.handOverTo.find((t) => t.id === taker);
  const isCashier = me?.staff.role === 'cashier';

  if (!d.shiftId) {
    return (
      <div>
        <div className="page-head">
          <div>
            <h1>Cash down</h1>
            <div className="sub">No sales since the last cash down.</div>
          </div>
        </div>
        <div className="card pad" style={{ maxWidth: 520 }}>
          <p style={{ marginTop: 0 }}>
            The drawer starts the next shift with <b>{rs(d.opening, true)}</b>.
          </p>
          <button className="btn primary" onClick={() => nav('/sell')}>
            Go to Sell
          </button>
        </div>
      </div>
    );
  }

  const close = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ diff: number; handedOver: number }>('/api/shift/close', {
        method: 'POST',
        body: {
          shiftId: d.shiftId,
          notes: Object.fromEntries(NOTES.map((n) => [String(n), counts[String(n)] ?? 0])),
          coins,
          handedTo: taker,
          keepForNext: keep,
          note,
          logout: isCashier,
        },
      });
      toast(`Shift closed. Handed over ${rs(r.handedOver, true)}.`);
      if (isCashier) {
        await logout();
        nav('/');
      } else {
        await refresh();
        void reload();
        setCounts({});
        setCoinsText('');
      }
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const offBy = Math.abs(diff);
  const status =
    counted === 0 ? null : diff === 0 ? (
      <div className="notice ok">
        <b>Exactly right</b>The drawer matches.
      </div>
    ) : (
      <div className={`notice ${offBy <= CASH_TOLERANCE ? 'warn' : 'err'}`}>
        <b>
          {diff < 0 ? 'Short' : 'Over'} by {rs(offBy, true)}
        </b>
        {offBy <= CASH_TOLERANCE
          ? d.cashRefunds % 100 !== 0
            ? 'Paisa from the refund. Under Rs 10 is fine.'
            : 'Under Rs 10 is fine.'
          : 'More than Rs 10. Count again, or add a note for the admin.'}
      </div>
    );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Cash down</h1>
          <div className="sub">
            Count the drawer at the end of your shift and hand it over. {me?.staff.name} ·{' '}
            {shortDate(d.openedAt!)} · since {time(d.openedAt!)}
          </div>
        </div>
      </div>
      <div
        style={{ display: 'grid', gridTemplateColumns: '1fr 400px', gap: 24, alignItems: 'start' }}
        className="two-col"
      >
        <div className="card pad">
          <div className="card-title">
            <h3>Count the notes in the drawer</h3>
            <button
              className="link-btn"
              onClick={() => {
                setCounts({});
                setCoinsText('');
              }}
            >
              Reset
            </button>
          </div>
          {NOTES.map((n) => (
            <div
              key={n}
              className="spread"
              style={{ padding: '10px 0', borderBottom: '1px solid var(--line-soft)' }}
            >
              <span style={{ width: mobile ? 70 : 150 }}>
                {formatRs(n)}
                {mobile ? '' : ' notes'}
              </span>
              <Stepper
                label={`${formatRs(n)} notes`}
                value={counts[String(n)] ?? 0}
                onChange={(v) => setCounts((c) => ({ ...c, [String(n)]: v }))}
              />
              {!mobile && <span className="faint small">×</span>}
              <span className="num" style={{ width: 100, textAlign: 'right', fontWeight: 600 }}>
                {rs(n * (counts[String(n)] ?? 0))}
              </span>
            </div>
          ))}
          <div
            className="spread"
            style={{ padding: '10px 0', borderBottom: '1px solid var(--line-soft)' }}
          >
            <span style={{ width: mobile ? 70 : 150 }}>Coins{mobile ? '' : ' (Rs 1, 2)'}</span>
            <input
              className="input"
              style={{ width: 136 }}
              inputMode="decimal"
              placeholder="Rs 0"
              value={coinsText}
              onChange={(e) => setCoinsText(e.target.value)}
            />
            {!mobile && <span />}
            <span className="num" style={{ width: 100, textAlign: 'right', fontWeight: 600 }}>
              {rs(coins)}
            </span>
          </div>
          <div className="spread" style={{ paddingTop: 16 }}>
            <b style={{ fontSize: 17 }}>Counted</b>
            <span className="num" style={{ fontSize: 24, fontWeight: 700 }}>
              {rs(counted, true)}
            </span>
          </div>
          {mobile && (
            <div className="spread small muted">
              <span>Expected</span>
              <span className="num">{rs(d.expected, true)}</span>
            </div>
          )}
        </div>

        <div className="col" style={{ gap: 16 }}>
          <div className="card pad col" style={{ gap: 6 }}>
            <h3 style={{ marginBottom: 6 }}>What should be in the drawer</h3>
            <div className="spread small">
              <span className="muted">Opening cash</span>
              <span className="num">{rs(d.opening, true)}</span>
            </div>
            <div className="spread small">
              <span className="muted">Cash sales ({d.cashSalesCount} bills)</span>
              <span className="num">{rs(d.cashSales, true)}</span>
            </div>
            {d.cashCollected > 0 && (
              <div className="spread small">
                <span className="muted">Paid on exchanges</span>
                <span className="num">{rs(d.cashCollected, true)}</span>
              </div>
            )}
            <div className="spread small">
              <span className="muted">Cash refunds ({d.cashRefundsCount})</span>
              <span className="num red">
                {d.cashRefunds ? `− ${rs(d.cashRefunds, true)}` : rs(0, true)}
              </span>
            </div>
            <div
              className="spread"
              style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginTop: 4 }}
            >
              <b>Expected</b>
              <b className="num">{rs(d.expected, true)}</b>
            </div>
          </div>
          {status}
          <div className="card pad col" style={{ gap: 6 }}>
            <h3 style={{ marginBottom: 4, fontSize: 14 }}>Not in the drawer</h3>
            {d.other.map((o) => (
              <div key={o.method} className="spread small">
                <span className="muted">{PAYMENT_LABEL[o.method]}</span>
                <span className="num">{rs(o.amount)}</span>
              </div>
            ))}
          </div>
          <div className="card pad col" style={{ gap: 10 }}>
            <h3 style={{ fontSize: 14 }}>Hand over</h3>
            <div className="row wrap" style={{ gap: 8 }}>
              {data.handOverTo.map((t) => (
                <button
                  key={t.id}
                  className={`chip ${taker === t.id ? 'on' : ''}`}
                  onClick={() => setHandTo(t.id)}
                >
                  <span className="avatar" style={{ width: 22, height: 22, fontSize: 10 }}>
                    {initials(t.name)}
                  </span>
                  {t.name} · {ROLE_LABEL[t.role]}
                </button>
              ))}
            </div>
            <label className="field">
              Keep in the drawer for tomorrow
              <span className="row" style={{ gap: 6 }}>
                <button
                  className="icon-btn"
                  aria-label="Less"
                  onClick={() =>
                    setKeepText(formatRs(Math.max(0, keep - 50000)).replace('Rs ', ''))
                  }
                >
                  <Minus size={16} />
                </button>
                <input
                  className="input"
                  inputMode="decimal"
                  value={keepText}
                  placeholder={rs(Math.min(d.opening, counted))}
                  onChange={(e) => setKeepText(e.target.value)}
                />
                <button
                  className="icon-btn"
                  aria-label="More"
                  onClick={() =>
                    setKeepText(formatRs(Math.min(counted, keep + 50000)).replace('Rs ', ''))
                  }
                >
                  <Plus size={16} />
                </button>
              </span>
            </label>
            <div className="small muted">
              Hand over {rs(Math.max(0, counted - keep), true)}{' '}
              {takerName ? `to ${takerName.name}` : ''} and keep {rs(keep, true)} for tomorrow.
            </div>
            {offBy > CASH_TOLERANCE && counted > 0 && (
              <label className="field">
                Note for the admin
                <input
                  className="input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Why the count is off"
                />
              </label>
            )}
          </div>
          {err && <div className="notice err">{err}</div>}
          <button
            className="btn primary big"
            disabled={busy || counted === 0 || !taker || keep > counted}
            onClick={close}
          >
            {busy ? <span className="spinner" /> : <Check />}{' '}
            {isCashier ? 'Close shift and hand over' : 'Close the drawer'}
          </button>
        </div>
      </div>
    </div>
  );
}
