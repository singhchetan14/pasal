import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Check, Plus, Printer, RotateCcw } from 'lucide-react';
import {
  formatPhone,
  PAYMENT_LABEL,
  sizeLabel,
  bsLong,
  type Kind,
  type PaymentMethod,
} from '@pasal/shared';
import { useAuth } from '../lib/auth';
import { useFetch } from '../lib/useFetch';
import { longDate, rs, time } from '../lib/format';
import type { Sale } from '../lib/types';
import { ErrorNote, Loading } from '../components/ui';

function ShopHead() {
  const { me } = useAuth();
  return (
    <div style={{ textAlign: 'center', marginBottom: 14 }}>
      <div style={{ fontWeight: 700, fontSize: 18 }}>{me?.shop.tagline || me?.shop.name}</div>
      <div className="tiny muted">
        {me?.shop.address}
        {me?.shop.pan ? ` · PAN ${me.shop.pan}` : ''}
      </div>
    </div>
  );
}

export function Receipt() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { data, error, reload } = useFetch<Sale>(`/api/sales/${id}`);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const fresh = params.get('new') === '1';
  return (
    <div style={{ maxWidth: 460, margin: '0 auto' }} className="col">
      {fresh && (
        <div className="notice ok row no-print">
          <Check size={18} />{' '}
          <span>
            Bill #{data.bill_no} saved
            {data.change ? `. Give change ${rs(data.change, true)}.` : '.'}
          </span>
        </div>
      )}
      <div className="card pad">
        <ShopHead />
        <div className="spread small">
          <b>Bill #{data.bill_no}</b>
          <span className="muted">
            {longDate(data.created_at)} · {time(data.created_at)}
          </span>
        </div>
        <div className="tiny muted" style={{ marginBottom: 10 }}>
          {bsLong(data.created_at)} · by {data.staff}
        </div>
        {data.customer && (
          <div className="small" style={{ marginBottom: 10 }}>
            Customer: {data.customer}
            {data.customer_phone ? ` · ${formatPhone(data.customer_phone)}` : ''}
          </div>
        )}
        <table className="table" style={{ marginBottom: 8 }}>
          <tbody>
            {data.lines.map((l) => (
              <tr key={l.id}>
                <td style={{ padding: '8px 0' }}>
                  <div style={{ fontWeight: 500 }}>
                    {l.product} × {l.quantity}
                  </div>
                  <div className="tiny muted">
                    {l.colour} · {sizeLabel(l.kind as Kind, l.size)}
                    {l.returned_qty ? ` · ${l.returned_qty} returned` : ''}
                  </div>
                </td>
                <td className="right num" style={{ padding: '8px 0' }}>
                  {rs(l.gross, true)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="col" style={{ gap: 4 }}>
          {data.discount > 0 && (
            <>
              <div className="spread small">
                <span className="muted">Subtotal</span>
                <span className="num">{rs(data.subtotal, true)}</span>
              </div>
              <div className="spread small">
                <span className="muted">
                  Discount
                  {data.discount_approved_by ? ` (approved by ${data.discount_approved_by})` : ''}
                </span>
                <span className="num red">− {rs(data.discount, true)}</span>
              </div>
            </>
          )}
          <div className="spread" style={{ fontSize: 18, fontWeight: 700 }}>
            <span>Total</span>
            <span className="num">{rs(data.total, true)}</span>
          </div>
          <div className="spread tiny muted">
            <span>VAT 13% included</span>
            <span className="num">{rs(data.vat, true)}</span>
          </div>
          <div className="spread tiny muted">
            <span>Taxable amount</span>
            <span className="num">{rs(data.total - data.vat, true)}</span>
          </div>
          <div className="spread small" style={{ marginTop: 6 }}>
            <span>Paid by {PAYMENT_LABEL[data.method as PaymentMethod]}</span>
            {data.cash_received != null && (
              <span className="num">
                {rs(data.cash_received)} · change {rs(data.change ?? 0, true)}
              </span>
            )}
          </div>
        </div>
        {data.returns.length > 0 && (
          <div className="notice info" style={{ marginTop: 12 }}>
            {data.returns.map((r) => (
              <div key={r.id}>
                <Link to={`/credit/${r.id}`}>
                  Credit note CN-{String(r.credit_no).padStart(4, '0')}
                </Link>{' '}
                · {longDate(r.created_at)} ·{' '}
                {r.balance >= 0
                  ? `refunded ${rs(r.balance, true)}`
                  : `paid ${rs(-r.balance, true)}`}
              </div>
            ))}
          </div>
        )}
        <div className="tiny muted" style={{ textAlign: 'center', marginTop: 14 }}>
          Dhanyabad! Returns within 15 days with this bill.
        </div>
      </div>
      <div className="row no-print">
        <button className="btn grow" onClick={() => window.print()}>
          <Printer /> Print
        </button>
        <Link className="btn grow" to={`/returns?bill=${data.bill_no}`}>
          <RotateCcw /> Return
        </Link>
        <Link className="btn primary grow" to="/sell">
          <Plus /> New sale
        </Link>
      </div>
    </div>
  );
}

interface CreditNote {
  id: string;
  credit_no: number;
  created_at: string;
  returned_value: number;
  given_value: number;
  balance: number;
  refund_vat: number;
  method: PaymentMethod;
  reason: string;
  bill_no: number;
  sale_id: string;
  customer: string | null;
  staff: string;
  approved_by: string | null;
  back: {
    quantity: number;
    amount: number;
    restock: boolean;
    product: string;
    colour: string;
    size: string;
    kind: Kind;
  }[];
  given: {
    quantity: number;
    amount: number;
    product: string;
    colour: string;
    size: string;
    kind: Kind;
  }[];
}

export function CreditNoteView() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { data, error, reload } = useFetch<CreditNote>(`/api/returns/${id}`);
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const cn = `CN-${String(data.credit_no).padStart(4, '0')}`;
  return (
    <div style={{ maxWidth: 460, margin: '0 auto' }} className="col">
      {params.get('new') === '1' && (
        <div className="notice ok row no-print">
          <Check size={18} />
          <span>
            {data.balance > 0
              ? `Give back ${rs(data.balance, true)} by ${PAYMENT_LABEL[data.method]}.`
              : data.balance < 0
                ? `Take ${rs(-data.balance, true)} by ${PAYMENT_LABEL[data.method]}.`
                : 'Exchange done, nothing to pay.'}{' '}
            Stock is updated.
          </span>
        </div>
      )}
      <div className="card pad">
        <ShopHead />
        <div className="spread small">
          <b>Credit note {cn}</b>
          <span className="muted">
            {longDate(data.created_at)} · {time(data.created_at)}
          </span>
        </div>
        <div className="tiny muted" style={{ marginBottom: 10 }}>
          For bill #{data.bill_no}
          {data.customer ? ` · ${data.customer}` : ''} · by {data.staff}
          {data.approved_by ? `, approved by ${data.approved_by}` : ''}
        </div>
        <h3 style={{ margin: '8px 0 4px' }}>Came back</h3>
        {data.back.map((b, i) => (
          <div key={i} className="spread small" style={{ padding: '4px 0' }}>
            <span>
              {b.product} × {b.quantity}
              <span className="muted">
                {' '}
                · {b.colour} · {sizeLabel(b.kind, b.size)}
                {b.restock ? '' : ' · damaged'}
              </span>
            </span>
            <span className="num">{rs(b.amount, true)}</span>
          </div>
        ))}
        {data.given.length > 0 && (
          <>
            <h3 style={{ margin: '10px 0 4px' }}>Given instead</h3>
            {data.given.map((g, i) => (
              <div key={i} className="spread small" style={{ padding: '4px 0' }}>
                <span>
                  {g.product} × {g.quantity}
                  <span className="muted">
                    {' '}
                    · {g.colour} · {sizeLabel(g.kind, g.size)}
                  </span>
                </span>
                <span className="num">{rs(g.amount, true)}</span>
              </div>
            ))}
          </>
        )}
        <div className="spread" style={{ fontSize: 18, fontWeight: 700, marginTop: 10 }}>
          <span>{data.balance >= 0 ? 'Refunded' : 'Customer paid'}</span>
          <span className="num">{rs(Math.abs(data.balance), true)}</span>
        </div>
        {data.balance > 0 && (
          <div className="spread tiny muted">
            <span>Includes VAT</span>
            <span className="num">{rs(data.refund_vat, true)}</span>
          </div>
        )}
        {data.reason && (
          <div className="small muted" style={{ marginTop: 8 }}>
            Reason: {data.reason}
          </div>
        )}
      </div>
      <div className="row no-print">
        <button className="btn grow" onClick={() => window.print()}>
          <Printer /> Print
        </button>
        <Link className="btn grow" to={`/receipt/${data.sale_id}`}>
          Open bill #{data.bill_no}
        </Link>
      </div>
    </div>
  );
}
