// The digital version of a document: a clean, readable card drawn from the
// saved values. Colors and layout recall the original, but it is not a copy: no
// emblems, no official background, and a watermark over the data. Anyone can
// type anything here, so it must never pass for a real document.
import { KINDS, kindOf, getField, prettyField, network } from "./kinds.js";
import { renderCode } from "./codes.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const WIDE = ["birthPlace", "address", "issuer", "surname", "givenName", "cf", "categories", "phone"];
const PORTRAIT = '<svg class="d-person" viewBox="0 0 60 76" aria-hidden="true"><rect width="60" height="76" rx="5"/><circle cx="30" cy="28" r="12"/><path d="M8 72c1-17 10-25 22-25s21 8 22 25Z"/></svg>';
const CHIP = '<svg class="d-chip" viewBox="0 0 44 34" aria-hidden="true"><rect x="1" y="1" width="42" height="32" rx="6"/><path d="M1 12h13v10H1M43 12H30v10h13M14 1v32M30 1v32"/></svg>';

const num = (n) => (n ? `<i class="idx">${n}</i>` : "");
const item = (key, label, value, n) =>
  `<div class="d-item${WIDE.includes(key) ? " wide" : ""}"><small>${num(n)}${esc(label)}</small><b>${esc(value)}</b></div>`;

function items(card, side, skip = []) {
  const kind = kindOf(card), k = KINDS[kind];
  const list = k.fields.filter(([key, , s]) => s === side && !skip.includes(key)).map(([key, label, , opts]) => [key, label, prettyField(key, getField(card, key), kind), opts.n]);
  if (k.custom && side === "back") for (const c of card.custom || []) list.push(["", c.label, c.value]);
  return list.filter((f) => f[2]).map((f) => item(...f)).join("");
}

function paymentFace(card, side) {
  if (side === "back") return `<div class="d-stripe"></div><div class="d-grid">${items(card, side)}</div>`;
  const number = prettyField("number", card.number || "", "payment");
  return `${CHIP}<div class="d-big">${esc(number || "•••• •••• •••• ••••")}</div>
    <div class="d-foot"><div class="d-grid">${items(card, side, ["number"])}</div><i>${esc(network(card.number || ""))}</i></div>`;
}

// One value with its index and label, as in the kind definition.
function field(card, key, cls = "") {
  const kind = kindOf(card), value = getField(card, key);
  const [, label, , { n }] = KINDS[kind].fields.find(([k]) => k === key);
  return value ? `<div class="d-item ${cls}"><small>${num(n)}${esc(label)}</small><b>${esc(value)}</b></div>` : "";
}

function healthFace(card, side) {
  if (side === "back") {
    const cf = getField(card, "cf");
    return `${cf ? `<div class="d-code">${renderCode(cf, "code39").svg}</div>` : ""}
      <div class="d-pairs">${[["surname"], ["givenName"], ["birthDate", "cf"], ["institution"], ["number", "expiry"]]
        .map((row) => row.map((key) => field(card, key)).join("")).map((row) => row && `<div>${row}</div>`).join("")}</div>`;
  }
  const pair = (key, right) => {
    const value = getField(card, key), [, label, , { n }] = KINDS.health.fields.find(([k]) => k === key);
    return value ? `<small${right ? ' class="r"' : ""}>${num(n)}${esc(label)}</small><b class="${right ? "r" : ""}${key === "cf" ? " cf" : ""}">${esc(value)}</b>` : "";
  };
  return `<div class="d-lines">${[["cf", "sex"], ["surname"], ["givenName"], ["birthPlace"], ["birthProvince"], ["birthDate", "expiry"]]
    .map(([a, b]) => [pair(a), b ? pair(b, true) : ""]).filter((r) => r[0] || r[1]).map((r) => `<div>${r[0]}${r[1]}</div>`).join("")}</div>`;
}

// Like the original: only numbers before the values, the labels are in the list below.
function licenceFront(card) {
  const v = (key) => esc(getField(card, key));
  const lines = [["1", v("surname")], ["2", v("givenName")], ["3", [v("birthDate"), v("birthPlace")].filter(Boolean).join(" ")],
    ["4a", v("issued")], ["4b", v("expiry")], ["4c", v("issuer")], ["5", v("number")], ["9", v("categories")]];
  return `<div class="d-body">${PORTRAIT}<div class="d-list">${lines.filter((l) => l[1]).map(([n, text]) => `<div><i>${n}.</i><b${n === "5" ? ' class="big"' : ""}>${text}</b></div>`).join("")}</div></div>`;
}

function documentFace(card, side) {
  const kind = kindOf(card);
  if (kind === "health") return healthFace(card, side);
  if (kind === "licence" && side === "front") return licenceFront(card);
  if (side === "back") {
    return `<div class="d-grid">${items(card, side)}</div>`;
  }
  // The value people look for most is printed large.
  const main = "number";
  const [, label, , { n }] = KINDS[kind].fields.find(([key]) => key === main);
  const big = getField(card, main) ? `<div class="d-main"><small>${num(n)}${esc(label)}</small><div class="d-big">${esc(getField(card, main))}</div></div>` : "";
  return `${big}<div class="d-body">${kind === "id" ? "" : PORTRAIT}<div class="d-grid">${items(card, side, [main])}</div></div>`;
}

export function digitalFace(card, side) {
  const kind = kindOf(card), el = document.createElement("div");
  el.className = `d-face d-${kind} d-${side}`;
  el.style.setProperty("--bg-c", card.color);
  el.style.setProperty("--fg-c", card.fg);
  const title = kind === "payment" || kind === "id" ? card.name || KINDS[kind].label : KINDS[kind].label;
  el.innerHTML = `<div class="d-head"><strong>${esc(title)}</strong><em>Promemoria</em></div>${(kind === "payment" ? paymentFace : documentFace)(card, side)}${KINDS[kind].themed ? '<div class="d-mark" aria-hidden="true"></div>' : ""}`;
  return el;
}
