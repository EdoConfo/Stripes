// What the wallet can hold. Loyalty cards have a scannable code; the others are
// personal reminders: front and back photos plus the values to remember.
// `section` is the home tab; every section but the first is protected.
//
// Each field: [key, label, side, options]. `side` is where the digital version
// shows it (null: only in the list below the card). number, pin and expiry live
// on the card itself, the rest in card.fields.
const person = [
  ["surname", "Cognome", "front", { caps: true }],
  ["givenName", "Nome", "front", { caps: true }],
];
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
      ...person,
      ["birthPlace", "Luogo di nascita", "front", { caps: true }],
      ["birthDate", "Data di nascita", "front", DATE],
      ["sex", "Sesso", "front", { caps: true, max: 1 }],
      ["nationality", "Cittadinanza", "front", { caps: true }],
      ["issued", "Rilascio", "front", DATE],
      ["expiry", "Scadenza", "front", DATE],
      ["can", "CAN", "front", { numeric: true, hint: "6 cifre in basso a destra" }],
      ["cf", "Codice fiscale", "back", { caps: true, check: "cf" }],
      ["address", "Residenza", "back", { caps: true }],
      ["issuer", "Comune di rilascio", "back", { caps: true }],
      ["pin", "PIN / PUK", null, { secret: true }],
    ],
  },
  licence: {
    label: "Patente", section: "Documenti", icon: "i-id", color: "#F3CDD6", themed: true,
    fields: [
      ["surname", "1. Cognome", "front", { caps: true }],
      ["givenName", "2. Nome", "front", { caps: true }],
      ["birthDate", "3. Data di nascita", "front", DATE],
      ["birthPlace", "3. Luogo di nascita", "front", { caps: true }],
      ["issued", "4a. Rilascio", "front", DATE],
      ["expiry", "4b. Scadenza", "front", DATE],
      ["issuer", "4c. Rilasciata da", "front", { caps: true }],
      ["number", "5. Numero", "front", { caps: true }],
      ["categories", "9. Categorie", "back", { caps: true, hint: "Es. AM, B" }],
    ],
  },
  health: {
    label: "Tessera sanitaria", section: "Documenti", icon: "i-id", color: "#BFE0EE", themed: true,
    fields: [
      ["cf", "Codice fiscale", "front", { caps: true, check: "cf" }],
      ...person,
      ["birthPlace", "Luogo di nascita", "front", { caps: true }],
      ["birthDate", "Data di nascita", "front", DATE],
      ["sex", "Sesso", "front", { caps: true, max: 1 }],
      ["expiry", "Scadenza", "front", DATE],
      ["number", "Numero tessera", "back", { numeric: true, hint: "20 cifre sul retro" }],
      ["pin", "PIN / PUK", null, { secret: true }],
    ],
  },
  passport: {
    label: "Passaporto", section: "Documenti", icon: "i-passport", color: "#EBD9DC", themed: true,
    hint: "Fronte: la pagina con foto e dati. Retro: la copertina o la pagina che ti serve.",
    fields: [
      ["number", "Passaporto n.", "front", { caps: true, hint: "Es. YA0000000" }],
      ...person,
      ["nationality", "Cittadinanza", "front", { caps: true }],
      ["birthDate", "Data di nascita", "front", DATE],
      ["sex", "Sesso", "front", { caps: true, max: 1 }],
      ["birthPlace", "Luogo di nascita", "front", { caps: true }],
      ["issued", "Rilascio", "front", DATE],
      ["expiry", "Scadenza", "front", DATE],
      ["issuer", "Autorità", "back", { caps: true }],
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
