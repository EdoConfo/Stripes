// Identity card: values from the machine readable lines (three lines of 30
// characters on the back, ICAO 9303) and from the text next to the labels.
// The reader often takes "<" for K, L or C and may add or lose a character, so
// only what check digits, the codice fiscale or the other side confirm is sure.
import { findName, findDates, agreed, isPrinted } from "./words.js";
import { cfValid, cfDetails } from "./kinds.js";

/* ---------- Machine readable lines ---------- */

const TO_DIGIT = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", G: "6", B: "8" };
const digits = (s) => [...s].map((c) => TO_DIGIT[c] || c).join("");

// Weighted sum used by every travel document (weights 7, 3, 1).
export const checkDigit = (s) => [...s].reduce((t, c, i) => t + (c === "<" ? 0 : /\d/.test(c) ? +c : c.charCodeAt(0) - 55) * [7, 3, 1][i % 3], 0) % 10;

const toDate = (s, century) => {
  const [, y, m, d] = s.match(/(..)(..)(..)/);
  return +m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${d}/${m}/${century(+y)}${y}` : null;
};
const thisYear = new Date().getFullYear() % 100;

// Second line: birth date, sex, expiry date, nationality; two check digits.
export function parseMrz(lines) {
  for (const line of lines) for (let i = 0; i + 18 <= line.length && i < 4; i++) {
    const birth = digits(line.slice(i, i + 6)), expiry = digits(line.slice(i + 8, i + 14));
    if (!/^\d{12}$/.test(birth + expiry) || !/[MF]/.test(line[i + 7])) continue;
    if (digits(line[i + 6]) !== String(checkDigit(birth)) || digits(line[i + 14]) !== String(checkDigit(expiry))) continue;
    const birthDate = toDate(birth, (y) => (y > thisYear ? 19 : 20)), expiryDate = toDate(expiry, () => 20);
    if (birthDate && expiryDate) return { birthDate, sex: line[i + 7], expiry: expiryDate, nationality: /^[A-Z]{3}$/.test(line.slice(i + 15, i + 18)) ? line.slice(i + 15, i + 18) : "" };
  }
  return null;
}

// Is this number, with its check digit, in the first line? One extra character is allowed.
function numberInMrz(lines, number) {
  const want = number + checkDigit(number), same = (a) => a.length === want.length && [...a].every((c, i) => c === want[i] || (/\d/.test(want[i]) && TO_DIGIT[c] === want[i]));
  return lines.some((line) => {
    for (let i = 3; i < 9; i++) {
      if (same(line.slice(i, i + 10))) return true;
      const longer = line.slice(i, i + 11);
      for (let k = 1; k < 10; k++) if (same(longer.slice(0, k) + longer.slice(k + 1))) return true;
    }
    return false;
  });
}

// Third line: SURNAME<<NAME<<<, where "<" may have been read as another letter.
function namesInMrz(lines, surname, given) {
  const parts = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[ '-]+/).join("[<KLC]{1,3}");
  const re = new RegExp(`^${parts(surname)}[<KLC]{2,4}${parts(given)}([<KLCS]|$)`);
  return lines.some((l) => re.test(l.replace(/0/g, "O")));
}

/* ---------- Text next to the labels ---------- */

export const hasIdWords = (reads) => reads.some((rows) => {
  const words = rows.flatMap((r) => r.words.map((w) => w.text));
  return ["IDENTITY", "MUNICIPALITY", "SURNAME", "NATIONALITY", "HEIGHT"].filter((w) => words.includes(w)).length >= 2;
});

// The value printed right below a label, up to the next column.
function below(rows, label) {
  const row = rows.find((r) => r.words.some((w) => label.test(w.text)));
  if (!row) return "";
  const at = row.words.find((w) => label.test(w.text));
  const next = rows.filter((r) => r.y > at.y + at.h * 0.8 && r.y < at.y + at.h * 5.5).sort((a, b) => a.y - b.y)[0];
  if (!next) return "";
  const value = [];
  for (const w of next.words) {
    if (w.x0 < at.x0 - at.h * 2) continue;
    if (value.length ? w.x0 - value[value.length - 1].x1 > w.h * 1.8 : w.x0 > at.x0 + at.h * 6) break;
    value.push(w);
  }
  return value.length && value.every((w) => w.sure > 75 && !isPrinted(w.text)) ? value.map((w) => w.raw).join(" ") : "";
}

// "ROMA (RM) 01.01.1980": what comes before the birth date.
function placeBefore(rows, birthDate) {
  for (const { words } of rows) {
    const i = words.findIndex((w) => w.text.replace(/[.-]/g, "/") === birthDate);
    if (i < 1) continue;
    let from = i;
    while (from > 0 && words[from].x0 - words[from - 1].x1 < words[from].h * 1.8) from--;
    const place = words.slice(from, i);
    if (place.length && place.every((w) => w.sure > 75)) return place.map((w) => w.raw).join(" ");
  }
  return "";
}

const single = (rows, re) => {
  const hits = new Set(rows.flatMap((r) => r.words.map((w) => w.text).filter((t) => re.test(t))));
  return hits.size === 1 ? [...hits][0] : "";
};

const EXPECTED = ["number", "issuer", "surname", "givenName", "birthPlace", "birthDate", "sex", "height", "nationality", "issued", "expiry", "can", "birthRecord", "address"];

// `reads`: { front, back, mrz }, one entry per reading. See extract() in ocr.js.
export function extractId(reads, barcodeCF, barcodeBirth) {
  const values = {}, check = [], { front, back } = reads;
  const add = (key, value, sure = false) => { if (value) { values[key] = value; if (!sure) check.push(key); } };
  const all = reads.mrz.flat();

  let cf = barcodeCF, birth = barcodeBirth;
  const mrz = reads.mrz.map(parseMrz).filter((m) => m && (!birth || m.birthDate.slice(0, 6) + m.birthDate.slice(8) === birth.slice(0, 6) + birth.slice(8)));
  const printed = new Set(front.flatMap((rows) => [...findDates(rows)]));
  const expiry = agreed(mrz.map((m) => m.expiry)) || (mrz.length && printed.has(mrz[0].expiry) ? mrz[0].expiry : "");
  if (!birth) {
    birth = agreed(mrz.map((m) => m.birthDate)) || (mrz.length && printed.has(mrz[0].birthDate) ? mrz[0].birthDate : "");
    // No barcode: the code printed above it, if it fits the birth date.
    const read = agreed(back.map((rows) => single(rows, /^[A-Z0-9]{16}$/)));
    if (birth && cfValid(read) && cfDetails(read).birthDate === birth) cf = read;
  }
  add("birthDate", birth, true);
  if (mrz.length && birth) add("sex", agreed(mrz.map((m) => m.sex)) || mrz[0].sex, true);
  add("nationality", agreed(mrz.map((m) => m.nationality)), true);
  add("expiry", expiry, true);

  if (cf) {
    const surname = agreed(front.map((r) => findName(r, cf.slice(0, 3), false))), given = agreed(front.map((r) => findName(r, cf.slice(3, 6), true)));
    const sure = !!surname && !!given && namesInMrz(all, surname, given);
    add("surname", surname, sure);
    add("givenName", given, sure);
  }
  // Two letters, five digits, two letters: an "O" among the digits is a zero.
  const number = agreed(front.map((rows) => {
    const hits = new Set(rows.flatMap((r) => r.words.map((w) => w.text)).filter((t) => /^C[A-Z][A-Z0-9]{5}[A-Z]{2}$/.test(t))
      .map((t) => t.slice(0, 2) + digits(t.slice(2, 7)) + t.slice(7)).filter((t) => /^..\d{5}..$/.test(t)));
    return hits.size === 1 ? [...hits][0] : "";
  }));
  add("number", number, !!number && numberInMrz(all, number));

  if (birth) add("birthPlace", agreed(front.map((rows) => placeBefore(rows, birth))));
  const now = new Date(), past = (d) => new Date(+d.slice(6), d.slice(3, 5) - 1, +d.slice(0, 2)) <= now;
  if (birth && expiry) {
    add("issued", agreed(front.map((rows) => {
      const left = [...findDates(rows)].filter((d) => d !== birth && d !== expiry && past(d) && +d.slice(6) >= 2016);
      return left.length === 1 ? left[0] : "";
    })));
  }
  add("issuer", agreed(front.map((rows) => below(rows, /^(COMUNE|MUNICIPALITY)$/))));
  add("height", agreed(front.map((rows) => below(rows, /^(STATURA|HEIGHT)$/))).match(/^\d{2,3}$/)?.[0]);
  add("can", agreed(front.map((rows) => single(rows, /^\d{6}$/))));
  add("birthRecord", agreed(back.map((rows) => below(rows, /^ESTREMI$/))));
  add("address", agreed(back.map((rows) => below(rows, /^INDIRIZZO$/))));
  return { cf, values, check, complete: !!cf && EXPECTED.every((key) => values[key]) };
}
