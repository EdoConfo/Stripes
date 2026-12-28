import { PALETTE, brandById, searchBrands, exactBrand, colorForName, textOn } from "./brands.js";
import { FORMATS, formatById, guessFormat, renderCode, CameraScanner, scanImage, loadImage, photoToDataURL, captureFrame, dominantColor } from "./codes.js";
import { allCards, putCard, putCards, deleteCard, deleteCards, newId, requestPersistence, settings } from "./store.js";
import { KINDS, SECTIONS, SIDES, kindOf, isDoc } from "./kinds.js";
import * as vault from "./vault.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let cards = [];
let query = "";
let section = SECTIONS[0];
const opened = new Map(); // decrypted items, only while a protected section is open
let sortMode = settings.get("sort", "recent");

/* ---------- Toast ---------- */

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

/* ---------- Overlays, wired to history so the back gesture closes them ---------- */

const stack = [];

function openOverlay(el, onClose) {
  el.hidden = false;
  stack.push({ el, onClose });
  document.body.classList.add("locked");
  history.pushState({ depth: stack.length }, "");
}

let popWaiters = [];
// Resolves once the top overlay has actually closed.
const closeTop = () => new Promise((resolve) => {
  if (!stack.length) return resolve();
  popWaiters.push(resolve);
  history.back();
});
const closeAll = () => new Promise((resolve) => {
  if (!stack.length) return resolve();
  popWaiters.push(resolve);
  history.go(-stack.length);
});
const isTop = (el) => stack.length > 0 && stack[stack.length - 1].el === el;

window.addEventListener("popstate", (e) => {
  const depth = (e.state && e.state.depth) || 0;
  while (stack.length > depth) {
    const { el, onClose } = stack.pop();
    el.hidden = true;
    if (onClose) onClose();
  }
  if (!stack.length) document.body.classList.remove("locked");
  const waiters = popWaiters;
  popWaiters = [];
  waiters.forEach((fn) => fn());
});

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) closeTop();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && stack.length) closeTop();
});

// `onOk` runs inside the tap itself (WebAuthn needs that); its result is returned.
function confirmDialog({ title, text, ok = "Elimina", cancel = "Annulla", danger = true, onOk }) {
  return new Promise((resolve) => {
    let result = false;
    $("dialogTitle").textContent = title;
    $("dialogText").textContent = text;
    const okBtn = $("dialogOk");
    okBtn.textContent = ok;
    okBtn.className = "btn " + (danger ? "danger" : "primary");
    okBtn.hidden = !ok;
    $("dialogCancel").textContent = cancel;
    $("dialog").querySelector(".dialog").classList.toggle("info", !ok);
    okBtn.onclick = () => { result = onOk ? onOk() : true; closeTop(); };
    openOverlay($("dialog"), () => resolve(result));
  });
}

/* ---------- Protected sections: unlock with biometrics or password ---------- */

const MIN_PASSWORD = 8;
let passSubmit = null;

// Resolves with what `check(password)` returns, "forgot", or null if dismissed.
function askPassword({ title, text, create = false, forgot = false, check }) {
  return new Promise((resolve) => {
    let result = null;
    const input = $("passInput"), again = $("passInput2"), error = $("passError");
    $("passTitle").textContent = title;
    $("passText").textContent = text;
    input.value = again.value = error.textContent = "";
    input.autocomplete = create ? "new-password" : "current-password";
    again.hidden = !create;
    $("passForgot").hidden = !forgot;
    $("passForgot").onclick = () => { result = "forgot"; closeTop(); };
    passSubmit = async () => {
      const value = input.value;
      if (create && value.length < MIN_PASSWORD) { error.textContent = `Servono almeno ${MIN_PASSWORD} caratteri.`; return; }
      if (create && value !== again.value) { error.textContent = "Le due password non coincidono."; return; }
      $("passOk").disabled = true;
      error.textContent = "";
      try {
        const r = await check(value);
        if (!isTop($("pass"))) return;
        result = r;
        closeTop();
      } catch (_) {
        error.textContent = create ? "Operazione non riuscita. Riprova." : "Password errata.";
        input.select();
      } finally {
        $("passOk").disabled = false;
      }
    };
    openOverlay($("pass"), () => { input.value = again.value = ""; passSubmit = null; resolve(result); });
    input.focus();
  });
}
$("passForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (passSubmit && !$("passOk").disabled) passSubmit();
});

async function unlockVault() {
  if (vault.isUnlocked()) return true;
  if (vault.hasBiometrics()) {
    try {
      await vault.unlockWithBiometrics();
      return true;
    } catch (_) { /* cancelled or unavailable: the password always works */ }
  }
  const r = await askPassword({
    title: "Sblocca", text: "Inserisci la password delle sezioni protette.", forgot: true,
    check: async (pw) => { await vault.unlockWithPassword(pw); return true; },
  });
  if (r === "forgot") await resetVault();
  return r === true;
}

async function resetVault() {
  const locked = cards.filter((c) => c.locked);
  const ok = await confirmDialog({
    title: "Eliminare i dati protetti?",
    text: `La password non è recuperabile. Per ripartire vanno eliminati tutti i documenti e le carte di pagamento (${locked.length}): operazione definitiva.`,
  });
  if (!ok) return;
  await deleteCards(locked.map((c) => c.id));
  await vault.destroy();
  opened.clear();
  cards = cards.filter((c) => !c.locked);
  renderHome();
  toast("Dati protetti eliminati");
}

let enrolling = false;
async function offerBiometrics() {
  enrolling = true;
  try { await enrollBiometrics(); } finally { enrolling = false; }
}

async function enrollBiometrics() {
  if (!(await vault.biometricsSupported())) {
    await confirmDialog({ title: "Biometria non disponibile", text: "Questo dispositivo o browser non permette di cifrare i dati con la biometria. Userai la password.", ok: "", cancel: "Ok" });
    return;
  }
  const r = await confirmDialog({
    title: "Attiva lo sblocco biometrico", text: "Aprirai Documenti e Pagamento con volto o impronta. La password resta come riserva.",
    ok: "Attiva", cancel: "Non ora", danger: false,
    onOk: () => vault.registerBiometrics().then((reg) => ({ reg }), (err) => ({ err })),
  });
  if (!r) return;
  let done = false;
  if (r.reg && r.reg.prf) {
    done = await vault.enableBiometrics(r.reg).then(() => true, () => false);
  } else if (r.reg) {
    done = await confirmDialog({
      title: "Ultima conferma", text: "Verifica ancora una volta volto o impronta per completare.",
      ok: "Conferma", danger: false,
      onOk: () => vault.enableBiometrics(r.reg).then(() => true, () => false),
    });
  }
  toast(done ? "Sblocco biometrico attivo" : "Biometria non attivata: userai la password");
}

// Unlocks the vault, creating it the first time. False means the user gave up.
async function ensureVault() {
  if (!vault.available()) { toast("Protezione disponibile solo in HTTPS"); return false; }
  if (vault.exists()) return unlockVault();
  const ok = await askPassword({
    title: "Crea una password",
    text: "Protegge Documenti e Pagamento e serve se la biometria non funziona o cambi telefono. Non è recuperabile: conservala bene.",
    create: true,
    check: async (pw) => { await vault.create(pw); return true; },
  });
  if (ok !== true) return false;
  await offerBiometrics();
  return true;
}

const isProtected = (s) => s !== SECTIONS[0];

function lockSections() {
  vault.lock();
  opened.clear();
}
// For actions that unlocked the vault while no protected section is open.
const relockIfOutside = () => { if (!isProtected(section)) lockSections(); };

async function openProtectedItems() {
  opened.clear();
  let failed = 0;
  for (const record of cards.filter((c) => c.locked)) {
    try {
      opened.set(record.id, await vault.unseal(record));
    } catch (_) { failed++; }
  }
  if (failed) toast(`Impossibile aprire ${failed} ${failed === 1 ? "elemento" : "elementi"}`);
}

// One unlock covers both protected sections, until going back to the first one
// or leaving the app.
let switching = false;
async function goToSection(next) {
  if (switching || next === section) return;
  switching = true;
  try {
    if (!isProtected(next)) lockSections();
    else if (vault.exists() && !vault.isUnlocked()) {
      if (!(await unlockVault())) return;
      await openProtectedItems();
    }
    section = next;
    query = $("searchInput").value = "";
    $("searchBar").hidden = true;
  } finally {
    switching = false;
    renderHome();
  }
}

// Leaving the app hides protected content and locks it again. An edit in
// progress survives a short trip outside, e.g. to the photo picker.
const EDIT_GRACE = 3 * 60 * 1000;
let hiddenAt = 0;
document.addEventListener("visibilitychange", async () => {
  const sensitive = vault.isUnlocked() || (draft && isDoc(draft));
  if (document.visibilityState === "hidden") {
    hiddenAt = Date.now();
    if (sensitive) $("veil").hidden = false;
    return;
  }
  const keepEdit = draft && (!editingId || Date.now() - hiddenAt < EDIT_GRACE);
  if (sensitive && !keepEdit && !saving && !enrolling) {
    await closeAll();
    lockSections();
    section = SECTIONS[0];
    renderHome();
  }
  $("veil").hidden = true;
});

/* ---------- Card face ---------- */

function initials(name) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

function maskedNumber(n) {
  const v = String(n || "").replace(/\s+/g, "");
  if (!v) return "";
  return v.length > 6 ? "•••• " + v.slice(-4) : v;
}

function faceHTML(card) {
  const f = formatById(card.format);
  const kind = KINDS[kindOf(card)];
  const doc = isDoc(card);
  const text = card.note || (doc && !card.number ? kind.label : maskedNumber(card.number));
  const plain = card.note || (doc && !card.number);
  const icon = doc ? kind.icon : "";
  return `
    <span class="mono" aria-hidden="true">${esc(initials(card.name || "?"))}</span>
    <div class="name">${esc(card.name || (doc ? kind.label : "Nuova carta"))}</div>
    <div class="sub">
      <span class="${plain ? "note-tag" : "digits"}">${esc(text)}</span>
      ${icon ? `<svg class="kind-icon" aria-hidden="true"><use href="#${icon}"/></svg>` : card.number ? `<span class="fmt-badge${f.square ? " qr" : ""}" aria-hidden="true"></span>` : ""}
    </div>`;
}

function paintFace(el, card) {
  el.style.setProperty("--bg-c", card.color);
  el.style.setProperty("--fg-c", card.fg || textOn(card.color));
  el.classList.toggle("has-photo", !!card.photo);
  if (card.photo) el.style.setProperty("--photo", `url("${card.photo}")`);
  else el.style.removeProperty("--photo");
  el.innerHTML = faceHTML(card);
}

/* ---------- Home ---------- */

function sortedCards() {
  const list = isProtected(section) ? [...opened.values()] : cards.filter((c) => !isDoc(c));
  if (sortMode === "name") list.sort((a, b) => a.name.localeCompare(b.name, "it", { sensitivity: "base" }));
  else list.sort((a, b) => (b.lastUsed || b.createdAt) - (a.lastUsed || a.createdAt));
  return list;
}

const EMPTY = {
  "Fedeltà": ["Nessuna carta fedeltà", "Aggiungi le tue carte fedeltà: inquadri il codice una volta e le ritrovi qui, anche senza connessione."],
  "Documenti": ["Nessun documento", "Carte d'identità, patenti e passaporti con foto di fronte e retro. Sezione cifrata, si apre con la biometria."],
  "Pagamento": ["Nessuna carta di pagamento", "Numeri e PIN delle tue carte, con foto di fronte e retro. Sezione cifrata, si apre con la biometria."],
};

function renderSections() {
  const box = $("sections");
  box.innerHTML = "";
  for (const s of SECTIONS) {
    const tab = document.createElement("button");
    tab.className = s === section ? "selected" : "";
    if (s === section) tab.setAttribute("aria-current", "true");
    const closed = isProtected(s) && vault.exists() && !vault.isUnlocked();
    tab.innerHTML = `${closed ? '<svg aria-hidden="true"><use href="#i-lock"/></svg>' : ""}${s}`;
    if (closed) tab.setAttribute("aria-label", s + ", bloccata");
    tab.addEventListener("click", () => goToSection(s));
    box.append(tab);
  }
}

function renderHome() {
  renderSections();
  const grid = $("grid");
  const q = query.trim().toLowerCase();
  const all = sortedCards().filter((c) => KINDS[kindOf(c)].section === section);
  const list = all.filter((c) => !q || (c.name + " " + (c.note || "") + " " + (c.number || "")).toLowerCase().includes(q));

  grid.innerHTML = "";
  for (const card of list) {
    const btn = document.createElement("button");
    btn.className = "card-btn";
    btn.setAttribute("aria-label", card.name);
    const face = document.createElement("div");
    face.className = "card-face";
    paintFace(face, card);
    btn.append(face);
    btn.addEventListener("click", () => openDetail(card.id));
    grid.append(btn);
  }

  const empty = all.length === 0;
  const [title, text] = EMPTY[section];
  $("emptyTitle").textContent = title;
  $("emptyText").textContent = text;
  $("empty").hidden = !empty;
  $("fab").hidden = empty;
  $("btnSearch").hidden = all.length < 4;
  $("noResults").hidden = empty || list.length > 0;
}

$("btnSearch").addEventListener("click", () => {
  const bar = $("searchBar");
  bar.hidden = !bar.hidden;
  if (bar.hidden) { query = ""; $("searchInput").value = ""; renderHome(); }
  else $("searchInput").focus();
});
$("searchInput").addEventListener("input", (e) => { query = e.target.value; renderHome(); });

/* ---------- Detail ---------- */

let detailId = null;
let current = null;
let wakeLock = null;

async function keepAwake() {
  try {
    if ("wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    }
  } catch (_) { /* not critical */ }
}
function releaseAwake() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && current && !isDoc(current)) keepAwake();
});

// Groups long digit strings for reading aloud; EAN/UPC keep their printed form.
function prettyNumber(n, format) {
  if (/^(ean|upc)/.test(format)) return n;
  return /^\d{9,}$/.test(n) ? n.replace(/(\d{4})(?=\d)/g, "$1 ") : n;
}

function fillDetail(card) {
  const doc = isDoc(card);
  $("detailTitle").textContent = card.name;
  paintFace($("detailFace"), card);
  $("detailFace").hidden = doc;
  $("detailCode").hidden = doc;
  $("detailCopy").hidden = doc;
  $("detailDoc").hidden = !doc;
  $("detailNote").hidden = !card.note;
  $("detailNote").textContent = card.note || "";
  $("detailWarn").hidden = true;
  if (doc) { fillDoc(card); return; }
  const r = renderCode(card.number, card.format);
  const img = $("detailCodeImg");
  img.innerHTML = r.svg;
  img.classList.toggle("square", r.square);
  $("detailNum").textContent = prettyNumber(card.number, card.format);
  $("detailWarn").hidden = !r.fallback;
}

async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch (_) {
    toast("Copia non disponibile");
  }
}

function iconButton(icon, label, onClick) {
  const b = document.createElement("button");
  b.className = "icon-btn";
  b.setAttribute("aria-label", label);
  b.innerHTML = `<svg><use href="#${icon}"/></svg>`;
  b.addEventListener("click", onClick);
  return b;
}

function docRow(label, value, { secret = false, shown = value } = {}) {
  const row = document.createElement("div");
  row.className = "doc-row";
  const text = document.createElement("div");
  text.innerHTML = `<small>${esc(label)}</small><b></b>`;
  const out = text.querySelector("b");
  out.textContent = secret ? "••••" : shown;
  row.append(text);
  if (secret) {
    let visible = false;
    row.append(iconButton("i-eye", "Mostra o nascondi " + label, () => {
      visible = !visible;
      out.textContent = visible ? shown : "••••";
    }));
  }
  row.append(iconButton("i-copy", "Copia " + label, () => copyText(value, label + ": copiato")));
  return row;
}

function fillDoc(card) {
  const kind = KINDS[kindOf(card)];
  const box = $("detailDoc");
  box.innerHTML = "";
  for (const [side, label] of SIDES) {
    if (!card[side]) continue;
    const fig = document.createElement("figure");
    fig.className = "doc-photo";
    fig.innerHTML = `<figcaption>${label}</figcaption><button aria-label="Ingrandisci ${label.toLowerCase()}"><img alt="${label}"></button>`;
    const img = fig.querySelector("img");
    img.src = card[side];
    fig.querySelector("button").addEventListener("click", () => {
      $("photoViewImg").src = card[side];
      $("photoViewImg").alt = label;
      $("photoViewLabel").textContent = label;
      $("photoView").classList.toggle("rotate", img.naturalWidth > img.naturalHeight && innerHeight > innerWidth);
      openOverlay($("photoView"), () => $("photoViewImg").removeAttribute("src"));
    });
    box.append(fig);
  }
  const rows = document.createElement("div");
  rows.className = "doc-rows";
  if (card.number) {
    const shown = kindOf(card) === "payment" ? card.number.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ") : card.number;
    rows.append(docRow(kind.number, card.number, { shown }));
  }
  if (card.pin) rows.append(docRow(kind.pin || "PIN", card.pin, { secret: true }));
  if (card.expiry) rows.append(docRow("Scadenza", card.expiry));
  if (rows.children.length) box.append(rows);
  const p = document.createElement("p");
  p.className = "doc-disclaimer";
  p.textContent = "Promemoria personale: non sostituisce l'originale e non ha valore ufficiale.";
  box.append(p);
}
$("photoView").addEventListener("click", (e) => { if (!e.target.closest("[data-close]")) closeTop(); });

function clearDetail() {
  detailId = null;
  current = null;
  releaseAwake();
  for (const id of ["detailDoc", "detailFace", "detailCodeImg", "detailNum", "detailNote", "zoomImg", "zoomNum"]) $(id).innerHTML = "";
  $("detailFace").style.removeProperty("--photo");
  renderHome();
}

function openDetail(id) {
  const record = cards.find((c) => c.id === id);
  const card = opened.get(id) || record;
  if (!record || (record.locked && !opened.has(id))) return;
  detailId = id;
  current = card;
  fillDetail(card);
  openOverlay($("detail"), clearDetail);
  $("detail").scrollTop = 0;
  if (!isDoc(card)) keepAwake();
  record.lastUsed = card.lastUsed = Date.now();
  record.uses = card.uses = (record.uses || 0) + 1;
  putCard(record);
}

$("detailCode").addEventListener("click", () => {
  const card = current;
  if (!card) return;
  const r = renderCode(card.number, card.format);
  $("zoomImg").innerHTML = r.svg;
  $("zoomImg").classList.toggle("square", r.square);
  $("zoomNum").textContent = prettyNumber(card.number, card.format);
  $("zoom").classList.toggle("rotate", !r.square && innerHeight > innerWidth);
  openOverlay($("zoom"));
});
$("zoom").addEventListener("click", (e) => { if (!e.target.closest("[data-close]")) closeTop(); });

$("detailCopy").addEventListener("click", () => copyText(current.number, "Numero copiato"));

$("detailEdit").addEventListener("click", () => {
  if (current) openEditor(current);
});

$("detailDelete").addEventListener("click", async () => {
  const card = current;
  if (!card) return;
  const ok = await confirmDialog({ title: isDoc(card) ? "Eliminare l'elemento?" : "Eliminare la carta?", text: `"${card.name}" verrà rimosso da questo dispositivo.` });
  if (!ok) return;
  await deleteCard(card.id);
  cards = cards.filter((c) => c.id !== card.id);
  opened.delete(card.id);
  await closeTop();
  toast("Eliminato");
});

/* ---------- Editor ---------- */

let draft = null;
let editingId = null;
let colorTouched = false;
let saving = false;

FORMATS.forEach((f) => $("fFormat").append(new Option(f.label, f.id)));
$("fFormat").prepend(new Option("Automatico", ""));

function draftCard() {
  if (isDoc(draft)) return { ...draft, brandId: null, fg: textOn(draft.color), format: "" };
  const brand = brandById(draft.brandId);
  const fg = brand && draft.color.toUpperCase() === brand.bg.toUpperCase() ? brand.fg : textOn(draft.color);
  const format = draft.format || (draft.number ? guessFormat(draft.number) : "code128");
  return { ...draft, fg, format };
}

function refreshEditor() {
  const card = draftCard();
  paintFace($("editorFace"), card);
  renderSwatches();
  if (isDoc(draft)) return;
  renderChips();

  const prev = $("codePreview");
  if (card.number) {
    const r = renderCode(card.number, card.format);
    prev.hidden = false;
    prev.classList.toggle("square", r.square);
    prev.innerHTML = r.svg + (r.fallback ? `<div class="bad">Il numero non è valido come ${esc(formatById(card.format).label)}: verrà usato Code 128.</div>` : "");
  } else {
    prev.hidden = true;
    prev.innerHTML = "";
  }
  $("btnPhotoRemove").hidden = !draft.photo;
  $("photoLabel").textContent = draft.photo ? "Cambia foto" : "Foto della carta";
}

function renderChips() {
  const box = $("brandChips");
  const typed = draft.name.trim();
  let list = searchBrands(typed);
  if (typed && list.length === 1 && list[0].id === draft.brandId) list = [];
  box.innerHTML = "";
  box.hidden = list.length === 0;
  for (const b of list.slice(0, 24)) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (b.id === draft.brandId ? " selected" : "");
    chip.style.setProperty("--c", b.bg);
    chip.style.setProperty("--f", b.fg);
    chip.innerHTML = `<i>${esc(initials(b.name).slice(0, 1))}</i>${esc(b.name)}`;
    chip.addEventListener("click", () => {
      draft.name = b.name;
      draft.brandId = b.id;
      if (!colorTouched) draft.color = b.bg;
      $("fName").value = b.name;
      refreshEditor();
      if (!draft.number) $("fNumber").focus({ preventScroll: true });
    });
    box.append(chip);
  }
}

function renderSwatches() {
  const box = $("swatches");
  const brand = brandById(draft.brandId);
  const colors = [...new Set([brand && brand.bg, ...PALETTE].filter(Boolean).map((c) => c.toUpperCase()))];
  if (!colors.includes(draft.color.toUpperCase())) colors.unshift(draft.color.toUpperCase());
  box.innerHTML = "";
  for (const c of colors) {
    const sw = document.createElement("button");
    sw.type = "button";
    sw.className = "swatch" + (c === draft.color.toUpperCase() ? " selected" : "");
    sw.style.setProperty("--c", c);
    sw.setAttribute("aria-label", "Colore " + c);
    sw.addEventListener("click", () => { draft.color = c; colorTouched = true; refreshEditor(); });
    box.append(sw);
  }
  const picker = document.createElement("label");
  picker.className = "swatch picker";
  picker.setAttribute("aria-label", "Scegli colore");
  const input = document.createElement("input");
  input.type = "color";
  input.value = draft.color.length === 7 ? draft.color.toLowerCase() : "#888888";
  input.addEventListener("change", () => { draft.color = input.value.toUpperCase(); colorTouched = true; refreshEditor(); });
  picker.append(input);
  box.append(picker);
}

function openEditor(card, newKind = "loyalty") {
  const kind = card ? kindOf(card) : newKind;
  const doc = kind !== "loyalty";
  const k = KINDS[kind];
  editingId = card ? card.id : null;
  colorTouched = !!card;
  const src = card || { color: k.color || PALETTE[5] };
  draft = {
    kind, name: src.name || "", brandId: src.brandId || null, number: src.number || "", format: src.format || "",
    color: src.color, photo: src.photo || null, note: src.note || "",
    pin: src.pin || "", expiry: src.expiry || "", front: src.front || null, back: src.back || null,
  };
  $("editorTitle").textContent = card ? "Modifica" : doc ? k.label : "Nuova carta";
  document.querySelectorAll("#editor .only-doc").forEach((el) => { el.hidden = !doc; });
  document.querySelectorAll("#editor .only-loyalty").forEach((el) => { el.hidden = doc; });
  $("fNameLabel").textContent = k.nameLabel || "Negozio";
  $("fName").placeholder = k.namePlaceholder || "Es. Esselunga";
  $("fNote").placeholder = doc ? "Es. conto cointestato" : "Es. carta di mamma";
  $("fName").value = draft.name;
  $("fNumber").value = $("dNumber").value = draft.number;
  $("fFormat").value = draft.format;
  $("fNote").value = draft.note;
  $("dPin").value = draft.pin;
  $("dExpiry").value = draft.expiry;
  if (doc) {
    $("brandChips").hidden = true;
    $("dNumberLabel").textContent = k.number;
    $("dNumber").inputMode = kind === "payment" ? "numeric" : "text";
    $("dPinField").hidden = !k.pin;
    $("dPinLabel").textContent = k.pin || "PIN";
    $("dExpiry").placeholder = k.expiryHint;
    $("sidesHint").textContent = k.hint;
    renderSides();
  }
  refreshEditor();
  openOverlay($("editor"), () => {
    draft = null;
    $("sides").innerHTML = "";
    $("codePreview").innerHTML = "";
    $("editorFace").style.removeProperty("--photo");
    for (const id of ["fNumber", "dNumber", "dPin", "dExpiry", "fNote"]) $(id).value = "";
  });
  $("editor").querySelector(".sheet-body").scrollTop = 0;
}

// Each section adds its own kind; Documenti has two, so it asks which one.
function addItem() {
  const kinds = Object.keys(KINDS).filter((k) => KINDS[k].section === section);
  if (kinds.length === 1) { openEditor(null, kinds[0]); return; }
  const list = $("chooserList");
  list.innerHTML = "";
  for (const kind of kinds) {
    const b = document.createElement("button");
    b.className = "menu-item";
    b.innerHTML = `<svg><use href="#${KINDS[kind].icon}"/></svg><span>${esc(KINDS[kind].label)}</span>`;
    b.addEventListener("click", async () => { await closeTop(); openEditor(null, kind); });
    list.append(b);
  }
  openOverlay($("chooser"));
}
$("fab").addEventListener("click", addItem);
$("btnAddEmpty").addEventListener("click", addItem);

/* Front and back photos */

function renderSides() {
  const box = $("sides");
  box.innerHTML = "";
  for (const [side, label] of SIDES) {
    const el = document.createElement("div");
    el.className = "side";
    const has = !!draft[side];
    el.innerHTML = `
      <div class="side-label">${label}${has ? '<svg aria-hidden="true"><use href="#i-check"/></svg>' : ""}</div>
      <button type="button" class="side-shot${has ? " filled" : ""}" aria-label="${has ? "Rifai" : "Fotografa"} ${label.toLowerCase()}">
        ${has ? `<img alt="${label}">` : '<span><svg><use href="#i-shot"/></svg>Fotografa</span>'}
      </button>
      <label class="btn">Da galleria<input type="file" accept="image/*" hidden></label>`;
    if (has) el.querySelector("img").src = draft[side];
    el.querySelector(".side-shot").addEventListener("click", () => openShot(side));
    el.querySelector("input").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      const target = draft;
      if (!file) return;
      try {
        target[side] = photoToDataURL(await loadImage(file), 1600, 0.88);
        if (draft === target) renderSides();
      } catch (_) {
        toast("Impossibile leggere l'immagine");
      }
    });
    box.append(el);
  }
}

const shotCamera = new CameraScanner($("shotVideo"));
let shotSide = "front";
const showShotSide = () => { $("shotSide").textContent = SIDES.find(([s]) => s === shotSide)[1]; };

async function openShot(side) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast("Fotocamera non disponibile: usa «Da galleria»");
    return;
  }
  const el = $("shot");
  shotSide = side;
  showShotSide();
  $("shotFrame").style.setProperty("--ratio", KINDS[draft.kind].ratio);
  openOverlay(el, () => shotCamera.stop());
  try {
    await shotCamera.open(3840, 2160);
    if (!isTop(el)) shotCamera.stop();
  } catch (err) {
    shotCamera.stop();
    if (!isTop(el)) return;
    closeTop();
    toast(err && err.name === "NotAllowedError" ? "Permesso fotocamera negato: usa «Da galleria»" : "Impossibile aprire la fotocamera");
  }
}

$("btnShutter").addEventListener("click", () => {
  if (!draft || !$("shotVideo").videoWidth) return;
  draft[shotSide] = captureFrame($("shotVideo"), $("shotFrame"));
  renderSides();
  if (navigator.vibrate) navigator.vibrate(60);
  if (shotSide === "front" && !draft.back) {
    shotSide = "back";
    showShotSide();
    toast("Fronte acquisito: ora gira sul retro");
  } else {
    closeTop();
  }
});

$("dNumber").addEventListener("input", (e) => { draft.number = e.target.value.trim(); refreshEditor(); });
$("dPin").addEventListener("input", (e) => { draft.pin = e.target.value.trim(); });
$("dExpiry").addEventListener("input", (e) => { draft.expiry = e.target.value.trim(); });

$("fName").addEventListener("input", (e) => {
  draft.name = e.target.value;
  if (isDoc(draft)) { refreshEditor(); return; }
  const brand = exactBrand(draft.name);
  draft.brandId = brand ? brand.id : null;
  if (!colorTouched) draft.color = brand ? brand.bg : draft.name.trim() ? colorForName(draft.name) : PALETTE[5];
  refreshEditor();
});
$("fName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $(isDoc(draft) ? "dNumber" : "fNumber").focus(); }
});
$("fNumber").addEventListener("input", (e) => { draft.number = e.target.value.trim(); refreshEditor(); });
$("fFormat").addEventListener("change", (e) => { draft.format = e.target.value; refreshEditor(); });
$("fNote").addEventListener("input", (e) => { draft.note = e.target.value.trim(); refreshEditor(); });

function applyScan(result) {
  draft.number = result.value.trim();
  draft.format = result.format;
  $("fNumber").value = draft.number;
  $("fFormat").value = draft.format;
  refreshEditor();
  if (navigator.vibrate) navigator.vibrate(60);
}

$("scanPhotoInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const r = await scanImage(await loadImage(file));
    if (r) { applyScan(r); toast("Codice trovato"); }
    else toast("Nessun codice trovato nella foto");
  } catch (_) {
    toast("Impossibile leggere l'immagine");
  }
});

$("photoInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const img = await loadImage(file);
    draft.photo = photoToDataURL(img);
    const c = dominantColor(img);
    if (c && !colorTouched) draft.color = c;
    refreshEditor();
    if (!draft.number) {
      const r = await scanImage(img);
      if (r) { applyScan(r); toast("Codice trovato anche nella foto"); }
    }
  } catch (_) {
    toast("Impossibile leggere l'immagine");
  }
});
$("btnPhotoRemove").addEventListener("click", () => { draft.photo = null; refreshEditor(); });

async function saveDraft() {
  const doc = isDoc(draft);
  if (!draft.name.trim()) { toast(doc ? "Scrivi un nome" : "Scrivi il nome del negozio"); $("fName").focus(); return; }
  if (doc) {
    const missing = SIDES.find(([side]) => !draft[side]);
    if (missing) {
      toast(`Manca la foto: ${missing[1].toLowerCase()}`);
      $("sides").scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
  } else if (!draft.number) { toast("Manca il numero della carta"); $("fNumber").focus(); return; }

  const d = draftCard();
  const now = Date.now();
  const existing = cards.find((c) => c.id === editingId);
  const base = existing || { id: newId(), createdAt: now, uses: 0 };
  const card = {
    id: base.id, createdAt: base.createdAt, uses: base.uses || 0, lastUsed: base.lastUsed || 0, updatedAt: now,
    kind: d.kind, name: d.name.trim(), brandId: d.brandId, number: d.number, format: d.format,
    color: d.color, fg: d.fg, photo: d.photo, note: d.note, locked: doc,
  };
  if (doc) Object.assign(card, { pin: d.pin, expiry: d.expiry, front: d.front, back: d.back });

  if (doc && !(await ensureVault())) { toast("Non salvato: serve lo sblocco"); return; }
  const record = doc ? await vault.seal(card) : card;
  await putCard(record);
  cards = existing ? cards.map((c) => (c.id === card.id ? record : c)) : [...cards, record];
  if (doc) opened.set(card.id, card);
  requestPersistence();
  await closeTop();
  if (detailId === card.id) { current = card; fillDetail(card); }
  relockIfOutside();
  renderHome();
  toast(existing ? "Modifiche salvate" : doc ? "Documento aggiunto" : "Carta aggiunta");
}

$("editorForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (saving || !draft) return;
  saving = true;
  try {
    await saveDraft();
  } catch (_) {
    toast("Salvataggio non riuscito");
  } finally {
    saving = false;
  }
});

/* ---------- Scanner ---------- */

const scanner = new CameraScanner($("scanVideo"));
let torchOn = false;

$("btnScan").addEventListener("click", async () => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast("Fotocamera non disponibile: usa «Da foto»");
    return;
  }
  const el = $("scanner");
  el.classList.remove("found");
  $("scanMsg").textContent = "Inquadra il codice a barre o il QR della carta";
  torchOn = false;
  $("btnTorch").classList.remove("active");
  openOverlay(el, () => scanner.stop());
  try {
    await scanner.start((result) => {
      el.classList.add("found");
      applyScan(result);
      setTimeout(() => { if (isTop(el)) closeTop(); }, 250);
      toast("Codice acquisito");
    });
    $("btnTorch").hidden = !scanner.hasTorch();
  } catch (err) {
    closeTop();
    toast(err && err.name === "NotAllowedError" ? "Permesso fotocamera negato" : "Impossibile aprire la fotocamera");
  }
});

$("btnTorch").addEventListener("click", async () => {
  torchOn = !torchOn;
  try {
    await scanner.setTorch(torchOn);
    $("btnTorch").classList.toggle("active", torchOn);
  } catch (_) {
    torchOn = false;
  }
});

/* ---------- Menu: sort, backup, info ---------- */

const SORT_LABEL = { recent: "Usate di recente", name: "Nome" };
const THEME_LABEL = { auto: "Automatico", light: "Chiaro", dark: "Scuro" };
const THEME_BG = { light: "#F3F2EF", dark: "#2B2A28" };
let themeMode = settings.get("theme", "auto");

// "auto" follows the system; light/dark pin the palette and the browser bar color.
function applyTheme() {
  const root = document.documentElement;
  if (themeMode === "auto") delete root.dataset.theme;
  else root.dataset.theme = themeMode;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    const scheme = m.media.includes("dark") ? "dark" : "light";
    m.content = THEME_BG[themeMode === "auto" ? scheme : themeMode];
  });
}
applyTheme();

function refreshMenu() {
  $("mSortVal").textContent = SORT_LABEL[sortMode];
  $("mThemeVal").textContent = THEME_LABEL[themeMode];
  $("mBio").hidden = $("mPass").hidden = !vault.exists();
  $("mBioVal").textContent = vault.hasBiometrics() ? "Attivo" : "Non attivo";
}

$("mTheme").addEventListener("click", () => {
  themeMode = { auto: "light", light: "dark", dark: "auto" }[themeMode];
  settings.set("theme", themeMode);
  applyTheme();
  refreshMenu();
});

$("btnMenu").addEventListener("click", () => { refreshMenu(); openOverlay($("menu")); });

$("mSort").addEventListener("click", () => {
  sortMode = sortMode === "recent" ? "name" : "recent";
  settings.set("sort", sortMode);
  refreshMenu();
  renderHome();
});

$("mBio").addEventListener("click", async () => {
  if (vault.hasBiometrics()) {
    const ok = await confirmDialog({ title: "Disattivare la biometria?", text: "Documenti e Pagamento si apriranno solo con la password.", ok: "Disattiva" });
    if (ok) await vault.disableBiometrics();
  } else if (await unlockVault()) {
    await offerBiometrics();
    relockIfOutside();
  }
  refreshMenu();
});

$("mPass").addEventListener("click", async () => {
  if (await unlockVault()) {
    const ok = await askPassword({
      title: "Nuova password", text: "I backup già esportati continuano a usare la password vecchia.", create: true,
      check: async (pw) => { await vault.changePassword(pw); return true; },
    });
    relockIfOutside();
    if (ok === true) toast("Password cambiata");
  }
  refreshMenu();
});

$("mExport").addEventListener("click", async () => {
  if (!cards.length) { toast("Niente da esportare"); return; }
  const data = {
    app: "stripes", version: 2, exportedAt: new Date().toISOString(),
    vault: cards.some((c) => c.locked) ? vault.exportPass() : null,
    cards: cards.map((c) => (c.locked ? { ...c, box: vault.packBox(c.box) } : c)),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `stripes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Backup esportato");
});

const HEX = /^#[0-9A-F]{6}$/i;
function sanitize(c) {
  if (!c || typeof c.name !== "string" || !c.name.trim()) return null;
  const kind = kindOf(c), doc = isDoc(c);
  const number = typeof c.number === "string" ? c.number.trim() : "";
  if (!doc && !number) return null;
  const color = HEX.test(c.color) ? c.color.toUpperCase() : colorForName(c.name);
  const image = (v) => (typeof v === "string" && v.startsWith("data:image/") ? v : null);
  const text = (v) => (typeof v === "string" ? v.slice(0, 40) : "");
  return {
    kind,
    locked: doc,
    ...(doc ? { pin: text(c.pin), expiry: text(c.expiry), front: image(c.front), back: image(c.back) } : {}),
    id: typeof c.id === "string" && c.id ? c.id : newId(),
    name: c.name.trim().slice(0, 40),
    brandId: brandById(c.brandId) ? c.brandId : null,
    number: number.slice(0, 512),
    format: doc ? "" : formatById(c.format).id,
    color,
    fg: HEX.test(c.fg) ? c.fg : textOn(color),
    photo: image(c.photo),
    note: typeof c.note === "string" ? c.note.slice(0, 80) : "",
    createdAt: Number(c.createdAt) || Date.now(),
    updatedAt: Number(c.updatedAt) || Date.now(),
    lastUsed: Number(c.lastUsed) || 0,
    uses: Number(c.uses) || 0,
  };
}

// Re-encrypts protected items from a backup with this device's own key.
async function importLocked(list, pass) {
  if (!vault.available()) return [];
  if (vault.exists() && !(await unlockVault())) return [];
  // A backup made on this device opens with its own key, without another password.
  const own = vault.exists() && await vault.unseal(list[0]).then(() => true, () => false);
  let key;
  if (!own) {
    if (!pass) return [];
    const r = await askPassword({
      title: "Password del backup", text: "Il file contiene documenti o carte di pagamento. Inserisci la password usata quando è stato creato.",
      check: async (pw) => ({ pw, key: await vault.openBackupKey(pass, pw) }),
    });
    if (!r) return [];
    key = r.key;
    if (!vault.exists()) {
      await vault.create(r.pw);
      await offerBiometrics();
    }
  }
  const out = [];
  for (const item of list) {
    try {
      const card = sanitize(await vault.unseal(item, key));
      if (card) out.push(await vault.seal(card));
    } catch (_) { /* damaged item: skip it */ }
  }
  return out;
}

$("importInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const all = (Array.isArray(data) ? data : data.cards || []).filter(Boolean);
    const locked = all.filter((c) => c.locked && c.box).map((c) => ({ ...c, box: vault.unpackBox(c.box) }));
    const list = all.filter((c) => !c.locked && !isDoc(c)).map(sanitize).filter(Boolean);
    if (locked.length) list.push(...await importLocked(locked, data.vault));
    relockIfOutside();
    if (!list.length) { toast("Nessun elemento importato"); return; }
    await putCards(list);
    cards = await allCards();
    if (vault.isUnlocked()) await openProtectedItems();
    renderHome();
    closeTop();
    toast(list.length < all.length ? `Importati ${list.length} elementi su ${all.length}` : list.length === 1 ? "1 elemento importato" : `${list.length} elementi importati`);
  } catch (_) {
    toast("File di backup non valido");
  }
});

$("mAbout").addEventListener("click", async () => {
  await closeTop();
  confirmDialog({
    title: "Stripes",
    text: "Carte e documenti restano solo su questo dispositivo: nessun account, nessun server. Documenti e Pagamento sono cifrati.\n\nI documenti sono promemoria personali, senza valore ufficiale.\n\nFunziona offline. Aggiungila alla schermata Home per usarla come un'app, ed esporta un backup ogni tanto.",
    ok: "",
    cancel: "Ok",
  });
});

/* ---------- Boot ---------- */

document.addEventListener("stripes:blocked", () => toast("Chiudi le altre schede di Stripes per continuare"));

async function boot() {
  if (history.state && history.state.depth) history.replaceState(null, "");
  try {
    cards = await allCards();
    await vault.load();
  } catch (_) {
    toast("Archivio non disponibile in questa modalità");
  }
  renderHome();
  if (cards.length) requestPersistence();
}
boot();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
