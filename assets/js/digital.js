// The digital version of a document: a clean, readable card drawn from the
// saved values. Colors and layout recall the original, but there are no
// emblems or official wording, and every face says it is only a reminder.
import { KINDS, kindOf, getField, prettyField, network } from "./kinds.js";
import { renderCode } from "./codes.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const WIDE = ["birthPlace", "address", "issuer", "surname", "givenName", "cf", "categories", "phone"];
const PORTRAIT = '<svg class="d-person" viewBox="0 0 60 76" aria-hidden="true"><rect width="60" height="76" rx="5"/><circle cx="30" cy="28" r="12"/><path d="M8 72c1-17 10-25 22-25s21 8 22 25Z"/></svg>';
const CHIP = '<svg class="d-chip" viewBox="0 0 44 34" aria-hidden="true"><rect x="1" y="1" width="42" height="32" rx="6"/><path d="M1 12h13v10H1M43 12H30v10h13M14 1v32M30 1v32"/></svg>';

const item = (key, label, value) =>
  `<div class="d-item${WIDE.includes(key) ? " wide" : ""}"><small>${esc(label)}</small><b>${esc(value)}</b></div>`;

function items(card, side, skip = []) {
  const kind = kindOf(card), k = KINDS[kind];
  const list = k.fields.filter(([key, , s]) => s === side && !skip.includes(key)).map(([key, label]) => [key, label, prettyField(key, getField(card, key), kind)]);
  if (k.custom && side === "back") for (const c of card.custom || []) list.push(["", c.label, c.value]);
  return list.filter((f) => f[2]).map((f) => item(...f)).join("");
}

function paymentFace(card, side) {
  if (side === "back") return `<div class="d-stripe"></div><div class="d-grid">${items(card, side)}</div>`;
  const number = prettyField("number", card.number || "", "payment");
  return `${CHIP}<div class="d-big">${esc(number || "•••• •••• •••• ••••")}</div>
    <div class="d-foot"><div class="d-grid">${items(card, side, ["number"])}</div><i>${esc(network(card.number || ""))}</i></div>`;
}

function documentFace(card, side) {
  const kind = kindOf(card);
  if (side === "back") {
    const cf = getField(card, "cf");
    const code = kind === "health" && cf ? `<div class="d-code">${renderCode(cf, "code39").svg}</div>` : "";
    return `<div class="d-grid">${items(card, side)}</div>${code}`;
  }
  // The value people look for most is printed large.
  const main = kind === "health" ? "cf" : "number";
  const big = getField(card, main) ? `<div class="d-big">${esc(getField(card, main))}</div>` : "";
  return `${big}<div class="d-body">${kind === "id" || kind === "health" ? "" : PORTRAIT}<div class="d-grid">${items(card, side, [main])}</div></div>`;
}

export function digitalFace(card, side) {
  const kind = kindOf(card), el = document.createElement("div");
  el.className = `d-face d-${kind} d-${side}`;
  el.style.setProperty("--bg-c", card.color);
  el.style.setProperty("--fg-c", card.fg);
  const title = kind === "payment" || kind === "id" ? card.name || KINDS[kind].label : KINDS[kind].label;
  el.innerHTML = `<div class="d-head"><strong>${esc(title)}</strong><em>Promemoria</em></div>${(kind === "payment" ? paymentFace : documentFace)(card, side)}`;
  return el;
}
