import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatRs, parseRs } from '@pasal/shared';
import { api, ApiError } from '../lib/api';
import type { ProductDetail } from '../lib/types';
import {
  emptyProduct,
  ProductFields,
  productErrors,
  type ProductDraft,
} from '../components/ProductFields';
import { PhotoPicker } from '../components/PhotoPicker';
import type { CleanResult } from '../photo/clean';
import { Loading, toast } from '../components/ui';

export function ProductForm() {
  const { id } = useParams();
  const nav = useNavigate();
  const [draft, setDraft] = useState<ProductDraft>(emptyProduct);
  const [existing, setExisting] = useState<ProductDetail | null>(null);
  const [photo, setPhoto] = useState<CleanResult | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    void api<ProductDetail>(`/api/products/${id}`).then((p) => {
      setExisting(p);
      setDraft({
        name: p.name,
        kind: p.kind,
        colours: p.colours.map((c) => c.name),
        sizes: p.sizes,
        price: formatRs(p.price).replace('Rs ', ''),
        cost: p.cost != null ? formatRs(p.cost).replace('Rs ', '') : '',
        barcode: p.barcode ?? '',
      });
    });
  }, [id]);

  if (id && !existing) return <Loading />;

  const save = async (thenStock: boolean) => {
    const problem = productErrors(draft);
    if (problem) {
      setErr(problem);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      let pid: string;
      if (existing) {
        const oldColours = existing.colours.map((c) => c.name);
        await api(`/api/products/${existing.id}`, {
          method: 'PATCH',
          body: {
            name: draft.name.trim(),
            price: parseRs(draft.price),
            cost: draft.cost.trim() ? parseRs(draft.cost) : null,
            barcode: draft.barcode.trim() || null,
            addSizes: draft.sizes.filter((s) => !existing.sizes.includes(s)),
            addColours: draft.colours
              .filter((c) => !oldColours.includes(c))
              .map((name) => ({ name })),
            ...(photo ? { photo: photo.cleaned } : {}),
          },
        });
        pid = existing.id;
        toast('Saved');
      } else {
        const p = await api<ProductDetail>('/api/products', {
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
        pid = p.id;
        toast(`${p.name} added as ${p.code}`);
      }
      nav(thenStock ? `/add-stock?product=${pid}` : `/stock/${pid}`);
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{existing ? `Edit ${existing.name}` : 'Add product'}</h1>
          <div className="sub">
            {existing
              ? `${existing.code} · colours and sizes can be added, never removed, so history stays exact.`
              : 'Start with a photo. Pasal cleans it up and fills in what it can.'}
          </div>
        </div>
        <button className="btn" onClick={() => nav(-1)}>
          Cancel
        </button>
      </div>
      <div
        style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 24, alignItems: 'start' }}
        className="two-col"
      >
        <div className="card pad">
          <h3 style={{ marginBottom: 12 }}>
            Photo{' '}
            {photo && (
              <span className="badge ok" style={{ marginLeft: 6 }}>
                Cleaned automatically
              </span>
            )}
          </h3>
          {existing?.has_photo && !photo && (
            <img
              src={`/api/products/${existing.id}/photo`}
              alt=""
              style={{ width: '100%', borderRadius: 10, marginBottom: 10, background: '#f3f4f6' }}
            />
          )}
          <PhotoPicker
            value={photo}
            onChange={setPhoto}
            onColour={(c) => {
              setFound(c);
              if (!existing) setDraft((d) => (d.colours.length ? d : { ...d, colours: [c] }));
            }}
          />
        </div>
        <div className="card pad col">
          <ProductFields
            value={draft}
            onChange={setDraft}
            foundColour={found}
            editing={Boolean(existing)}
            lockedColours={existing?.colours.map((c) => c.name)}
            lockedSizes={existing?.sizes}
          />
          {!existing && (
            <div className="small muted">
              Code: {draft.kind === 'shoes' ? 'SH' : 'CL'}-… (given when saved)
            </div>
          )}
          {err && <div className="notice err">{err}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" disabled={busy} onClick={() => void save(false)}>
              Save
            </button>
            <button className="btn primary" disabled={busy} onClick={() => void save(true)}>
              Save and add stock
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
