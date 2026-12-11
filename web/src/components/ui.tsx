import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Delete, Minus, Plus, X } from 'lucide-react';
import { colourHex, stockLevel } from '@pasal/shared';
import { initials } from '../lib/format';

export function Avatar({ name, size }: { name: string; size?: 'lg' }) {
  return <span className={`avatar ${size ?? ''}`}>{initials(name)}</span>;
}

export function Dot({ name, hex, lg }: { name: string; hex?: string; lg?: boolean }) {
  return (
    <span
      className={`dot ${lg ? 'lg' : ''}`}
      style={{ background: hex ?? colourHex(name) }}
      title={name}
    />
  );
}

export function StockBadge({ n }: { n: number }) {
  const l = stockLevel(n);
  if (l === 'out') return <span className="badge out">Out</span>;
  if (l === 'low') return <span className="badge low">{n} left</span>;
  return null;
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 9999,
  small,
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  small?: boolean;
  label?: string;
}) {
  return (
    <span className={`stepper ${small ? 'sm' : ''}`}>
      <button
        type="button"
        aria-label={`Less ${label ?? ''}`}
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
      >
        <Minus />
      </button>
      <input
        inputMode="numeric"
        aria-label={label}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, '') || '0');
          onChange(Math.min(max, Math.max(min, n)));
        }}
        onFocus={(e) => e.target.select()}
      />
      <button
        type="button"
        aria-label={`More ${label ?? ''}`}
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
      >
        <Plus />
      </button>
    </span>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

let toastSet: ((t: { msg: string; err?: boolean } | null) => void) | null = null;
export function toast(msg: string, err = false) {
  toastSet?.({ msg, err });
}
export function Toaster() {
  const [t, setT] = useState<{ msg: string; err?: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    toastSet = (v) => {
      setT(v);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setT(null), v?.err ? 6000 : 3500);
    };
    return () => {
      toastSet = null;
    };
  }, []);
  if (!t) return null;
  return (
    <div className={`toast ${t.err ? 'err' : ''}`} role="status" onClick={() => setT(null)}>
      {t.msg}
    </div>
  );
}

export function Loading() {
  return (
    <div className="loading-page">
      <span className="spinner" />
    </div>
  );
}

export function ErrorNote({
  error,
  onRetry,
}: {
  error: { message: string } | null;
  onRetry?: () => void;
}) {
  if (!error) return null;
  return (
    <div className="notice err row" style={{ justifyContent: 'space-between' }}>
      <span>{error.message}</span>
      {onRetry && (
        <button className="btn sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/** 4-digit PIN entry with an on-screen keypad (works with a keyboard too). */
export function PinPad({
  onDone,
  busy,
  resetKey,
}: {
  onDone: (pin: string) => void;
  busy?: boolean;
  resetKey?: unknown;
}) {
  const [pin, setPin] = useState('');
  useEffect(() => setPin(''), [resetKey]);
  const press = (d: string) => {
    if (busy) return;
    setPin((p) => {
      if (p.length >= 4) return p;
      const n = p + d;
      if (n.length === 4) setTimeout(() => onDone(n), 80);
      return n;
    });
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  });
  return (
    <div>
      <div className="pin-dots" aria-label={`${pin.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={i < pin.length ? 'on' : ''} />
        ))}
      </div>
      <div className="keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" onClick={() => press(d)}>
            {d}
          </button>
        ))}
        <button type="button" className="blank" tabIndex={-1} aria-hidden />
        <button type="button" onClick={() => press('0')}>
          0
        </button>
        <button
          type="button"
          className="fn"
          aria-label="Delete"
          onClick={() => setPin((p) => p.slice(0, -1))}
        >
          <Delete size={22} />
        </button>
      </div>
    </div>
  );
}
