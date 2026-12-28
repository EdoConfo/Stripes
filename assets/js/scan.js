// Finds a card in a photo, cuts the background away and straightens it.
// Plain edge detection on a small copy of the image: no libraries, no network.

const RATIOS = [1.586, 1.42]; // ID-1 cards, passport page
const SMALL = 340;            // working width in pixels
const OUT = 1500;             // longest side of the straightened photo

const canvasOf = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.round(w), height: Math.round(h) });
const ctxOf = (c) => c.getContext("2d", { willReadFrequently: true });

/* ---------- Edges ---------- */

// Edge strength across rows and across columns, on any color channel.
function edgeMaps(canvas) {
  const { width: w, height: h } = canvas;
  const { data } = ctxOf(canvas).getImageData(0, 0, w, h);
  const rows = new Float32Array(w * h), cols = new Float32Array(w * h);
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = (y * w + x) * 4;
      let gy = 0, gx = 0;
      for (let c = 0; c < 3; c++) {
        const p = i + c, r = w * 4;
        gy = Math.max(gy, Math.abs(data[p + r] + data[p + 2 * r] - data[p - r] - data[p - 2 * r]));
        gx = Math.max(gx, Math.abs(data[p + 4] + data[p + 8] - data[p - 4] - data[p - 8]));
      }
      rows[y * w + x] = gy;
      cols[y * w + x] = gx;
    }
  }
  return { rows, cols, w, h };
}

const strong = (v) => Math.min(1, v / 60);

// Best straight lines crossing the span [s0, s1], with ends inside [min, max].
// `at(s, t)` reads the edge map at position s along the line and t across it.
function findLines(at, s0, s1, min, max, tilt) {
  const N = 40, found = [];
  const lo = Math.max(2, Math.floor(min)), hi = Math.floor(max);
  for (let a = lo; a <= hi; a += 2) {
    for (let b = Math.max(lo, a - tilt); b <= Math.min(hi, a + tilt); b += 2) {
      let sum = 0;
      for (let i = 0; i < N; i++) {
        const k = i / (N - 1);
        const t = Math.round(a + (b - a) * k), s = Math.round(s0 + (s1 - s0) * k);
        sum += strong(Math.max(at(s, t), at(s, t + 1)));
      }
      found.push({ a, b, s0, s1, score: sum / N });
    }
  }
  found.sort((p, q) => q.score - p.score);
  const best = [];
  for (const l of found) {
    if (best.length === 7 || l.score < 0.3) break;
    if (best.every((o) => Math.abs((o.a + o.b) - (l.a + l.b)) > 8)) best.push(l);
  }
  return best;
}

// Moves a line onto the exact peak of the edge: the search above is coarse.
function refine(at, l) {
  let top = 0, hits = [];
  for (let a = l.a - 3; a <= l.a + 3; a++) for (let b = l.b - 3; b <= l.b + 3; b++) {
    let sum = 0;
    for (let i = 0; i < 40; i++) {
      const k = i / 39;
      sum += Math.min(400, at(Math.round(l.s0 + (l.s1 - l.s0) * k), Math.round(a + (b - a) * k)));
    }
    if (sum > top * 1.01) hits = [];
    if (sum > top) top = sum;
    if (sum > top * 0.99) hits.push([a, b]);
  }
  const mean = (i) => hits.reduce((t, h) => t + h[i], 0) / hits.length + 0.5;
  return hits.length ? { ...l, a: mean(0), b: mean(1) } : l;
}

// Meeting point of a horizontal line y(x) and a vertical line x(y).
function cross(hor, ver) {
  const m = (hor.b - hor.a) / (hor.s1 - hor.s0), n = (ver.b - ver.a) / (ver.s1 - ver.s0);
  const y = (hor.a + m * (ver.a - n * ver.s0 - hor.s0)) / (1 - m * n);
  return { x: ver.a + n * (y - ver.s0), y };
}

const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const quadRatio = ([tl, tr, br, bl]) => (dist(tl, tr) + dist(bl, br)) / (dist(tl, bl) + dist(tr, br));
const nearestRatio = (r) => RATIOS.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a));

// Returns the four corners (tl, tr, br, bl) in canvas pixels, or null.
// `guide` is the on-screen frame: edges are searched around it. Without it
// (gallery photos) the card only has to cover the middle of the picture.
export function detectCard(source, guide = null) {
  const k = Math.min(1, SMALL / source.width);
  const small = canvasOf(source.width * k, source.height * k);
  ctxOf(small).drawImage(source, 0, 0, small.width, small.height);
  const { rows, cols, w, h } = edgeMaps(small);
  const g = guide
    ? { x0: guide.x * k, y0: guide.y * k, x1: (guide.x + guide.w) * k, y1: (guide.y + guide.h) * k }
    : null;
  const gw = g ? g.x1 - g.x0 : w, gh = g ? g.y1 - g.y0 : h;
  const span = g
    ? { x: [g.x0 + gw * 0.2, g.x1 - gw * 0.2], y: [g.y0 + gh * 0.25, g.y1 - gh * 0.25] }
    : { x: [w * 0.3, w * 0.7], y: [h * 0.4, h * 0.6] };
  const inX = g ? gw * 0.17 : w * 0.3, inY = g ? gh * 0.25 : h * 0.42;
  const top0 = g ? g.y0 : 0, bottom0 = g ? g.y1 : h, left0 = g ? g.x0 : 0, right0 = g ? g.x1 : w;

  const hAt = (s, t) => rows[t * w + s] || 0;
  const vAt = (s, t) => cols[s * w + t] || 0;
  const tiltX = Math.round((span.x[1] - span.x[0]) * 0.14), tiltY = Math.round((span.y[1] - span.y[0]) * 0.16);
  const tops = findLines(hAt, ...span.x, 0, top0 + inY, tiltX);
  const bottoms = findLines(hAt, ...span.x, bottom0 - inY, h - 4, tiltX);
  const lefts = findLines(vAt, ...span.y, 0, left0 + inX, tiltY);
  const rights = findLines(vAt, ...span.y, right0 - inX, w - 4, tiltY);

  let best = null;
  for (const t of tops) for (const b of bottoms) for (const l of lefts) for (const r of rights) {
    const quad = [cross(t, l), cross(t, r), cross(b, r), cross(b, l)];
    if (quad.some((p) => p.x < -4 || p.y < -4 || p.x > w + 4 || p.y > h + 4)) continue;
    const ratio = quadRatio(quad);
    const off = Math.abs(ratio / nearestRatio(ratio) - 1);
    if (off > 0.12) continue;
    // Opposite sides of a card stay almost parallel.
    const skew = Math.abs(dist(quad[0], quad[1]) / dist(quad[3], quad[2]) - 1) + Math.abs(dist(quad[0], quad[3]) / dist(quad[1], quad[2]) - 1);
    const edges = (t.score + b.score + l.score + r.score) / 4;
    if (edges < 0.45 || skew > 0.35) continue;
    const area = dist(quad[0], quad[1]) * dist(quad[0], quad[3]) / (w * h);
    const score = edges + 0.4 * Math.exp(-((off / 0.05) ** 2)) + 0.35 * area - 0.5 * skew;
    if (!best || score > best.score) best = { lines: [t, b, l, r], score };
  }
  if (!best) return null;
  const [t, b, l, r] = best.lines.map((line, i) => refine(i < 2 ? hAt : vAt, line));
  const quad = [cross(t, l), cross(t, r), cross(b, r), cross(b, l)];
  // A hair inside the border, so no background shows around the card.
  const cx = quad.reduce((n, p) => n + p.x, 0) / 4, cy = quad.reduce((n, p) => n + p.y, 0) / 4;
  return quad.map((p) => ({ x: (cx + (p.x - cx) * 0.994) / k, y: (cy + (p.y - cy) * 0.994) / k }));
}

/* ---------- Straightening ---------- */

// Coefficients mapping the unit square onto the quad (projective).
function unitToQuad([p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, sy = p0.y - p1.y + p2.y - p3.y;
  const d = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / d, h = (dx1 * sy - sx * dy1) / d;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
}

export function straighten(source, quad, maxSide = OUT) {
  const measured = quadRatio(quad), snapped = nearestRatio(measured);
  const ratio = Math.abs(measured / snapped - 1) < 0.1 ? snapped : measured;
  const w = Math.round(Math.min(maxSide, Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]))));
  const h = Math.round(w / ratio);
  const src = ctxOf(source).getImageData(0, 0, source.width, source.height);
  const S = src.data, sw = source.width, sh = source.height;
  const out = canvasOf(w, h), ctx = ctxOf(out), img = ctx.createImageData(w, h), D = img.data;
  const [a, b, c, d, e, f, g, i] = unitToQuad(quad);
  for (let y = 0, o = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++, o += 4) {
      const u = (x + 0.5) / w, z = g * u + i * v + 1;
      const px = Math.min(sw - 1.001, Math.max(0, (a * u + b * v + c) / z));
      const py = Math.min(sh - 1.001, Math.max(0, (d * u + e * v + f) / z));
      const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0;
      const p = (y0 * sw + x0) * 4, q = p + sw * 4;
      for (let n = 0; n < 3; n++) {
        D[o + n] = (S[p + n] * (1 - fx) + S[p + 4 + n] * fx) * (1 - fy) + (S[q + n] * (1 - fx) + S[q + 4 + n] * fx) * fy;
      }
      D[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

// The canvas goes along: codes read better before JPEG compression.
const result = (canvas, cropped) => ({ photo: canvas.toDataURL("image/jpeg", 0.88), canvas, cropped });

// Gallery photo: cropped when the card is found, otherwise kept whole.
export function cropImage(img) {
  const k = Math.min(1, 2600 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = canvasOf(img.naturalWidth * k, img.naturalHeight * k);
  ctxOf(c).drawImage(img, 0, 0, c.width, c.height);
  // Shaped exactly like a card (no camera takes such pictures): already cropped.
  const ratio = c.width / c.height, ready = Math.abs(ratio / nearestRatio(ratio) - 1) < 0.02;
  const quad = ready ? null : detectCard(c);
  if (quad) return result(straighten(c, quad), true);
  const s = Math.min(1, OUT / Math.max(c.width, c.height)), whole = canvasOf(c.width * s, c.height * s);
  ctxOf(whole).drawImage(c, 0, 0, whole.width, whole.height);
  return result(whole, ready);
}

/* ---------- Live camera ---------- */

// Watches a <video> shown with object-fit: cover, looking around `frame`.
export class CardFinder {
  constructor(video, frame) {
    this.video = video;
    this.frame = frame;
  }

  // Video area around the guide frame, plus the frame position inside it.
  region() {
    const { video } = this, v = video.getBoundingClientRect(), f = this.frame.getBoundingClientRect();
    const vw = video.videoWidth, vh = video.videoHeight;
    const k = Math.max(v.width / vw, v.height / vh);
    const fw = f.width / k, fh = f.height / k;
    const fx = (f.left - v.left - v.width / 2) / k + vw / 2, fy = (f.top - v.top - v.height / 2) / k + vh / 2;
    const x = Math.max(0, fx - fw * 0.12), y = Math.max(0, fy - fh * 0.2);
    const w = Math.min(vw, fx + fw * 1.12) - x, h = Math.min(vh, fy + fh * 1.2) - y;
    return { x, y, w, h, guide: { x: fx - x, y: fy - y, w: fw, h: fh }, k, vw, vh, box: v };
  }

  grab(maxWidth) {
    const r = this.region(), s = Math.min(1, maxWidth / r.w);
    const c = canvasOf(r.w * s, r.h * s);
    ctxOf(c).drawImage(this.video, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
    const guide = { x: r.guide.x * s, y: r.guide.y * s, w: r.guide.w * s, h: r.guide.h * s };
    return { canvas: c, guide, scale: s, region: r };
  }

  // Quick look: corners in screen pixels (for the outline) and a tiny
  // color thumbnail used to tell when the card has been turned over.
  look() {
    const { canvas, guide, scale, region: r } = this.grab(SMALL);
    const quad = detectCard(canvas, guide);
    const t = canvasOf(16, 10);
    ctxOf(t).drawImage(canvas, guide.x, guide.y, guide.w, guide.h, 0, 0, 16, 10);
    const d = ctxOf(t).getImageData(0, 0, 16, 10).data;
    const thumb = Array.from(d).filter((_, i) => i % 4 !== 3);
    const toScreen = (p) => ({
      x: (r.x + p.x / scale - r.vw / 2) * r.k + r.box.width / 2,
      y: (r.y + p.y / scale - r.vh / 2) * r.k + r.box.height / 2,
    });
    return { quad: quad && quad.map(toScreen), thumb };
  }

  // Straightened card from the live picture, for reading codes; null without edges.
  read() {
    const { canvas, guide } = this.grab(1600);
    const quad = detectCard(canvas, guide);
    return quad && straighten(canvas, quad);
  }

  // Full quality photo: straightened, or cut along the frame if no edges show.
  shoot() {
    const { canvas, guide } = this.grab(2400);
    const quad = detectCard(canvas, guide);
    if (quad) return result(straighten(canvas, quad), true);
    const s = Math.min(1, OUT / guide.w), c = canvasOf(guide.w * s, guide.h * s);
    ctxOf(c).drawImage(canvas, guide.x, guide.y, guide.w, guide.h, 0, 0, c.width, c.height);
    return result(c, false);
  }
}

export const quadShift = (a, b) => Math.max(...a.map((p, i) => dist(p, b[i])));
export const thumbDiff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
