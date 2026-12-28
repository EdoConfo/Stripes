// What the wallet can hold. Loyalty cards have a scannable code; the others are
// personal reminders: front and back photos plus the values to remember.
// `section` is the home tab; every section but the first is protected.
//
// Each field: [key, label, side, options]. `side` is where the digital version
// shows it (null: only in the list below the card). number, pin and expiry live
// on the card itself, the rest in card.fields.
//
// `n` is the index of the field on the document, and fields follow that order:
// - licence: numbers printed on it (directive 2006/126/EC, annex I)
// - passport: numbers printed on pages 2 and 3
// - health card: 3-9 are printed on the back; what is only on the front has none
//   (decree of 14 March 2022, annex A)
// - identity card: labels only, so no index, just the same order
const DATE = { hint: "GG/MM/AAAA", numeric: true };

export const KINDS = {
  loyalty: { label: "Carta fedeltà", section: "Fedeltà", icon: "i-loyalty" },
  payment: {
    label: "Carta di credito o debito", short: "Carta di pagamento", section: "Pagamento", icon: "i-payment", color: "#2B2F36",
    namePlaceholder: "Es. Visa di casa",
    hint: "Per prudenza copri il codice di sicurezza (CVV) prima di fotografare.",
    fields: [
      ["number", "Numero carta", "front", { numeric: true, check: "luhn" }],
      ["expiry", "Scadenza", "front", { hint: "MM/AA", numeric: true }],
      ["holder", "Intestatario", "front", { caps: true }],
      ["pin", "PIN", null, { secret: true, numeric: true }],
      ["phone", "Numero blocco carta", "back", { hint: "Da chiamare se la perdi" }],
    ],
  },
  cie: {
    label: "Carta d'identità", section: "Documenti", icon: "i-id", color: "#CFE3EA", themed: true,
    fields: [
      ["number", "Numero", "front", { caps: true, hint: "Es. CA00000AA" }],
      ["issuer", "Comune di rilascio", "front", { caps: true }],
      ["surname", "Cognome", "front", { caps: true }],
      ["givenName", "Nome", "front", { caps: true }],
      ["birthPlace", "Luogo di nascita", "front", { caps: true }],
      ["birthDate", "Data di nascita", "front", DATE],
      ["sex", "Sesso", "front", { caps: true, max: 1 }],
      ["height", "Statura", "front", { numeric: true, hint: "In cm" }],
      ["nationality", "Cittadinanza", "front", { caps: true }],
      ["issued", "Emissione", "front", DATE],
      ["expiry", "Scadenza", "front", DATE],
      ["can", "CAN", "front", { numeric: true, hint: "6 cifre in basso a destra" }],
      ["cf", "Codice fiscale", "back", { caps: true, check: "cf" }],
      ["birthRecord", "Estremi atto di nascita", "back", { caps: true }],
      ["address", "Residenza", "back", { caps: true }],
      ["pin", "PIN / PUK", null, { secret: true }],
    ],
  },
  licence: {
    label: "Patente", section: "Documenti", icon: "i-id", color: "#F3CDD6", themed: true,
    fields: [
      ["surname", "Cognome", "front", { n: "1", caps: true }],
      ["givenName", "Nome", "front", { n: "2", caps: true }],
      ["birthDate", "Data di nascita", "front", { n: "3", ...DATE }],
      ["birthPlace", "Luogo di nascita", "front", { n: "3", caps: true }],
      ["issued", "Rilascio", "front", { n: "4a", ...DATE }],
      ["expiry", "Scadenza", "front", { n: "4b", ...DATE }],
      ["issuer", "Rilasciata da", "front", { n: "4c", caps: true }],
      ["number", "Numero patente", "front", { n: "5", caps: true }],
      ["categories", "Categorie", "back", { n: "9", caps: true, hint: "Es. AM, B" }],
      ["codes", "Codici e limitazioni", "back", { n: "12", caps: true, hint: "Es. 01" }],
    ],
  },
  health: {
    label: "Tessera sanitaria", section: "Documenti", icon: "i-id", color: "#BFE0EE", themed: true,
    fields: [
      ["surname", "Cognome", "front", { n: "3", caps: true }],
      ["givenName", "Nome", "front", { n: "4", caps: true }],
      ["birthDate", "Data di nascita", "front", { n: "5", ...DATE }],
      ["cf", "Codice fiscale", "front", { n: "6", caps: true, check: "cf" }],
      ["institution", "Istituzione", "back", { n: "7", caps: true, hint: "Es. 500001 - SSN-MIN SALUTE" }],
      ["number", "Numero tessera", "back", { n: "8", numeric: true, hint: "20 cifre sul retro" }],
      ["expiry", "Scadenza", "back", { n: "9", ...DATE }],
      ["birthPlace", "Luogo di nascita", "front", { caps: true }],
      ["birthProvince", "Provincia", "front", { caps: true, max: 2 }],
      ["sex", "Sesso", "front", { caps: true, max: 1 }],
      ["pin", "PIN / PUK", null, { secret: true }],
    ],
  },
  passport: {
    label: "Passaporto", section: "Documenti", icon: "i-passport", color: "#EBD9DC", themed: true,
    hint: "Fronte: la pagina con foto e dati. Retro: la pagina 3, con residenza e statura.",
    fields: [
      ["number", "Passaporto n.", "front", { caps: true, hint: "Es. YA0000000" }],
      ["surname", "Cognome", "front", { n: "1", caps: true }],
      ["givenName", "Nome", "front", { n: "2", caps: true }],
      ["nationality", "Cittadinanza", "front", { n: "3", caps: true }],
      ["birthDate", "Data di nascita", "front", { n: "4", ...DATE }],
      ["sex", "Sesso", "front", { n: "5", caps: true, max: 1 }],
      ["birthPlace", "Luogo di nascita", "front", { n: "6", caps: true }],
      ["issued", "Rilascio", "front", { n: "7", ...DATE }],
      ["expiry", "Scadenza", "front", { n: "8", ...DATE }],
      ["issuer", "Autorità", "front", { n: "9", caps: true }],
      ["address", "Residenza", "back", { n: "11", caps: true }],
      ["height", "Statura", "back", { n: "12", numeric: true, hint: "In cm" }],
      ["eyes", "Colore degli occhi", "back", { n: "13", caps: true }],
      ["cf", "Codice fiscale", "back", { caps: true, check: "cf" }],
    ],
  },
  // Fallback for anything not recognized; also what "id" meant before the others existed.
  id: {
    label: "Altro documento", section: "Documenti", icon: "i-id", color: "#3E63DD", custom: true,
    namePlaceholder: "Es. Tessera palestra",
    fields: [
      ["number", "Numero", "front", {}],
      ["expiry", "Scadenza", "front", DATE],
      ["holder", "Intestatario", "front", {}],
      ["pin", "PIN / PUK", null, { secret: true }],
    ],
  },
};

export const SECTIONS = ["Fedeltà", "Documenti", "Pagamento"];
export const DEFAULT_KIND = { "Documenti": "id", "Pagamento": "payment" };

export const SIDES = [["front", "Fronte"], ["back", "Retro"]];

// Cards saved before kinds existed are loyalty cards.
export const kindOf = (card) => (Object.hasOwn(KINDS, card.kind || "") ? card.kind : "loyalty");
export const isDoc = (card) => kindOf(card) !== "loyalty";

/* ---------- Field values ---------- */

const OWN = ["number", "pin", "expiry"];
export const getField = (card, key) => (OWN.includes(key) ? card[key] : (card.fields || {})[key]) || "";
export function setField(card, key, value) {
  if (OWN.includes(key)) card[key] = value;
  else card.fields = { ...card.fields, [key]: value };
}

/* ---------- Checks ---------- */

export function luhnValid(value) {
  const d = value.replace(/\D/g, "");
  if (d.length < 12 || d.length > 19) return false;
  const sum = [...d].reverse().reduce((s, c, i) => s + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][c] : +c), 0);
  return sum % 10 === 0;
}

// Digits may be replaced by letters when two people would share the same code.
const cfNumber = (s) => Number([...s].map((c) => (/\d/.test(c) ? c : "LMNPQRSTUV".indexOf(c))).join(""));
const CF_SHAPE = /^[A-Z]{6}[\dLMNP-V]{2}[ABCDEHLMPRST][\dLMNP-V]{2}[A-Z][\dLMNP-V]{3}[A-Z]$/;
const CF_ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
export function cfValid(value) {
  const v = value.toUpperCase().replace(/\s/g, "");
  if (!CF_SHAPE.test(v)) return false;
  const rank = (c) => (/\d/.test(c) ? +c : c.charCodeAt(0) - 65);
  const sum = [...v.slice(0, 15)].reduce((s, c, i) => s + (i % 2 ? rank(c) : CF_ODD[rank(c)]), 0);
  if (v.charCodeAt(15) - 65 !== sum % 26) return false;
  const day = cfNumber(v.slice(9, 11)) % 40; // women: day + 40
  return day >= 1 && day <= 31 && cfNumber(v.slice(9, 11)) <= 71;
}

// Birth date and sex are written inside the codice fiscale.
export function cfDetails(value) {
  const v = value.toUpperCase().replace(/\s/g, "");
  if (!cfValid(v)) return null;
  const day = cfNumber(v.slice(9, 11)), yy = cfNumber(v.slice(6, 8)), month = "ABCDEHLMPRST".indexOf(v[8]) + 1;
  const year = yy + (yy > new Date().getFullYear() % 100 ? 1900 : 2000);
  const two = (n) => String(n).padStart(2, "0");
  return { sex: day > 40 ? "F" : "M", birthDate: `${two(day > 40 ? day - 40 : day)}/${two(month)}/${year}` };
}

// null when there is nothing to check.
export function checkField(opts, value) {
  if (!value || !opts.check) return null;
  return opts.check === "cf" ? cfValid(value) : luhnValid(value);
}

export function prettyField(key, value, kind) {
  return kind === "payment" && key === "number" ? value.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ") : value;
}

export function network(number) {
  const n = number.replace(/\D/g, "");
  if (/^4/.test(n)) return "VISA";
  if (/^(5[1-5]|2[2-7])/.test(n)) return "Mastercard";
  if (/^3[47]/.test(n)) return "American Express";
  if (/^(5[06-9]|6)/.test(n)) return "Maestro";
  return "";
}
