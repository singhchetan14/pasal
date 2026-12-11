import { Link, useNavigate } from 'react-router-dom';
import { Banknote, Camera, Download, Plus, RotateCcw, ShoppingCart } from 'lucide-react';
import { ROLE_LABEL, sizeLabel, type Kind, type Role } from '@pasal/shared';
import { useAuth, useMe } from '../lib/auth';
import { useFetch, useIsMobile } from '../lib/useFetch';
import { firstName, greeting, rs, shortTodayLine, time, todayLine } from '../lib/format';
import { Avatar, ErrorNote, Loading, StockBadge } from '../components/ui';

interface HomeData {
  sales: { total: number; bills: number; cash: number; online: number; items: number };
  returns: { n: number; refunded: number };
  stock: { needs: number; out: number };
  drawer: { expected: number; opening: number };
  latest: {
    id: string;
    bill_no: number;
    created_at: string;
    total: number;
    customer: string | null;
    staff: string;
  }[];
  runningLow: {
    product_id: string;
    name: string;
    kind: Kind;
    colour: string | null;
    size: string | null;
    on_hand: number;
  }[];
  onShift: { id: string; name: string; role: Role; since: string; bills: number }[];
}

function LowList({ rows }: { rows: HomeData['runningLow'] }) {
  if (rows.length === 0) return <div className="muted small">Nothing is running low.</div>;
  return (
    <div>
      {rows.map((r, i) => (
        <Link
          key={i}
          to={`/stock/${r.product_id}`}
          className="spread"
          style={{
            padding: '10px 0',
            borderTop: i ? '1px solid var(--line-soft)' : 0,
            color: 'inherit',
          }}
        >
          <div>
            <div style={{ fontWeight: 500 }}>{r.name}</div>
            <div className="tiny muted">
              {r.colour ? `${r.colour} · ${sizeLabel(r.kind, r.size!)}` : 'All sizes'}
            </div>
          </div>
          <StockBadge n={r.on_hand} />
        </Link>
      ))}
    </div>
  );
}

export function Home() {
  const me = useMe();
  const { can } = useAuth();
  const nav = useNavigate();
  const mobile = useIsMobile();
  const { data, error, reload } = useFetch<HomeData>('/api/home');
  if (error) return <ErrorNote error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  if (mobile) {
    return (
      <div className="col">
        <div>
          <h1>Namaste, {firstName(me.staff.name)}</h1>
          <div className="muted small">{shortTodayLine()}</div>
        </div>
        <div className="card pad" style={{ background: 'var(--teal)', color: '#fff', border: 0 }}>
          <div className="small" style={{ opacity: 0.85 }}>
            Sales today
          </div>
          <div style={{ fontSize: 30, fontWeight: 700 }}>{rs(data.sales.total)}</div>
          <div className="tiny" style={{ opacity: 0.85 }}>
            {data.sales.bills} bills · cash in drawer {rs(data.drawer.expected)}
          </div>
        </div>
        {can('products.edit') && (
          <Link to="/snap" className="card pad row" style={{ color: 'inherit' }}>
            <span className="avatar lg" style={{ borderRadius: 12 }}>
              <Camera size={22} />
            </span>
            <div>
              <div style={{ fontWeight: 600 }}>Snap a new article</div>
              <div className="tiny muted">Take a photo, we clean it and you fill sizes</div>
            </div>
          </Link>
        )}
        <div className="grid-3" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
          {[
            {
              to: '/add-stock',
              icon: <Download size={20} />,
              label: 'Add stock',
              show: can('stock.add'),
            },
            { to: '/sell', icon: <ShoppingCart size={20} />, label: 'Sell', show: true },
            { to: '/cash-down', icon: <Banknote size={20} />, label: 'Cash down', show: true },
          ]
            .filter((x) => x.show)
            .map((x) => (
              <Link
                key={x.to}
                to={x.to}
                className="card pad col"
                style={{ alignItems: 'center', gap: 6, color: 'var(--text)', padding: 14 }}
              >
                <span className="teal">{x.icon}</span>
                <span className="small" style={{ fontWeight: 600 }}>
                  {x.label}
                </span>
              </Link>
            ))}
        </div>
        <div className="card pad">
          <div className="card-title">
            <h2>Running low</h2>
            <Link to="/stock?filter=low">See all</Link>
          </div>
          <LowList rows={data.runningLow} />
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>
            {greeting()}, {firstName(me.staff.name)}
          </h1>
          <div className="sub">{todayLine()}</div>
        </div>
        <div className="row">
          {can('stock.add') && (
            <button className="btn" onClick={() => nav('/add-stock')}>
              <Download /> Add stock
            </button>
          )}
          <button className="btn primary" onClick={() => nav('/sell')}>
            <Plus /> New sale
          </button>
        </div>
      </div>

      <div className="grid-3" style={{ marginBottom: 24 }}>
        <div className="card stat">
          <div className="label">Sales today</div>
          <div className="value num">{rs(data.sales.total)}</div>
          <div className="note green">
            {data.sales.bills} bill{data.sales.bills === 1 ? '' : 's'}
            {data.returns.n > 0 && (
              <span className="red">
                {' '}
                · {data.returns.n} return{data.returns.n === 1 ? '' : 's'}{' '}
                {rs(data.returns.refunded)}
              </span>
            )}
          </div>
        </div>
        <div className="card stat">
          <div className="label">Cash in drawer</div>
          <div className="value num">{rs(data.drawer.expected)}</div>
          <div className="note muted">
            Expected now, incl. {rs(data.drawer.opening)} opening cash
          </div>
        </div>
        <Link to="/stock?filter=low" className="card stat" style={{ color: 'inherit' }}>
          <div className="label">Needs stock</div>
          <div className="value num">{data.stock.needs} sizes</div>
          <div className="note amber">{data.stock.out} sizes are out of stock</div>
        </Link>
      </div>

      <div
        style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 24, alignItems: 'start' }}
        className="two-col"
      >
        <div>
          <div className="spread" style={{ marginBottom: 12 }}>
            <h2>Latest sales</h2>
          </div>
          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Time</th>
                  <th>Customer</th>
                  <th>Sold by</th>
                  <th className="right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {data.latest.map((s) => (
                  <tr key={s.id} className="click" onClick={() => nav(`/receipt/${s.id}`)}>
                    <td style={{ fontWeight: 500 }}>#{s.bill_no}</td>
                    <td className="muted">{time(s.created_at)}</td>
                    <td>{s.customer ?? 'Walk-in'}</td>
                    <td className="muted">{firstName(s.staff)}</td>
                    <td className="right num" style={{ fontWeight: 600 }}>
                      {rs(s.total)}
                    </td>
                  </tr>
                ))}
                {data.latest.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty">
                      No sales yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        <div className="col" style={{ gap: 16 }}>
          <div className="card pad">
            <div className="card-title">
              <h2>Running low</h2>
              <Link to="/stock?filter=low">Open Stock</Link>
            </div>
            <LowList rows={data.runningLow} />
          </div>
          <div className="card pad">
            <h2 style={{ marginBottom: 12 }}>On shift now</h2>
            {data.onShift.length === 0 && (
              <div className="muted small">Nobody else is logged in today.</div>
            )}
            {data.onShift.map((p) => (
              <div key={p.id} className="row" style={{ padding: '6px 0' }}>
                <Avatar name={p.name} />
                <div className="grow">
                  <div style={{ fontWeight: 500 }}>{p.name}</div>
                  <div className="tiny muted">
                    {ROLE_LABEL[p.role]} · since {time(p.since)}
                  </div>
                </div>
                <span className="small muted">{p.bills} bills</span>
              </div>
            ))}
          </div>
          <Link to="/returns" className="btn">
            <RotateCcw /> Returns &amp; exchanges
          </Link>
        </div>
      </div>
    </div>
  );
}
