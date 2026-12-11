/**
 * Cleans a phone photo of an article: removes the background, brightens and sharpens,
 * and crops it square around the article. Runs entirely in the browser with the U²-Net
 * (u2netp, Apache-2.0) salient-object model on onnxruntime-web; no photo leaves the device
 * until it is saved with the product.
 */
import { COLOURS } from '@pasal/shared';

const SIZE = 320; // model input
const OUT = 800; // saved photo is OUT × OUT

export interface CleanResult {
  original: string; // data URL (jpeg), for "Before"
  cleaned: string; // data URL (webp or jpeg), saved with the product
  removedBackground: boolean;
  colour: string | null; // nearest colour name found in the article
  ms: number;
}

type Ort = typeof import('onnxruntime-web/wasm');
let sessionPromise: Promise<{
  ort: Ort;
  session: import('onnxruntime-web/wasm').InferenceSession;
}> | null = null;

function loadModel() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.numThreads = 1;
      const session = await ort.InferenceSession.create('/models/u2netp.onnx', {
        executionProviders: ['wasm'],
      });
      return { ort, session };
    })().catch((e) => {
      sessionPromise = null;
      throw e;
    });
  }
  return sessionPromise;
}

/** Start downloading the model early (e.g. when the camera screen opens). */
export function warmUp(): void {
  void loadModel().catch(() => undefined);
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available');
  return [c, ctx];
}

async function decode(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(file);
  }
}

/** Foreground probability per pixel at SIZE × SIZE, 0..1. */
async function segment(img: CanvasImageSource): Promise<Float32Array> {
  const { ort, session } = await loadModel();
  const [, ctx] = canvas(SIZE, SIZE);
  ctx.drawImage(img, 0, 0, SIZE, SIZE);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const input = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    for (let ch = 0; ch < 3; ch++) {
      input[ch * SIZE * SIZE + i] = (data[i * 4 + ch]! / 255 - mean[ch]!) / std[ch]!;
    }
  }
  const feeds = { [session.inputNames[0]!]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) };
  const out = await session.run(feeds);
  const pred = out[session.outputNames[0]!]!.data as Float32Array;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of pred) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const mask = new Float32Array(SIZE * SIZE);
  const range = hi - lo || 1;
  for (let i = 0; i < mask.length; i++) mask[i] = (pred[i]! - lo) / range;
  return keepLargestRegion(mask);
}

/** Keeps only the biggest connected blob, so stray objects in the background are dropped. */
function keepLargestRegion(mask: Float32Array): Float32Array {
  const label = new Int32Array(mask.length);
  const sizes: number[] = [0];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start]! < 0.4 || label[start]) continue;
    const id = sizes.length;
    let n = 0;
    stack.push(start);
    label[start] = id;
    while (stack.length) {
      const i = stack.pop()!;
      n++;
      const x = i % SIZE;
      const y = (i / SIZE) | 0;
      const near = [
        x > 0 ? i - 1 : -1,
        x < SIZE - 1 ? i + 1 : -1,
        y > 0 ? i - SIZE : -1,
        y < SIZE - 1 ? i + SIZE : -1,
      ];
      for (const j of near) {
        if (j >= 0 && !label[j] && mask[j]! >= 0.4) {
          label[j] = id;
          stack.push(j);
        }
      }
    }
    sizes.push(n);
  }
  if (sizes.length <= 2) return mask;
  let best = 1;
  for (let k = 2; k < sizes.length; k++) if (sizes[k]! > sizes[best]!) best = k;
  // Soft edge pixels next to the kept blob stay; everything else goes.
  const out = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (label[i] === best) out[i] = mask[i]!;
    else if (!label[i] && mask[i]! > 0.05) {
      const x = i % SIZE;
      const y = (i / SIZE) | 0;
      const touches =
        (x > 0 && label[i - 1] === best) ||
        (x < SIZE - 1 && label[i + 1] === best) ||
        (y > 0 && label[i - SIZE] === best) ||
        (y < SIZE - 1 && label[i + SIZE] === best);
      if (touches) out[i] = mask[i]!;
    }
  }
  return out;
}

function nearestColour(r: number, g: number, b: number): string {
  let best = 'Black';
  let bestD = Infinity;
  for (const [name, hex] of Object.entries(COLOURS)) {
    const cr = parseInt(hex.slice(1, 3), 16);
    const cg = parseInt(hex.slice(3, 5), 16);
    const cb = parseInt(hex.slice(5, 7), 16);
    // Weighted distance, roughly perceptual.
    const d = 2 * (r - cr) ** 2 + 4 * (g - cg) ** 2 + 3 * (b - cb) ** 2;
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
}

/** Stretches levels (1st–99th percentile) of the article's pixels and lifts saturation a little. */
function enhance(px: Uint8ClampedArray, alpha: Float32Array | null): void {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let n = 0;
  for (let i = 0; i < px.length / 4; i++) {
    if (alpha && alpha[i]! < 0.5) continue;
    hist[0]![px[i * 4]!]!++;
    hist[1]![px[i * 4 + 1]!]!++;
    hist[2]![px[i * 4 + 2]!]!++;
    n++;
  }
  if (n < 100) return;
  const pct = (h: Uint32Array, p: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += h[v]!;
      if (acc >= n * p) return v;
    }
    return 255;
  };
  // Same stretch on all channels keeps colours true.
  const lo = Math.min(pct(hist[0]!, 0.01), pct(hist[1]!, 0.01), pct(hist[2]!, 0.01));
  const hi = Math.max(pct(hist[0]!, 0.99), pct(hist[1]!, 0.99), pct(hist[2]!, 0.99));
  const scale = hi - lo > 40 ? 255 / (hi - lo) : 1;
  const off = hi - lo > 40 ? lo : 0;
  for (let i = 0; i < px.length; i += 4) {
    let r = (px[i]! - off) * scale;
    let g = (px[i + 1]! - off) * scale;
    let b = (px[i + 2]! - off) * scale;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    r = l + (r - l) * 1.12;
    g = l + (g - l) * 1.12;
    b = l + (b - l) * 1.12;
    px[i] = r;
    px[i + 1] = g;
    px[i + 2] = b;
  }
}

/** Light unsharp mask (3×3). */
function sharpen(ctx: CanvasRenderingContext2D, w: number, h: number, amount = 0.35): void {
  const img = ctx.getImageData(0, 0, w, h);
  const src = new Uint8ClampedArray(img.data);
  const d = img.data;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const blur =
          (src[i - 4 + c]! +
            src[i + 4 + c]! +
            src[i - w * 4 + c]! +
            src[i + w * 4 + c]! +
            4 * src[i + c]!) /
          8;
        d[i + c] = src[i + c]! + (src[i + c]! - blur) * amount * 2;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

function toDataUrl(c: HTMLCanvasElement): string {
  const webp = c.toDataURL('image/webp', 0.86);
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', 0.88);
}

export async function cleanPhoto(
  file: Blob,
  opts: { removeBackground?: boolean } = {},
): Promise<CleanResult> {
  const t0 = performance.now();
  const bmp = await decode(file);
  const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const W = Math.round(bmp.width * scale);
  const H = Math.round(bmp.height * scale);
  const [srcC, srcCtx] = canvas(W, H);
  srcCtx.drawImage(bmp, 0, 0, W, H);
  bmp.close?.();
  const original = srcC.toDataURL('image/jpeg', 0.8);

  // 1. Foreground mask at full size.
  let alpha: Float32Array | null = null;
  if (opts.removeBackground !== false) {
    try {
      const m = await segment(srcC);
      const [mc, mctx] = canvas(SIZE, SIZE);
      const mi = mctx.createImageData(SIZE, SIZE);
      for (let i = 0; i < m.length; i++) {
        mi.data[i * 4] = mi.data[i * 4 + 1] = mi.data[i * 4 + 2] = 255;
        mi.data[i * 4 + 3] = Math.round(m[i]! * 255);
      }
      mctx.putImageData(mi, 0, 0);
      const [, bigCtx] = canvas(W, H);
      bigCtx.imageSmoothingQuality = 'high';
      bigCtx.drawImage(mc, 0, 0, W, H);
      const a = bigCtx.getImageData(0, 0, W, H).data;
      alpha = new Float32Array(W * H);
      let fg = 0;
      for (let i = 0; i < alpha.length; i++) {
        // Sharpen the edge: values near 0.5 snap faster.
        const v = a[i * 4 + 3]! / 255;
        alpha[i] = Math.min(1, Math.max(0, (v - 0.25) / 0.5));
        if (alpha[i]! > 0.5) fg++;
      }
      // A mask of almost nothing or almost everything means the model was unsure.
      if (fg < W * H * 0.02 || fg > W * H * 0.97) alpha = null;
    } catch (e) {
      console.warn('background removal unavailable', e);
      alpha = null;
    }
  }

  // 2. Bounding box of the article.
  let x0 = 0,
    y0 = 0,
    x1 = W - 1,
    y1 = H - 1;
  if (alpha) {
    x0 = W;
    y0 = H;
    x1 = 0;
    y1 = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (alpha[y * W + x]! > 0.5) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
  }

  // 3. Enhance and composite on white.
  const img = srcCtx.getImageData(0, 0, W, H);
  // Main colour: the most common colour bucket of the article, before any enhancement.
  let colour: string | null = null;
  if (alpha) {
    const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
    for (let i = 0; i < W * H; i += 3) {
      if (alpha[i]! < 0.9) continue;
      const p = i * 4;
      const r = img.data[p]!,
        g = img.data[p + 1]!,
        b = img.data[p + 2]!;
      const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const e = buckets.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++;
      e.r += r;
      e.g += g;
      e.b += b;
      buckets.set(k, e);
    }
    let top: { n: number; r: number; g: number; b: number } | null = null;
    for (const e of buckets.values()) if (!top || e.n > top.n) top = e;
    if (top) colour = nearestColour(top.r / top.n, top.g / top.n, top.b / top.n);
  }
  enhance(img.data, alpha);
  for (let i = 0; i < W * H; i++) {
    const a = alpha ? alpha[i]! : 1;
    const p = i * 4;
    if (alpha) {
      img.data[p] = img.data[p]! * a + 255 * (1 - a);
      img.data[p + 1] = img.data[p + 1]! * a + 255 * (1 - a);
      img.data[p + 2] = img.data[p + 2]! * a + 255 * (1 - a);
    }
    img.data[p + 3] = 255;
  }
  srcCtx.putImageData(img, 0, 0);

  // 4. Square crop, centred, 10% margin.
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const side = alpha
    ? Math.min(Math.max(W, H), Math.round(Math.max(bw, bh) * 1.2))
    : Math.min(W, H);
  const cx = x0 + bw / 2;
  const cy = y0 + bh / 2;
  const [outC, outCtx] = canvas(OUT, OUT);
  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, OUT, OUT);
  outCtx.imageSmoothingQuality = 'high';
  const sx = cx - side / 2;
  const sy = cy - side / 2;
  outCtx.drawImage(srcC, sx, sy, side, side, 0, 0, OUT, OUT);
  sharpen(outCtx, OUT, OUT);

  return {
    original,
    cleaned: toDataUrl(outC),
    removedBackground: Boolean(alpha),
    colour,
    ms: Math.round(performance.now() - t0),
  };
}
