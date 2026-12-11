import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Check } from 'lucide-react';
import { colourHex, parseRs, sizeLabel } from '@pasal/shared';
import { api, ApiError, newKey } from '../lib/api';
import type { ProductDetail } from '../lib/types';
import {
  emptyProduct,
  ProductFields,
  productErrors,
  type ProductDraft,
} from '../components/ProductFields';
import { PhotoPicker } from '../components/PhotoPicker';
import type { CleanResult } from '../photo/clean';
import { Dot, Stepper, toast } from '../components/ui';
import { todayIso } from '../lib/format';

/** Phone flow: 1. photo → 2. details → 3. count, then save the article with its stock. */
export function Snap() {
  const nav = useNavigate();
  const [step, setStep] = useState(1);
  const [photo, setPhoto] = useState<CleanResult | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProductDraft>(emptyProduct);
  const [counts, setCounts] = useState<Record<string, number>>({}); // `${colour}|${size}`
  const [colour, setColour] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newKey);

  const unit = draft.kind === 'shoes' ? 'pairs' : 'pcs';
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const perColour = (c: string) => draft.sizes.reduce((a, s) => a + (counts[`${c}|${s}`] ?? 0), 0);
  const current = colour ?? draft.colours[0] ?? null;

  const save = async () => {
    setBusy(true);
    setErr(null);
    let created: ProductDetail | null = null;
    try {
      created = await api<ProductDetail>('/api/products', {
        method: 'POST',
        body: {
          name: draft.name.trim(),
          kind: draft.kind,
          sizes: draft.sizes,
          colours: draft.colours.map((name) => ({ name })),
          price: parseRs(draft.price),
          cost: draft.cost.trim() ? parseRs(draft.cost) : null,
          barcode: draft.barcode.trim() || null,
          photo: photo?.cleaned ?? null,
        },
      });
      const lines = created.variants
        .map((v) => {
          const c = created!.colours.find((x) => x.id === v.colour_id)!;
          return {
            variantId: v.id,
            quantity: counts[`${c.name}|${v.size}`] ?? 0,
            unitCost: draft.cost.trim() ? parseRs(draft.cost) : null,
          };
        })
        .filter((l) => l.quantity > 0);
      if (lines.length) {
        await api('/api/stock/receipts', {
          method: 'POST',
          body: {
            receivedOn: todayIso(),
            reference: 'New article',
            note: 'Added with Snap',
            idempotencyKey: key,
            lines,
          },
        });
      }
      toast(`${created.name} saved with ${total} ${unit}`);
      nav(`/stock/${created.id}`);
    } catch (e) {
      const m = (e as ApiError).message;
      if (created) {
        toast(`${created.name} was saved, but the count was not: ${m}`, true);
        nav(`/add-stock?product=${created.id}`);
      } else setErr(m);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="col" style={{ maxWidth: 560, margin: '0 auto' }}>
      <div className="row">
        <button
          className="icon-btn"
          aria-label="Back"
          onClick={() => (step === 1 ? nav(-1) : setStep(step - 1))}
        >
          <ArrowLeft size={22} />
        </button>
        <h1 style={{ fontSize: 22 }}>
          {step === 1
            ? photo
              ? 'Looks good?'
              : 'New article'
            : step === 2
              ? 'Article details'
              : 'Count the ' + unit}
        </h1>
      </div>
      <div className="steps">
        <span className={step >= 1 ? 'on' : ''}>1. Photo</span>
        <span className={step >= 2 ? 'on' : ''}>2. Details</span>
        <span className={step >= 3 ? 'on' : ''}>3. Count</span>
      </div>

      {step === 1 && (
        <>
          {photo && <div className="small muted">We cleaned your photo automatically</div>}
          <PhotoPicker
            big
            value={photo}
            onChange={setPhoto}
            onColour={(c) => {
              setFound(c);
              setDraft((d) => (d.colours.length ? d : { ...d, colours: [c] }));
            }}
          />
          <div className="row">
            <button className="btn grow" onClick={() => setStep(2)}>
              {photo ? 'Skip photo' : 'No photo'}
            </button>
            <button className="btn primary grow" disabled={!photo} onClick={() => setStep(2)}>
              Use photo
            </button>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <div className="card pad">
            <ProductFields value={draft} onChange={setDraft} foundColour={found} />
          </div>
          {err && <div className="notice err">{err}</div>}
          <button
            className="btn primary big"
            onClick={() => {
              const p = productErrors(draft);
              if (p) setErr(p);
              else {
                setErr(null);
                setStep(3);
              }
            }}
          >
            Next: count the {unit}
          </button>
        </>
      )}

      {step === 3 && current && (
        <>
          <div className="small muted">
            {draft.name} · tap + for each {draft.kind === 'shoes' ? 'pair' : 'piece'}
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            {draft.colours.map((c) => (
              <button
                key={c}
                className={`chip ${current === c ? 'on' : ''}`}
                onClick={() => setColour(c)}
              >
                <Dot name={c} hex={colourHex(c)} /> {c}{' '}
                <span className="count">+{perColour(c)}</span>
              </button>
            ))}
          </div>
          <div className="card">
            {draft.sizes.map((s) => {
              const k = `${current}|${s}`;
              const n = counts[k] ?? 0;
              return (
                <div
                  key={s}
                  className="spread"
                  style={{ padding: '10px 14px', borderBottom: '1px solid var(--line-soft)' }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{sizeLabel(draft.kind, s)}</div>
                    <div className="tiny muted">now 0 → {n}</div>
                  </div>
                  <Stepper
                    label={`${current} ${s}`}
                    value={n}
                    onChange={(v) => setCounts((x) => ({ ...x, [k]: v }))}
                  />
                </div>
              );
            })}
          </div>
          <div className="notice info">
            <b>
              Adding {total} {unit}
            </b>
            {draft.colours.map((c) => `${c} ${perColour(c)}`).join(' · ')}
          </div>
          {err && <div className="notice err">{err}</div>}
          <button className="btn primary big" disabled={busy} onClick={save}>
            {busy ? <span className="spinner" /> : <Check />} Save {total} {unit}
          </button>
        </>
      )}
    </div>
  );
}
