import { useEffect, useState } from 'react';
import { ROLE_LABEL } from '@pasal/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { firstName } from '../lib/format';
import type { StaffMember } from '../lib/types';
import { Avatar, PinPad } from '../components/ui';

interface StaffList {
  shop: { name: string; tagline: string };
  staff: (StaffMember & { locked: boolean })[];
  needsSetup: boolean;
}

export function Login() {
  const { refresh } = useAuth();
  const [list, setList] = useState<StaffList | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    api<StaffList>('/api/auth/staff')
      .then((l) => {
        setList(l);
        const last = localStorage.getItem('pasal:last-staff');
        if (last && l.staff.some((s) => s.id === last)) setWho(last);
      })
      .catch((e: ApiError) => setError(e.message));
  }, []);

  if (list?.needsSetup) return <Setup onDone={refresh} />;

  const person = list?.staff.find((s) => s.id === who);

  const login = async (pin: string) => {
    if (!who) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/login', { method: 'POST', body: { staffId: who, pin } });
      localStorage.setItem('pasal:last-staff', who);
      await refresh();
    } catch (e) {
      setError((e as ApiError).message);
      setAttempt((a) => a + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-card">
        <span
          className="brand-mark"
          style={{ width: 52, height: 52, fontSize: 26, borderRadius: 14, margin: '0 auto' }}
        >
          P
        </span>
        <h2 style={{ marginTop: 14, fontSize: 22 }}>Who is working?</h2>
        {list?.shop.tagline && <div className="muted small">{list.shop.tagline}</div>}
        <div className="who">
          {list?.staff.map((s) => (
            <button
              key={s.id}
              type="button"
              className={who === s.id ? 'on' : ''}
              onClick={() => {
                setWho(s.id);
                setError(null);
                setAttempt((a) => a + 1);
              }}
            >
              <Avatar name={s.name} size="lg" />
              <span className="n">{firstName(s.name)}</span>
              <span className="r">{ROLE_LABEL[s.role]}</span>
            </button>
          ))}
        </div>
        {person ? (
          <>
            <div style={{ fontWeight: 600 }}>{firstName(person.name)}, enter your PIN</div>
            <PinPad onDone={login} busy={busy} resetKey={attempt} />
          </>
        ) : (
          list && <div className="muted">Tap your name.</div>
        )}
        {error && (
          <div className="notice err" style={{ marginTop: 16 }}>
            {error}
          </div>
        )}
        <p className="muted tiny" style={{ marginTop: 22 }}>
          Cashiers see Sell, Returns and Cash down only.
        </p>
      </div>
    </div>
  );
}

function Setup({ onDone }: { onDone: () => Promise<void> }) {
  const [shopName, setShopName] = useState('');
  const [tagline, setTagline] = useState('');
  const [adminName, setAdminName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try {
      await api('/api/setup', { method: 'POST', body: { shopName, tagline, adminName, pin } });
      await onDone();
    } catch (e) {
      setError((e as ApiError).message);
    }
  };
  return (
    <div className="login">
      <div className="card pad login-card col" style={{ textAlign: 'left' }}>
        <h2>Set up your shop</h2>
        <p className="muted small" style={{ margin: 0 }}>
          You will be the admin. You can add staff after this.
        </p>
        <label className="field">
          Shop name
          <input
            className="input"
            value={shopName}
            onChange={(e) => setShopName(e.target.value)}
            placeholder="Himal Shoes & Fashion"
          />
        </label>
        <label className="field">
          Short line under the name (optional)
          <input className="input" value={tagline} onChange={(e) => setTagline(e.target.value)} />
        </label>
        <label className="field">
          Your name
          <input
            className="input"
            value={adminName}
            onChange={(e) => setAdminName(e.target.value)}
          />
        </label>
        <label className="field">
          Your 4-digit PIN
          <input
            className="input"
            inputMode="numeric"
            type="password"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        {error && <div className="notice err">{error}</div>}
        <button
          className="btn primary big"
          disabled={!shopName || !adminName || pin.length !== 4}
          onClick={submit}
        >
          Start using Pasal
        </button>
      </div>
    </div>
  );
}
