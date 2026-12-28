// Reads the codice fiscale barcode (Code 39) from a straightened card photo.
//
// Its bars are only a couple of pixels wide in a phone picture, so generic
// readers, which need sharp edges, often fail. Here the content is known: 16
// characters between two "*". Averaging many rows removes the noise, then every
// character is compared with blurred versions of the possible ones. The check
// letter of the codice fiscale has the last word.
import { cfValid } from "./kinds.js";

const PATTERNS = {
  0: "000110100", 1: "100100001", 2: "001100001", 3: "101100000", 4: "000110001", 5: "100110000", 6: "001110000",
  7: "000100101", 8: "100100100", 9: "001100100", A: "100001001", B: "001001001", C: "101001000", D: "000011001",
  E: "100011000", F: "001011000", G: "000001101", H: "100001100", I: "001001100", J: "000011100", K: "100000011",
  L: "001000011", M: "101000010", N: "000010011", O: "100010010", P: "001010010", Q: "000000111", R: "100000110",
  S: "001000110", T: "000010110", U: "110000001", V: "011000001", W: "111000000", X: "010010001", Y: "110010000",
  Z: "011010000", "*": "010010100",
};
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ", DIGITS = "0123456789LMNPQRSTUV";
const ALLOWED = [...Array(6).fill(LETTERS), DIGITS, DIGITS, "ABCDEHLMPRST", DIGITS, DIGITS, LETTERS, DIGITS, DIGITS, DIGITS, LETTERS];
const CHARS = 18, SAMPLES = 40;

function normalize(v) {
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  let norm = 0;
  for (let i = 0; i < v.length; i++) { v[i] -= mean; norm += v[i] * v[i]; }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

// One blurred character cell per symbol, for a wide/narrow ratio and a blur in modules.
function buildSet(ratio, blur) {
  const cell = 7 + 3 * ratio, set = { cell, chars: {} };
  for (const [ch, bits] of Object.entries(PATTERNS)) {
    const bars = [[-2, -1]]; // last bar of the previous character
    let x = 0;
    [...bits].forEach((b, i) => {
      const w = b === "1" ? ratio : 1;
      if (i % 2 === 0) bars.push([x, x + w]);
      x += w;
    });
    bars.push([cell, cell + 1]);
    const v = new Float32Array(SAMPLES);
    for (let i = 0; i < SAMPLES; i++) {
      const p = ((i + 0.5) / SAMPLES) * cell;
      let sum = 0;
      for (let n = -8; n <= 8; n++) {
        const q = p + (n / 4) * blur;
        if (bars.some(([a, b]) => q >= a && q < b)) sum += Math.exp(-((n / 4) ** 2) / 2);
      }
      v[i] = sum;
    }
    set.chars[ch] = normalize(v);
  }
  return set;
}
let sets;
const getSets = () => (sets ||= [2, 2.5, 3].flatMap((r) => [0.5, 1.1].map((b) => buildSet(r, b))));

const buffer = new Float32Array(SAMPLES);
function sample(dark, from, width) {
  for (let i = 0; i < SAMPLES; i++) {
    const p = from + ((i + 0.5) / SAMPLES) * width - 0.5, x = Math.floor(p), f = p - x;
    buffer[i] = (dark[x] || 0) * (1 - f) + (dark[x + 1] || 0) * f;
  }
  return normalize(buffer);
}
function match(template) {
  let s = 0;
  for (let i = 0; i < SAMPLES; i++) s += template[i] * buffer[i];
  return s;
}

// Longest stretch of the row dense with edges: the barcode, plus its rough ends.
function denseSpan(dark) {
  const n = dark.length, win = Math.round(n * 0.02), edge = new Float32Array(n + 1);
  for (let x = 2; x < n - 2; x++) edge[x + 1] = edge[x] + Math.abs(dark[x + 1] - dark[x - 1]);
  edge.fill(edge[n - 2], n - 2);
  const level = (x) => edge[Math.min(n, x + win)] - edge[Math.max(0, x - win)];
  let max = 0;
  for (let x = 0; x < n; x += 2) max = Math.max(max, level(x));
  let best = null, start = -1, gap = 0;
  for (let x = 0; x <= n; x += 2) {
    if (x < n && level(x) > max * 0.25) { if (start < 0) start = x; gap = 0; }
    else if (start >= 0 && ((gap += 2) > win || x >= n)) {
      if (!best || x - gap - start > best[1] - best[0]) best = [start, x - gap];
      start = -1;
    }
  }
  return best && { a: best[0] + win / 2, b: best[1] - win / 2, slack: win * 1.6 };
}

function decodeRow(dark) {
  const span = denseSpan(dark), n = dark.length;
  if (!span || span.b - span.a < n * 0.3) return null;
  let best = null;
  for (const set of getSets()) {
    // The two "*" give position and scale.
    const star = set.chars["*"], total = CHARS - 1 / set.cell;
    let fit = null;
    for (let a = span.a - span.slack; a <= span.a + span.slack; a += 1) {
      for (let b = span.b - span.slack; b <= span.b + span.slack; b += 1) {
        const w = (b - a) / total;
        sample(dark, a, w);
        const first = match(star);
        if (first < 0.6) break;
        sample(dark, a + w * (CHARS - 1), w);
        const score = first + match(star);
        if (!fit || score > fit.score) fit = { a, w, score };
      }
    }
    if (!fit || fit.score < 1.4) continue;
    let text = "", sum = 0, low = 1, drift = 0;
    for (let c = 0; c < CHARS - 2; c++) {
      let top = { score: -1 };
      for (let d = -1.5; d <= 1.5; d += 0.5) {
        sample(dark, fit.a + fit.w * (c + 1) + drift + d, fit.w);
        for (const ch of ALLOWED[c]) {
          const s = match(set.chars[ch]);
          if (s > top.score) top = { score: s, ch, d };
        }
      }
      drift += top.d * 0.5;
      text += top.ch;
      sum += top.score;
      low = Math.min(low, top.score);
    }
    const score = sum / (CHARS - 2);
    if (score > 0.82 && low > 0.6 && cfValid(text) && (!best || score > best.score)) best = { text, score };
  }
  return best;
}

// `canvas` is a card already cropped and straightened. Null when nothing is certain.
export function readCF(canvas, rows = 8) {
  const { width: w, height: h } = canvas;
  const { data } = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h);
  const strip = Math.max(4, Math.round(h * 0.03)), found = [];
  for (let y = 0; y + strip <= h; y += Math.max(2, strip >> 1)) {
    const dark = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let r = y; r < y + strip; r++) { const p = (r * w + x) * 4; s += data[p] + data[p + 1] + data[p + 2]; }
      dark[x] = 255 - s / (3 * strip);
    }
    let energy = 0;
    for (let x = 1; x < w - 1; x++) energy += Math.abs(dark[x + 1] - dark[x - 1]);
    found.push({ dark, energy });
  }
  found.sort((p, q) => q.energy - p.energy);
  let best = null;
  for (const { dark } of found.slice(0, rows)) {
    for (const row of [dark, dark.slice().reverse()]) { // the card may be upside down
      const r = decodeRow(row);
      if (r && (!best || r.score > best.score)) best = r;
    }
    if (best) break;
  }
  return best && best.text;
}
