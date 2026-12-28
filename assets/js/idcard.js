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

// The labels are tiny and often unreadable, while the values are not. So each
// value is looked for below its label first, then by where it is and what it
// looks like.

const STREET = /^(VIA|VIALE|V\.LE|PIAZZA|PIAZZALE|P\.ZZA|CORSO|C\.SO|LARGO|STRADA|VICOLO|CONTRADA|C\.DA|LOCALIT.*|LOC\.|FRAZIONE|FRAZ\.|BORGO|CALLE|SALITA|TRAVERSA|LUNGO\w*)$/;

// Runs of close words: { text, words, x0, x1, y, h, sure }.
function groupsOf(rows) {
  const out = [];
  for (const { words } of rows) {
    let run = [];
    const close = () => {
      if (run.length) out.push({ text: run.map((w) => w.raw).join(" "), words: run, x0: run[0].x0, x1: run[run.length - 1].x1, y: run[0].y, h: Math.max(...run.map((w) => w.h)), sure: Math.min(...run.map((w) => w.sure)) });
      run = [];
    };
    for (const w of words) {
      if (run.length && w.x0 - run[run.length - 1].x1 > Math.max(w.h, run[run.length - 1].h) * 1.8) close();
      if (STREET.test(w.raw) && /\d/.test(run.map((r) => r.raw).join(""))) close(); // an address starts here
      run.push(w);
    }
    close();
  }
  return out;
}
const isLabel = (g) => g.words.filter((w) => isPrinted(w.text)).length > g.words.length / 3;

// The group right below the one holding a label word.
function below(groups, label) {
  const at = groups.find((g) => g.words.some((w) => label.test(w.text)));
  if (!at) return "";
  const next = groups.filter((g) => g.y > at.y + at.h * 0.8 && g.y < at.y + at.h * 5.5 && Math.abs(g.x0 - at.x0) < at.h * 5)
    .sort((a, b) => a.y - b.y)[0];
  return next && next.sure > 50 && !isLabel(next) ? next.text : "";
}

const DATE = /(\d{2}) ?[./-] ?(\d{2}) ?[./-] ?(\d{4})/;
const rowOf = (groups, date) => groups.find((g) => { const m = g.text.match(DATE); return m && `${m[1]}/${m[2]}/${m[3]}` === date; });

// One spelling for the same place, so that readings can be compared: "ROMA (RM)".
function tidyPlace(text) {
  const t = text.replace(DATE, "").replace(/[^A-ZÀ-Ý'() -]/g, "").replace(/\s+/g, " ").trim();
  const m = t.match(/^(.{2,}?) ?\(? ?([A-Z]{2}) ?\)?$/);
  if (/\([A-Z]?\)?$/.test(t)) return ""; // half of the province is missing
  if (m && /[()]/.test(t)) return `${m[1].replace(/[()]/g, "").trim()} (${m[2]})`;
  return t.replace(/^[^A-ZÀ-Ý]+/, "");
}

// "ROMA (RM) 01.01.1980": what comes before the birth date.
function findBirthPlace(groups, birth, expiry) {
  const at = rowOf(groups, birth);
  if (at) {
    const before = at.text.slice(0, at.text.search(DATE)).trim();
    const left = groups.filter((g) => g !== at && Math.abs(g.y - at.y) < at.h * 0.7 && g.x1 <= at.x0 && !isLabel(g)).sort((a, b) => b.x1 - a.x1)[0];
    const place = tidyPlace(before || (left ? left.text : ""));
    if (place.length > 1) return place;
  }
  const end = rowOf(groups, expiry);
  const withProvince = groups.find((g) => /[A-Z]{2,} ?\([A-Z]{2}\)?/.test(g.text) && !isLabel(g) && (!end || g.y < end.y));
  return tidyPlace(withProvince ? withProvince.text : below(groups, /^(LUOGO|PLACE)$/));
}

// A number between the line of the birth date and the one of the expiry date.
function findHeight(groups, birth, expiry) {
  const from = rowOf(groups, birth), to = rowOf(groups, expiry);
  const hits = new Set(groups.filter((g) => (!from || g.y > from.y + from.h * 0.7) && (!to || g.y < to.y - to.h * 0.7))
    .flatMap((g) => g.words.map((w) => w.text.replace(/^1[.,](\d\d)$/, "1$1"))).filter((t) => /^(1\d\d|2[0-2]\d)$/.test(t)));
  if ((from || to) && hits.size === 1) return [...hits][0];
  return (below(groups, /^(STATURA|HEIGHT)$/).match(/^\d{2,3}$/) || [""])[0];
}

// The birth record is a free string ("123 P1 SA 1980", "N.123 P.1 S.A - 1980")
// that nothing else repeats, so its line is also read again on its own.
const bare = (t) => t.replace(/[^A-Z0-9]/g, "");

function tidyRecord(text, birth) {
  const t = text.toUpperCase().replace(/[^A-Z0-9./() -]/g, " ").replace(/\s+/g, " ").replace(/^[^A-Z0-9(]+|[^A-Z0-9)]+$/g, "")
    .replace(/^[0-9OQDILZSGB]+(?= )/, (n) => (/\d/.test(n) ? digits(n) : n))
    .replace(/[0-9OQDILZSGB]{4}$/, (n) => (/^(19|20)\d\d$/.test(digits(n)) ? digits(n) : n))
    .replace(/(^| )([A-Z])([0OQD]{2})(?= |$)/g, (_, a, l) => `${a}${l}00`) // "A00", often read "ADO"
    .replace(/^(.*\/.*[A-Z])[JIL](?=(19|20)\d\d$)/, "$1/"); // "1/A/1980", read "1/AJ1980"
  const size = bare(t).length;
  return size > 4 && size < 26 && /\d/.test(t) && !t.split(" ").some(isPrinted) && !(birth && t.match(DATE)) && !/^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]/.test(bare(t)) ? t : "";
}

// Where that line is: { x0, x1, y0, y1 } in the pixels of the reading, or null.
export function birthRecordArea(rows, width) {
  const words = rows.flatMap((r) => r.words);
  const label = words.find((w) => /^(E?STREMI?|ATTO)$/.test(w.text));
  const code = words.find((w) => /^[A-Z]{6}[A-Z0-9]{10}$/.test(w.text));
  const inLine = (y, h, from) => {
    // Up to the address, if that is on the same line.
    const next = words.filter((w) => w.x0 > from + h && Math.abs(w.y - y) < h * 0.7 && STREET.test(w.raw)).sort((a, b) => a.x0 - b.x0)[0];
    return { x0: Math.max(0, from), x1: next ? next.x0 - h * 0.4 : width * 0.985, y0: y - h * 0.95, y1: y + h * 0.95 };
  };
  if (label) {
    // "ATTO" is the second word of the label.
    const from = label.x0 - label.h * (label.text === "ATTO" ? 7 : 1.2);
    const value = words.filter((w) => w.y > label.y + label.h * 0.8 && w.y < label.y + label.h * 5.5 && w.x0 > from && w.x0 < from + width * 0.35 && !isPrinted(w.text) && /\d/.test(w.text))
      .sort((a, b) => a.y - b.y)[0];
    if (value) return inLine(value.y, Math.max(value.h, label.h), from);
    if (code && code.y > label.y && code.y < label.y + label.h * 5.5) return inLine(code.y, code.h, from);
    return { x0: Math.max(0, from), x1: width * 0.985, y0: label.y + label.h * 0.7, y1: label.y + label.h * 4 };
  }
  // On the right of the printed codice fiscale.
  const right = code && words.filter((w) => w.x0 > code.x1 + code.h && Math.abs(w.y - code.y) < code.h * 1.2 && /\d/.test(w.text));
  if (right && right.length) return inLine(code.y, code.h, code.x1 + code.h * 0.8);
  // Or the only line with a year in it.
  const years = words.filter((w) => /(^|\D)(19|20)\d\d$/.test(w.text) && !/[<]/.test(w.raw) && !DATE.test(w.text));
  if (years.length !== 1) return null;
  const [year] = years, line = words.filter((w) => Math.abs(w.y - year.y) < year.h * 0.7 && w.x0 <= year.x0 && !STREET.test(w.raw));
  const area = inLine(year.y, year.h, Math.min(...line.map((w) => w.x0)) - year.h * 0.8);
  return { ...area, x1: Math.min(area.x1, year.x1 + year.h * 0.8) };
}

function recordInWords(groups, birth) {
  const text = tidyRecord(below(groups, /^(E?STREMI?|ATTO)$/), birth);
  if (text) return text;
  const year = birth && birth.slice(6);
  const hits = year ? groups.filter((g) => g.sure > 45 && !g.text.includes("<") && !STREET.test(g.words[0].raw)).map((g) => tidyRecord(g.text, birth)).filter((t) => new RegExp(`(^|\\D)${year}$`).test(t)) : [];
  return hits.length === 1 ? hits[0] : "";
}

// Letters and digits must agree; dots, dashes and spaces are taken from the
// most common way that same string was read.
function findBirthRecord(groups, lines, birth) {
  const reads = [...groups.map((g) => recordInWords(g, birth)), ...lines.map((l) => tidyRecord(l, birth))].filter(Boolean);
  const best = agreed(reads.map(bare));
  if (!best) return "";
  const same = reads.filter((t) => bare(t) === best);
  return same.sort((a, b) => same.filter((t) => t === b).length - same.filter((t) => t === a).length)[0];
}

// Without its label: the line right above the surname.
function findIssuer(groups, surname) {
  const named = below(groups, /^(COMUNE|MUNICIPALITY)$/);
  const at = !named && surname && groups.find((g) => g.text === surname);
  const above = at && groups.filter((g) => g.y < at.y - at.h && g.y > at.y - at.h * 6 && Math.abs(g.x0 - at.x0) < at.h && g.h > at.h * 0.75 && !isLabel(g)).sort((a, b) => b.y - a.y)[0];
  return named || (above && above.sure > 60 && /^[A-ZÀ-Ý' ]{2,}$/.test(above.text) ? above.text : "");
}

function findAddress(groups) {
  const street = groups.filter((g) => g.words.length > 1 && STREET.test(g.words[0].raw));
  if (street.length === 1 && street[0].sure > 50) return street[0].text;
  return below(groups, /^(INDIRIZZO|RESIDENZA|RESIDENCE)$/);
}

const single = (rows, re) => {
  const hits = new Set(rows.flatMap((r) => r.words.map((w) => w.text).filter((t) => re.test(t))));
  return hits.size === 1 ? [...hits][0] : "";
};

const EXPECTED = ["number", "issuer", "surname", "givenName", "birthPlace", "birthDate", "sex", "height", "nationality", "issued", "expiry", "can", "birthRecord", "address"];

// `reads`: { front, back, mrz, record }, one entry per reading. See extract() in ocr.js.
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
  const numbers = front.map((rows) => new Set(rows.flatMap((r) => r.words.map((w) => w.text)).filter((t) => /^C[A-Z][A-Z0-9]{5}[A-Z]{2}$/.test(t))
    .map((t) => t.slice(0, 2) + digits(t.slice(2, 7)) + t.slice(7)).filter((t) => /^..\d{5}..$/.test(t))));
  const confirmed = [...new Set(numbers.flatMap((n) => [...n]))].filter((n) => numberInMrz(all, n));
  if (confirmed.length === 1) add("number", confirmed[0], true);
  else add("number", agreed(numbers.map((n) => (n.size === 1 ? [...n][0] : ""))));

  const frontGroups = front.map(groupsOf), backGroups = back.map(groupsOf);
  add("birthPlace", agreed(frontGroups.map((g) => findBirthPlace(g, birth, expiry))));
  const now = new Date(), past = (d) => new Date(+d.slice(6), d.slice(3, 5) - 1, +d.slice(0, 2)) <= now;
  if (birth && expiry) {
    add("issued", agreed(front.map((rows) => {
      const left = [...findDates(rows)].filter((d) => d !== birth && d !== expiry && past(d) && +d.slice(6) >= 2016);
      return left.length === 1 ? left[0] : "";
    })));
  }
  add("issuer", agreed(frontGroups.map((g) => findIssuer(g, values.surname))));
  add("height", agreed(frontGroups.map((g) => findHeight(g, birth, expiry))));
  add("can", agreed(front.map((rows) => single(rows, /^\d{6}$/))));
  add("birthRecord", findBirthRecord(backGroups, reads.record || [], birth));
  add("address", agreed(backGroups.map(findAddress)));
  return { cf, values, check, complete: !!cf && EXPECTED.every((key) => values[key]) };
}
