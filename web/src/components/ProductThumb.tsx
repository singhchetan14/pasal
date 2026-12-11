import { colourHex } from '@pasal/shared';
import type { Colour } from '../lib/types';

export function ProductThumb({
  id,
  hasPhoto,
  colours,
  version,
}: {
  id: string;
  hasPhoto: boolean;
  colours: Colour[];
  version?: number | string;
}) {
  if (hasPhoto)
    return (
      <img
        src={`/api/products/${id}/photo${version ? `?v=${version}` : ''}`}
        alt=""
        loading="lazy"
      />
    );
  return (
    <span className="row" style={{ gap: 6 }}>
      {colours.slice(0, 4).map((c) => (
        <span key={c.id} className="dot lg" style={{ background: c.hex || colourHex(c.name) }} />
      ))}
    </span>
  );
}
