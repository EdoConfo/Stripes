// Turns the words found in a picture into values. Shared by the documents.
// A row is { y, h, words }, a word { text, raw, x0, x1, y, h, sure }.

// Printed on the documents: never part of a name.
const PRINTED = /^(TESSERA|SANITARIA|EUROPEA|ASSICURAZIONE|MALATTIA|REGIONE|REPUBBLICA|ITALIANA|CODICE|FISCALE|COGNOME|NOME|LUOGO|NASCITA|PROVINCIA|DATA|SCADENZA|SESSO|NUMERO|IDENTIFICAZIONE|IDENTIFICATIVO|PERSONALE|ISTITUZIONE|DELL'ISTITUZIONE|DELLA|MINISTERO|DELL'INTERNO|SALUTE|SSN.*|CARTA|SERVIZI|NAZIONALE|IDENTIT[AÀ].?|IDENTITY|CARD|COMUNE|MUNICIPALITY|SURNAME|NAME|PLACE|DATE|BIRTH|SEX|STATURA|HEIGHT|CITTADINANZA|NATIONALITY|EMISSIONE|ISSUING|EXPIRY|FIRMA|TITOLARE|HOLDER.*|SIGNATURE|FISCAL|CODE|ESTREMI|ATTO|INDIRIZZO|RESIDENZA|RESIDENCE|GENITORI|PARENTS.*)$/;
export const isPrinted = (word) => PRINTED.test(word);

export function toRows(words) {
  const rows = [];
  for (const w of [...words].sort((a, b) => a.y - b.y)) {
    const row = rows.find((r) => Math.abs(r.y - w.y) < Math.max(r.h, w.h) * 0.5);
    if (row) row.words.push(w);
    else rows.push({ y: w.y, h: w.h, words: [w] });
  }
  for (const r of rows) r.words.sort((a, b) => a.x0 - b.x0);
  return rows;
}

// The three letters a surname or a name gives to the codice fiscale.
export function cfLetters(text, given) {
  const t = text.normalize("NFD").replace(/[^A-Z]/g, "");
  let cons = t.replace(/[AEIOU]/g, "");
  if (given && cons.length > 3) cons = cons[0] + cons[2] + cons[3];
  return (cons + t.replace(/[^AEIOU]/g, "") + "XXX").slice(0, 3);
}

// Longest group of close words giving those letters.
export function findName(rows, letters, given) {
  let best = "";
  for (const { words } of rows) for (let i = 0; i < words.length; i++) {
    let text = "";
    for (let j = i; j < Math.min(words.length, i + 5); j++) {
      const w = words[j];
      if (!/^[A-ZÀ-Ý][A-ZÀ-Ý'-]*$/.test(w.text) || PRINTED.test(w.text)) break;
      if (j > i && w.x0 - words[j - 1].x1 > w.h * 1.6) break;
      text += (text ? " " : "") + w.text;
      if (text.length > Math.max(1, best.length) && cfLetters(text, given) === letters) best = text;
    }
  }
  return best;
}

export function findDates(rows) {
  const out = new Set();
  for (const { words } of rows) {
    for (const [, d, m, y] of words.map((w) => w.text).join(" ").matchAll(/(?<!\d)(\d{2}) ?[/.-] ?(\d{2}) ?[/.-] ?(\d{4})(?!\d)/g)) {
      const t = new Date(Date.UTC(+y, m - 1, +d));
      if (t.getUTCMonth() === m - 1 && t.getUTCDate() === +d) out.add(`${d}/${m}/${y}`);
    }
  }
  return out;
}

// Value read the same way at least twice, and more often than any other.
export function agreed(values) {
  const votes = new Map();
  for (const v of values) if (v) votes.set(v, (votes.get(v) || 0) + 1);
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1]);
  return first && first[1] >= 2 && (!second || second[1] < first[1]) ? first[0] : "";
}
