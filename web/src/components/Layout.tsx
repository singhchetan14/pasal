import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Banknote,
  Box,
  Camera,
  CloudCheck,
  Download,
  Home,
  Lock,
  LogOut,
  MoreHorizontal,
  RotateCcw,
  ShieldCheck,
  ShoppingCart,
  Users,
} from 'lucide-react';
import { ROLE_LABEL } from '@pasal/shared';
import { useAuth, useMe } from '../lib/auth';
import { getLastSaved, onSaved } from '../lib/api';
import { firstName, time } from '../lib/format';
import { Avatar, Modal } from './ui';

function SavedPill() {
  const [saved, setSaved] = useState<Date | null>(getLastSaved());
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => onSaved(setSaved), []);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  if (!online)
    return <div className="saved-pill offline">No internet. Changes cannot be saved.</div>;
  return (
    <div className="saved-pill">
      <CloudCheck size={16} /> All changes saved
      {saved ? ` · ${time(saved).replace(/ (AM|PM)/, '')}` : ''}
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const me = useMe();
  const { can, logout } = useAuth();
  const nav = useNavigate();
  const [more, setMore] = useState(false);
  const cashier = me.staff.role === 'cashier';
  const since = me.staff.since
    ? ` · since ${time(me.staff.since)
        .replace(':00 ', ' ')
        .replace(/ (AM|PM)/, '')}`
    : '';

  const lock = async () => {
    await logout();
    nav('/');
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">P</span>
          <div>
            <div className="brand-name">Pasal</div>
            <div className="brand-sub">{me.shop.tagline || me.shop.name}</div>
          </div>
        </div>
        <nav className="nav">
          {can('reports') && (
            <NavLink to="/" end>
              <Home /> Home
            </NavLink>
          )}
          <NavLink to="/sell">
            <ShoppingCart /> Sell
          </NavLink>
          <NavLink to="/returns">
            <RotateCcw /> Returns
          </NavLink>
          <NavLink to="/cash-down">
            <Banknote /> Cash down
          </NavLink>
          {!cashier && (
            <>
              <div className="nav-group">Stock</div>
              <NavLink to="/stock">
                <Box /> Stock
              </NavLink>
              {can('stock.add') && (
                <NavLink to="/add-stock">
                  <Download /> Add stock
                </NavLink>
              )}
              <div className="nav-group">People</div>
              {can('customers') && (
                <NavLink to="/customers">
                  <Users /> Customers
                </NavLink>
              )}
              {can('staff') && (
                <NavLink to="/staff">
                  <ShieldCheck /> Staff &amp; roles
                </NavLink>
              )}
            </>
          )}
        </nav>
        <div className="sidebar-foot">
          <SavedPill />
          <button
            className="me-card"
            onClick={lock}
            title="Lock: log out so the next person can use their PIN"
          >
            <Avatar name={me.staff.name} />
            <div className="grow">
              <div style={{ fontWeight: 600, fontSize: 14 }}>{me.staff.name}</div>
              <div className="tiny muted">
                {ROLE_LABEL[me.staff.role]}
                {cashier ? since : ''}
              </div>
            </div>
            <Lock size={16} className="lock" />
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>

      <nav className="bottom-nav" aria-label="Main">
        {cashier ? (
          <>
            <NavLink to="/sell">
              <ShoppingCart /> Sell
            </NavLink>
            <NavLink to="/returns">
              <RotateCcw /> Returns
            </NavLink>
            <NavLink to="/cash-down">
              <Banknote /> Cash down
            </NavLink>
            <button onClick={lock}>
              <Lock /> Lock
            </button>
          </>
        ) : (
          <>
            <NavLink to="/" end>
              <Home /> Home
            </NavLink>
            <NavLink to="/sell">
              <ShoppingCart /> Sell
            </NavLink>
            {can('products.edit') ? (
              <NavLink to="/snap" className="fab">
                <span className="fab-icon">
                  <Camera size={22} />
                </span>{' '}
                Snap
              </NavLink>
            ) : (
              <NavLink to="/returns">
                <RotateCcw /> Returns
              </NavLink>
            )}
            <NavLink to="/stock">
              <Box /> Stock
            </NavLink>
            <button onClick={() => setMore(true)}>
              <MoreHorizontal /> More
            </button>
          </>
        )}
      </nav>
      {more && (
        <Modal
          title={`${firstName(me.staff.name)} · ${ROLE_LABEL[me.staff.role]}`}
          onClose={() => setMore(false)}
        >
          <div className="nav" onClick={() => setMore(false)}>
            {can('stock.add') && (
              <NavLink to="/add-stock">
                <Download /> Add stock
              </NavLink>
            )}
            <NavLink to="/returns">
              <RotateCcw /> Returns
            </NavLink>
            <NavLink to="/cash-down">
              <Banknote /> Cash down
            </NavLink>
            {can('customers') && (
              <NavLink to="/customers">
                <Users /> Customers
              </NavLink>
            )}
            {can('staff') && (
              <NavLink to="/staff">
                <ShieldCheck /> Staff &amp; roles
              </NavLink>
            )}
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                void lock();
              }}
            >
              <LogOut /> Lock and switch person
            </a>
          </div>
        </Modal>
      )}
    </div>
  );
}
