import { useEffect, useRef, useState } from 'react';
import { Camera, Check, RefreshCw, Upload } from 'lucide-react';
import { cleanPhoto, warmUp, type CleanResult } from '../photo/clean';

export function PhotoPicker({
  value,
  onChange,
  onColour,
  big,
}: {
  value: CleanResult | null;
  onChange: (r: CleanResult | null) => void;
  onColour?: (name: string) => void;
  big?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [removeBg, setRemoveBg] = useState(true);

  useEffect(() => warmUp(), []);

  const run = async (f: File, rb: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await cleanPhoto(f, { removeBackground: rb });
      onChange(r);
      if (r.colour) onColour?.(r.colour);
      if (rb && !r.removedBackground)
        setErr(
          'Could not find the article clearly, so the background was kept. A plain table in daylight works best.',
        );
    } catch (e) {
      setErr(`Could not read that photo (${(e as Error).message}).`);
    } finally {
      setBusy(false);
    }
  };

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) {
      setErr('That photo is too large.');
      return;
    }
    setFile(f);
    void run(f, removeBg);
  };

  return (
    <div className="col" style={{ gap: 10 }}>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => pick(e.target.files?.[0])}
      />
      {!value && !busy && (
        <button
          type="button"
          className="photo-box"
          style={{
            border: '2px dashed var(--teal-line)',
            background: 'var(--teal-softer)',
            aspectRatio: big ? '3 / 4' : '1',
            width: '100%',
          }}
          onClick={() => input.current?.click()}
        >
          <div className="col" style={{ alignItems: 'center', gap: 8, color: 'var(--teal)' }}>
            <Camera size={big ? 48 : 32} />
            <b>{big ? 'Fit the article inside the box' : 'Take or choose a photo'}</b>
            <span className="tiny muted">Messy background is fine, we remove it</span>
          </div>
        </button>
      )}
      {busy && (
        <div className="photo-box" style={{ aspectRatio: big ? '3 / 4' : '1' }}>
          <div className="col" style={{ alignItems: 'center' }}>
            <span className="spinner" />
            <span className="small muted">Cleaning the photo…</span>
          </div>
        </div>
      )}
      {value && !busy && (
        <>
          <div className="photo-pair">
            <div className="photo-box">
              <img src={value.original} alt="Original" />
              <span className="tag">Before</span>
            </div>
            <div className="photo-box">
              <img src={value.cleaned} alt="Cleaned" />
              <span className="tag">After</span>
            </div>
          </div>
          <ul className="checks">
            <li style={{ opacity: value.removedBackground ? 1 : 0.5 }}>
              <Check /> Remove background
            </li>
            <li>
              <Check /> Brighten and sharpen
            </li>
            <li>
              <Check /> Square crop, centred
            </li>
            <li className="tiny muted">Done in {(value.ms / 1000).toFixed(1)} sec</li>
          </ul>
        </>
      )}
      {err && <div className="notice warn">{err}</div>}
      <div className="row wrap">
        {value && (
          <button type="button" className="btn sm" onClick={() => input.current?.click()}>
            <RefreshCw size={14} /> Retake
          </button>
        )}
        {!value && !busy && (
          <button type="button" className="btn sm" onClick={() => input.current?.click()}>
            <Upload size={14} /> Choose photo
          </button>
        )}
        {file && (
          <label className="row small" style={{ gap: 6 }}>
            <input
              type="checkbox"
              checked={removeBg}
              onChange={(e) => {
                setRemoveBg(e.target.checked);
                void run(file, e.target.checked);
              }}
            />
            Remove background
          </label>
        )}
      </div>
      <div className="tiny muted">Phone photos work best on a plain table in daylight.</div>
    </div>
  );
}
