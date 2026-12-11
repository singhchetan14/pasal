import { sizeLabel } from '@pasal/shared';
import type { Move } from '../lib/types';
import { firstName, when } from '../lib/format';

export function moveWhat(m: Move): string {
  switch (m.kind) {
    case 'sale':
      return `Sale · bill #${m.bill_no}`;
    case 'return':
      return `Returned · #${m.return_bill_no}`;
    case 'exchange_in':
      return `Exchange in · #${m.return_bill_no}`;
    case 'exchange_out':
      return `Exchange out · #${m.return_bill_no}`;
    case 'stock_in':
      return `Stock in${m.receipt_ref ? ` · ${m.receipt_ref}` : ''}`;
    case 'correction':
      return `Correction${m.note ? ` · ${m.note}` : ''}`;
  }
}

export function HistoryTable({ moves, showProduct }: { moves: Move[]; showProduct?: boolean }) {
  if (moves.length === 0) return <div className="empty small">No changes yet.</div>;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>When</th>
          <th>What</th>
          {showProduct && <th>Product</th>}
          <th>Size &amp; colour</th>
          <th className="right">Change</th>
          <th className="right desk-only">Before → after</th>
          <th className="desk-only">By</th>
        </tr>
      </thead>
      <tbody>
        {moves.map((m) => (
          <tr key={m.id}>
            <td className="muted" style={{ whiteSpace: 'nowrap' }}>
              {when(m.created_at)}
            </td>
            <td>{moveWhat(m)}</td>
            {showProduct && <td>{m.product}</td>}
            <td>
              {m.colour} · {sizeLabel(m.product_kind, m.size)}
            </td>
            <td
              className={`right num ${m.delta > 0 ? 'green' : 'red'}`}
              style={{ fontWeight: 600 }}
            >
              {m.delta > 0 ? `+${m.delta}` : `−${-m.delta}`}
            </td>
            <td className="right num muted desk-only">
              {m.before_qty} → {m.after_qty}
            </td>
            <td className="muted desk-only">{firstName(m.staff)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
