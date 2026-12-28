// Reads the text printed on health and identity cards. Everything runs on the device
// (Tesseract, in assets/vendor/tesseract-7).
//
// Each photo is read more than once and compared with the other side and with
// the codice fiscale. What does not agree is left out: an empty field is better
// than a wrong one.

import { toRows, cfLetters, findName, findDates, agreed, isPrinted } from "./words.js";
import { extractId, parseMrz, hasIdWords, birthRecordArea } from "./idcard.js";

export { cfLetters };

const DIR = new URL("../vendor/tesseract-7/", import.meta.url).href;
export const OCR_FILES = ["tesseract.esm.min.js", "worker.min.js", "tesseract-core-simd-lstm.js", "tesseract-core-simd-lstm.wasm", "eng.traineddata.gz"].map((f) => DIR + f);

/* ---------- Picture to words ---------- */

const PASSES = [{ width: 1800, flat: false }, { width: 1800, flat: true }, { width: 1450, flat: true }];

// Gray copy at the wanted width. `flat` also removes shadows and background.
function prepare(img, { width, flat }, upsideDown) {
  const w = width, h = Math.round((img.naturalHeight / img.naturalWidth) * w);
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  if (upsideDown) { ctx.translate(w, h); ctx.rotate(Math.PI); }
  ctx.drawImage(img, 0, 0, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const px = ctx.getImageData(0, 0, w, h), d = px.data;
  let around = null;
  if (flat) {
    const tiny = Object.assign(document.createElement("canvas"), { width: 48, height: 30 });
    const t = tiny.getContext("2d");
    t.imageSmoothingQuality = "high";
    t.drawImage(canvas, 0, 0, 48, 30);
    ctx.drawImage(tiny, 0, 0, w, h);
    around = ctx.getImageData(0, 0, w, h).data;
  }
  const gray = (a, i) => a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11;
  for (let i = 0; i < d.length; i += 4) {
    const v = gray(d, i);
    d[i] = d[i + 1] = d[i + 2] = around ? Math.min(255, (v / Math.max(30, gray(around, i))) * 215) : v;
  }
  ctx.putImageData(px, 0, 0);
  return canvas;
}

const clean = (s) => s.toUpperCase().replace(/[’`´]/g, "'").replace(/^[^A-ZÀ-Ý0-9]+|[^A-ZÀ-Ý0-9']+$/g, "");

async function readWords(worker, canvas) {
  const { data } = await worker.recognize(canvas, {}, { text: false, blocks: true });
  const words = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) {
    const text = clean(w.text), { x0, y0, x1, y1 } = w.bbox;
    if (text && w.confidence > 35) words.push({ text, raw: w.text.toUpperCase().trim(), x0, x1, y: (y0 + y1) / 2, h: y1 - y0, sure: w.confidence });
  }
  return words;
}

// The machine readable lines at the bottom of an identity card, as plain text.
async function readMrz(worker, canvas) {
  const y = Math.round(canvas.height * 0.62), strip = Object.assign(document.createElement("canvas"), { width: canvas.width, height: canvas.height - y });
  strip.getContext("2d").drawImage(canvas, 0, -y);
  await worker.setParameters({ tessedit_pageseg_mode: "6" });
  const { data } = await worker.recognize(strip, {}, { text: true });
  await worker.setParameters({ tessedit_pageseg_mode: "11" });
  return data.text.toUpperCase().split("\n").map((l) => l.replace(/[^A-Z0-9<]/g, "")).filter((l) => l.length > 15);
}

// One line read on its own, enlarged from the original photo. `area` is in the
// pixels of a reading `width` wide.
const LINES = [{ tall: 64, flat: false }, { tall: 90, flat: true }];
async function readLine(worker, img, area, width, upsideDown) {
  const out = [], tall = area.y1 - area.y0;
  await worker.setParameters({ tessedit_pageseg_mode: "7" });
  for (const line of LINES) {
    const k = Math.min(line.tall / tall, 2.5), whole = prepare(img, { width: Math.round(width * k), flat: line.flat }, upsideDown);
    const strip = Object.assign(document.createElement("canvas"), { width: Math.round((area.x1 - area.x0) * k) + 40, height: Math.round(tall * k) + 20 });
    const ctx = strip.getContext("2d");
    ctx.fillStyle = "#d7d7d7";
    ctx.fillRect(0, 0, strip.width, strip.height);
    ctx.drawImage(whole, area.x0 * k, area.y0 * k, (area.x1 - area.x0) * k, tall * k, 20, 10, (area.x1 - area.x0) * k, tall * k);
    const { data } = await worker.recognize(strip, {}, { text: true });
    if (data.confidence > 40) out.push(data.text.trim());
  }
  await worker.setParameters({ tessedit_pageseg_mode: "11" });
  return out;
}

const legible = (words) => words.filter((w) => w.sure > 70 && /^[A-Z]{4,}$/.test(w.text)).length;

/* ---------- Health card ---------- */

function findNumber(rows) {
  for (const { words } of rows) {
    let text = "";
    words.forEach((w, i) => {
      // The expiry date may sit on the same line: only close words belong together.
      text += (i && w.x0 - words[i - 1].x1 > w.h * 1.2 ? " " : "") + w.text;
    });
    const m = text.match(/(?<!\d)80380\d{15}(?!\d)/);
    if (m) return m[0];
  }
  return "";
}

// The words next to "Luogo di nascita", which may be split over two lines.
function findPlace(rows) {
  const all = rows.flatMap((r) => r.words), label = all.find((w) => w.text === "LUOGO");
  if (!label) return "";
  const near = rows.filter((r) => Math.abs(r.y - label.y) < label.h * 1.9)
    .sort((a, b) => Math.abs(a.y - label.y) - Math.abs(b.y - label.y));
  for (const { words } of near) {
    const start = Math.max(-1, ...words.map((w, i) => (isPrinted(w.text) ? i : -1))) + 1;
    const value = [];
    for (const w of words.slice(start)) {
      if (w.x0 < label.x1 || !/^[A-ZÀ-Ý][A-ZÀ-Ý'-]*$/.test(w.text)) continue;
      if (value.length && w.x0 - value[value.length - 1].x1 > w.h * 1.6) break;
      value.push(w);
    }
    const text = value.map((w) => w.text).join(" ");
    if (text.length > 1 && value.every((w) => w.sure > 82)) return text;
  }
  return "";
}

// Two letters on the line of "Provincia"; EE for people born abroad.
function findProvince(rows) {
  const all = rows.flatMap((r) => r.words), label = all.find((w) => w.text === "PROVINCIA");
  const hit = label && all.filter((w) => Math.abs(w.y - label.y) < label.h * 0.9 && w.x0 > label.x1 && /^[A-Z]{2}$/.test(w.text) && w.sure > 60)
    .sort((a, b) => a.x0 - b.x0)[0];
  return hit ? hit.text : "";
}

// `reads`: { front: [rows, …], back: [rows, …] }, one entry per reading.
// Returns { values, check }: `check` lists the values nothing else confirms.
export function extract(reads, cf, birthDate) {
  const values = {}, check = [], all = [...reads.front, ...reads.back];
  for (const [key, letters, given] of [["surname", cf.slice(0, 3), false], ["givenName", cf.slice(3, 6), true]]) {
    const front = reads.front.map((r) => findName(r, letters, given)), back = reads.back.map((r) => findName(r, letters, given));
    const v = agreed([...front, ...back]);
    if (!v) continue;
    values[key] = v;
    if (!front.includes(v) || !back.includes(v)) check.push(key);
  }
  const place = agreed(reads.front.map(findPlace));
  if (place) { values.birthPlace = place; check.push("birthPlace"); }
  const province = agreed(reads.front.map(findProvince));
  if (province) { values.birthProvince = province; check.push("birthProvince"); }
  // The same on every card (decree of 14 March 2022, annex A).
  if (reads.back.filter((rows) => rows.some((r) => r.words.some((w) => /^500001/.test(w.text)))).length > 1) values.institution = "500001 - SSN-MIN SALUTE";
  // The expiry date is printed on both sides.
  const side = (list) => new Set(list.flatMap((r) => [...findDates(r)]).filter((d) => d !== birthDate && +d.slice(6) > 2003));
  const back = side(reads.back), both = [...side(reads.front)].filter((d) => back.has(d));
  if (both.length === 1) values.expiry = both[0];
  const number = agreed(all.map(findNumber));
  if (number) values.number = number;
  return { values, check };
}

/* ---------- Reading ---------- */

async function load(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

const inTime = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error("timeout")), ms); })]).finally(() => clearTimeout(timer));
};

// Returns { kind, cf, values, check, words }; kind is null when the document is
// neither a health nor an identity card. `cf` comes from the barcode, if read.
// `stale()` tells when the result is no longer wanted. Throws if the reader
// cannot start (first use offline, for example).
export async function readCard(photos, cf, birthDate, stale = () => false) {
  const { default: Tesseract } = await import(OCR_FILES[0]);
  const starting = Tesseract.createWorker("eng", 1, {
    workerPath: OCR_FILES[1], corePath: OCR_FILES[2], langPath: DIR.slice(0, -1),
    workerBlobURL: false, cacheMethod: "none", errorHandler: () => {},
  });
  let worker = null;
  try {
    worker = await inTime(starting, 60000);
    await worker.setParameters({ tessedit_pageseg_mode: "11", user_defined_dpi: "300" });
    const reads = { front: [], back: [], mrz: [], record: [] }, turned = {};
    let words = 0, result = null, kind = cf ? "health" : null;
    for (const pass of PASSES) {
      for (const side of ["front", "back"]) {
        if (stale()) return null;
        const img = await load(photos[side]);
        let found = await inTime(readWords(worker, prepare(img, pass, turned[side])), 40000);
        if (turned[side] === undefined) {
          turned[side] = false;
          if (legible(found) < 4) { // maybe photographed upside down
            const other = await inTime(readWords(worker, prepare(img, pass, true)), 40000);
            if (legible(other) > legible(found)) { found = other; turned[side] = true; }
          }
        }
        words = Math.max(words, legible(found));
        reads[side].push(toRows(found));
      }
      const health = [...reads.front, ...reads.back].some((rows) => rows.some((r) => r.words.some((w) => /^(SANITARIA|MALATTIA)$/.test(w.text))));
      if (!health) {
        const img = await load(photos.back);
        const lines = await inTime(readMrz(worker, prepare(img, { width: pass.width === 1800 ? 1100 : 1700, flat: pass.flat }, turned.back)), 40000);
        reads.mrz.push(lines);
        if (parseMrz(lines) || hasIdWords(reads.front)) kind = "cie";
        const area = kind === "cie" && birthRecordArea(reads.back[reads.back.length - 1], pass.width);
        if (area) reads.record.push(...await inTime(readLine(worker, img, area, pass.width, turned.back), 40000));
      }
      if (!kind) break; // nothing known: more readings would not help
      result = kind === "cie" ? extractId(reads, cf, birthDate) : extract(reads, cf, birthDate);
      if (kind === "cie" ? result.complete : Object.keys(result.values).length === 7 && result.check.length === 2) break;
    }
    if (!result) return { kind, cf, values: {}, check: [], words };
    // Too blurred to trust what only one side says: a name could lose a letter.
    if (words < 8) for (const key of result.check.splice(0)) delete result.values[key];
    return { kind, cf: cf || result.cf || null, values: result.values, check: result.check, words };
  } finally {
    if (worker) worker.terminate();
    else starting.then((w) => w.terminate(), () => {});
  }
}
