// What the wallet can hold. Loyalty cards have a scannable code; the others are
// personal reminders made of two photos (front and back) plus a few values.
// `section` is the home tab; every section but the first is protected.
export const KINDS = {
  loyalty: { label: "Carta fedeltà", section: "Fedeltà", icon: "i-loyalty" },
  payment: {
    label: "Carta di credito o debito", section: "Pagamento", icon: "i-payment", color: "#2B2F36", ratio: 1.586,
    nameLabel: "Nome della carta", namePlaceholder: "Es. Visa di casa",
    number: "Numero carta", pin: "PIN", expiryHint: "MM/AA",
    hint: "Per prudenza copri il codice di sicurezza (CVV) sul retro prima di fotografare.",
  },
  id: {
    label: "Documento d'identità", section: "Documenti", icon: "i-id", color: "#3E63DD", ratio: 1.586,
    nameLabel: "Nome del documento", namePlaceholder: "Es. Carta d'identità",
    number: "Numero documento", pin: "PIN / PUK", expiryHint: "GG/MM/AAAA",
    hint: "Carta d'identità, patente, tessera sanitaria: una foto per lato.",
  },
  passport: {
    label: "Passaporto", section: "Documenti", icon: "i-passport", color: "#8D3B4A", ratio: 1.42,
    nameLabel: "Nome del documento", namePlaceholder: "Es. Passaporto",
    number: "Numero passaporto", pin: null, expiryHint: "GG/MM/AAAA",
    hint: "Fronte: la pagina con foto e dati. Retro: la copertina o la pagina che ti serve.",
  },
};

export const SECTIONS = ["Fedeltà", "Documenti", "Pagamento"];

export const SIDES = [["front", "Fronte"], ["back", "Retro"]];

// Cards saved before kinds existed are loyalty cards.
export const kindOf = (card) => (Object.hasOwn(KINDS, card.kind || "") ? card.kind : "loyalty");
export const isDoc = (card) => kindOf(card) !== "loyalty";
