import { useState } from 'react';
import {
  allSizes,
  colourHex,
  COLOURS,
  parseRs,
  sortSizes,
  vatFromInclusive,
  type Kind,
} from '@pasal/shared';
import { Dot } from './ui';
import { rs } from '../lib/format';

export interface ProductDraft {
  name: string;
  kind: Kind;
  colours: string[];
  sizes: string[];
  price: string;
  cost: string;
  barcode: string;
}

export const emptyProduct = (): ProductDraft => ({
  name: '',
  kind: 'shoes',
  colours: [],
  sizes: ['38', '39', '40', '41', '42', '43', '44'],
  price: '',
  cost: '',
  barcode: '',
});

export function productErrors(d: ProductDraft): string | null {
  if (!d.name.trim()) return 'Give the article a name';
  if (d.colours.length === 0) return 'Pick at least one colour';
  if (d.sizes.length === 0) return 'Pick at least one size';
  const p = parseRs(d.price);
  if (!p) return 'Enter the selling price';
  if (d.cost.trim() && parseRs(d.cost) == null) return 'Cost price is not a valid amount';
  return null;
}

export function ProductFields({
  value,
  onChange,
  foundColour,
  lockedColours = [],
  lockedSizes = [],
  editing,
}: {
  value: ProductDraft;
  onChange: (d: ProductDraft) => void;
  foundColour?: string | null;
  lockedColours?: string[];
  lockedSizes?: string[];
  editing?: boolean;
}) {
  const [newColour, setNewColour] = useState('');
  const set = (p: Partial<ProductDraft>) => onChange({ ...value, ...p });
  const price = parseRs(value.price);
  const suggestions = [
    'Black',
    'White',
    'Navy',
    'Grey',
    'Brown',
    'Tan',
    'Blue',
    'Red',
    'Maroon',
    'Green',
  ];
  const shown = [...new Set([...value.colours, ...suggestions])];

  return (
    <div className="col" style={{ gap: 14 }}>
      <label className="field">
        Name
        <input
          className="input"
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="Everyday Runner"
        />
      </label>
      {!editing && (
        <div className="field">
          Type
          <div className="seg" style={{ alignSelf: 'flex-start' }}>
            {(['shoes', 'clothing'] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={value.kind === k ? 'on' : ''}
                onClick={() =>
                  set({
                    kind: k,
                    sizes:
                      k === 'shoes'
                        ? ['38', '39', '40', '41', '42', '43', '44']
                        : ['S', 'M', 'L', 'XL', 'XXL'],
                  })
                }
              >
                {k === 'shoes' ? 'Shoes' : 'Clothing'}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="field">
        <span>
          Colours{' '}
          {foundColour && <span className="field-hint">· {foundColour} found in photo</span>}
        </span>
        <div className="row wrap" style={{ gap: 6 }}>
          {shown.map((c) => {
            const on = value.colours.includes(c);
            const locked = lockedColours.includes(c);
            return (
              <button
                key={c}
                type="button"
                className={`chip ${on ? 'on' : ''}`}
                disabled={locked}
                onClick={() =>
                  set({
                    colours: on ? value.colours.filter((x) => x !== c) : [...value.colours, c],
                  })
                }
              >
                <Dot name={c} hex={colourHex(c)} /> {c}
              </button>
            );
          })}
          <span className="row" style={{ gap: 4 }}>
            <input
              className="input"
              style={{ width: 110, minHeight: 34, padding: '5px 10px' }}
              placeholder="+ Colour"
              list="colour-names"
              value={newColour}
              onChange={(e) => setNewColour(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newColour.trim()) {
                  e.preventDefault();
                  const name = newColour.trim().replace(/^\w/, (m) => m.toUpperCase());
                  if (!value.colours.includes(name)) set({ colours: [...value.colours, name] });
                  setNewColour('');
                }
              }}
            />
            <datalist id="colour-names">
              {Object.keys(COLOURS).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </span>
        </div>
      </div>
      <div className="field">
        Sizes {value.kind === 'shoes' ? '(EU)' : ''}
        <div className="size-chips">
          {allSizes(value.kind).map((s) => {
            const on = value.sizes.includes(s);
            const locked = lockedSizes.includes(s);
            return (
              <button
                key={s}
                type="button"
                className={on ? 'on' : ''}
                disabled={locked}
                onClick={() =>
                  set({
                    sizes: sortSizes(
                      value.kind,
                      on ? value.sizes.filter((x) => x !== s) : [...value.sizes, s],
                    ),
                  })
                }
              >
                {s}
              </button>
            );
          })}
        </div>
      </div>
      <div className="row wrap">
        <label className="field grow">
          Selling price (VAT included)
          <input
            className="input"
            inputMode="decimal"
            placeholder="Rs 3,450"
            value={value.price}
            onChange={(e) => set({ price: e.target.value })}
          />
        </label>
        <label className="field grow">
          Cost price (optional)
          <input
            className="input"
            inputMode="decimal"
            placeholder="Rs 2,400"
            value={value.cost}
            onChange={(e) => set({ cost: e.target.value })}
          />
        </label>
      </div>
      <label className="field">
        Barcode (optional)
        <input
          className="input"
          value={value.barcode}
          onChange={(e) => set({ barcode: e.target.value })}
          placeholder="Scan the box barcode"
        />
      </label>
      {value.colours.length > 0 && value.sizes.length > 0 && (
        <div className="small muted">
          {value.colours.length} colour{value.colours.length === 1 ? '' : 's'} ×{' '}
          {value.sizes.length} sizes = {value.colours.length * value.sizes.length} boxes to count.
          {price ? ` VAT in the price: ${rs(vatFromInclusive(price), true)}.` : ''}
        </div>
      )}
    </div>
  );
}
