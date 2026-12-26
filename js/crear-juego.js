// Constructor visual de juegos: cada elemento del juego es una tarjeta con sus propias casillas.
//   crear-juego.html            → elegir plantilla
//   crear-juego.html?tpl=orden  → juego nuevo de esa plantilla
//   crear-juego.html?id=<id>    → editar un juego
// Se guarda como material (category "juegos", type "kcgame", game = { template, items, time? }).
import { db, requireRole, logout, applySiteName, esc, isAdmin, ownerOf, teacherVisible } from "./firebase.js?v=f03801f4";
import {
  collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, deleteField, serverTimestamp, query, where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { mountTeacherNav } from "./profe-nav.js?v=ea67bb0d";
import { TEMPLATES, templateOf, parseItems, checkItems, scramble, LIVE_COLORS, LIVE_SHAPES } from "./juegos.js?v=988ad3d1";

const { user: me, profile: meProfile } = await requireRole("teacher");
applySiteName();
mountTeacherNav({ user: me, profile: meProfile, active: "materiales" });
document.getElementById("logout").onclick = logout;

const $ = id => document.getElementById(id);
const sortEs = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
const ADMIN = isAdmin(me.uid);
const params = new URLSearchParams(location.search);
const PREVIEW_KEY = "kc-game-preview";

let tpl = params.get("tpl") || "", editing = null, items = [], tags = [];
let books = [], groups = [], allTags = [];
const units = {};

// ---------- Carga ----------
const [b, g, m] = await Promise.all([
  getDocs(collection(db, "books")), getDocs(collection(db, "groups")), teacherVisible("materials", me.uid)
]);
books = b.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => sortEs(x.title, y.title));
groups = g.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => ownerOf(x) === me.uid).sort((x, y) => sortEs(x.name, y.name));
allTags = [...new Set(m.flatMap(d => d.tags || []))].sort(sortEs);
await Promise.all(books.map(async bk => {
  const u = await getDocs(collection(db, "books", bk.id, "units"));
  units[bk.id] = u.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => (x.order ?? 0) - (y.order ?? 0));
}));
if (params.get("id")) {
  const s = m.find(d => d.id === params.get("id"));
  if (s?.game) {
    editing = { groupIds: [], ...s };
    if (!ADMIN && (editing.createdBy || ownerOf({})) !== me.uid) { alert("Solo quien creó este juego puede editarlo."); location.href = "materiales.html#juegos"; }
    tpl = editing.game.template;
    items = JSON.parse(JSON.stringify(editing.game.items || []));
  }
}
if (!templateOf(tpl)) tpl = "";

// ---------- Paso 1: plantilla ----------
$("cj-tpls").innerHTML = Object.entries(TEMPLATES).map(([id, t]) =>
  `<a class="cj-tpl" href="crear-juego.html?tpl=${id}"><span>${t.icon}</span><b>${t.label}</b><small>${t.desc}</small></a>`).join("");

// ---------- Paso 2: constructor ----------
function blankItem() {
  return { orden: { text: "" }, vf: { text: "", answer: true }, relacionar: { a: "", b: "" }, memorama: { a: "", b: "" },
    completar: { before: "", answer: "", after: "", options: [], _sentence: "", _blank: -1 }, vivo: { q: "", options: ["", "", "", ""], correct: 0 } }[tpl];
}
// "Completar": se guarda como before/answer/after; para editar se arma la oración y qué palabra es el espacio
function toEditable(it) {
  if (tpl !== "completar" || it._sentence !== undefined) return it;
  const words = `${it.before}${it.answer}${it.after}`.trim().split(/\s+/);
  const idx = String(it.before).trim() ? String(it.before).trim().split(/\s+/).length : 0;
  return { ...it, _sentence: words.join(" "), _blank: idx, options: (it.options || []).filter(o => o !== it.answer) };
}
function start() {
  const t = templateOf(tpl);
  $("cj-build").hidden = false;
  document.title = `Key City · ${editing ? "Editar" : "Crear"} juego`;
  $("cj-kind").textContent = `${t.icon} ${t.label}${editing ? " · editando" : ""}`;
  $("cj-title").value = editing?.title || "";
  $("cj-help").textContent = {
    orden: "Escribe cada oración completa y bien ordenada; Key City revuelve las palabras.",
    vf: "Escribe cada afirmación y marca si es verdadera o falsa.",
    relacionar: "Escribe cada par: la palabra y su pareja. Key City revuelve la columna de la derecha.",
    memorama: "Escribe cada par de tarjetas que van juntas (de 3 a 12 pares).",
    completar: "Escribe la oración completa y toca la palabra que van a completar. Si quieres, agrega opciones incorrectas para que elijan.",
    vivo: "Escribe la pregunta y de 2 a 4 respuestas; toca la figura de la respuesta correcta."
  }[tpl];
  $("cj-add").textContent = tpl === "vivo" ? "➕ Agregar pregunta" : tpl === "relacionar" || tpl === "memorama" ? "➕ Agregar par" : "➕ Agregar";
  $("cj-time-wrap").hidden = !t.live;
  $("cj-time").value = String(editing?.game?.time || 20);
  $("cj-desc").value = editing?.description || "";
  $("cj-book").innerHTML = `<option value="">— Ninguno en particular —</option>` + books.map(bk => `<option value="${bk.id}">${esc(bk.title)}</option>`).join("");
  $("cj-book").value = editing?.bookId || "";
  fillUnits(); $("cj-unit").value = editing?.unitId || "";
  tags = [...(editing?.tags || [])]; drawTags();
  $("cj-tag-list").innerHTML = allTags.map(x => `<option value="${esc(x)}">`).join("");
  $("cj-groups").innerHTML = groups.map(x => `<label><input type="checkbox" value="${x.id}" ${editing?.groupIds.includes(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`).join("")
    || `<span class="muted small">Aún no tienes clases.</span>`;
  $("cj-delete").hidden = !editing;
  $("cj-share").checked = editing?.shared === true;
  items = items.map(toEditable);
  if (!items.length) items = [blankItem(), blankItem()].concat(t.min > 2 ? [blankItem()] : []);
  draw();
  if (!editing) $("cj-title").focus();
}
function fillUnits() {
  const us = units[$("cj-book").value] || [];
  $("cj-unit").disabled = !us.length;
  $("cj-unit").innerHTML = `<option value="">— Toda la unidad / ninguna —</option>` + us.map((u, i) => `<option value="${u.id}">Unidad ${i + 1}: ${esc(u.title || "")}</option>`).join("");
}
$("cj-book").onchange = fillUnits;

// ---------- Tarjetas ----------
const field = (i, key, value, ph, cls = "") => `<input class="cj-in ${cls}" data-i="${i}" data-k="${key}" value="${esc(value)}" placeholder="${esc(ph)}" maxlength="200" autocomplete="off">`;
function cardBody(it, i) {
  if (tpl === "orden") {
    const words = it.text.trim().split(/\s+/).filter(Boolean);
    return `${field(i, "text", it.text, "Ej. I am going to the park.")}
      <div class="cj-prev" data-prev="${i}">${words.length > 1 ? `<span class="muted small">Así se verá:</span> ${scramble(words).map(w => `<span class="cj-chip">${esc(w)}</span>`).join("")}` : ""}</div>`;
  }
  if (tpl === "vf") return `${field(i, "text", it.text, "Ej. The sun is a star.")}
    <div class="cj-seg"><button type="button" class="${it.answer ? "on true" : ""}" data-vf="${i}" data-v="1">✔ Verdadero</button><button type="button" class="${!it.answer ? "on false" : ""}" data-vf="${i}" data-v="0">✘ Falso</button></div>`;
  if (tpl === "relacionar" || tpl === "memorama") return `<div class="cj-pair">${field(i, "a", it.a, tpl === "memorama" ? "Tarjeta 1 (ej. red)" : "Palabra (ej. dog)")}<span aria-hidden="true">↔</span>${field(i, "b", it.b, tpl === "memorama" ? "Tarjeta 2 (ej. rojo)" : "Su pareja (ej. perro)")}</div>`;
  if (tpl === "completar") {
    const words = it._sentence.trim().split(/\s+/).filter(Boolean);
    return `${field(i, "_sentence", it._sentence, "Ej. I go to school every day.")}
      <div class="cj-blankpick" data-bp="${i}">${words.length ? `<span class="muted small">Toca la palabra que van a completar:</span> ${words.map((w, k) => `<button type="button" class="cj-chip ${k === it._blank ? "blank" : ""}" data-w="${k}">${esc(w)}</button>`).join("")}` : ""}</div>
      <div class="cj-opts">${it.options.map((o, k) => `<span class="cj-chip wrong">${esc(o)} <button type="button" data-rmopt="${i}:${k}" aria-label="Quitar">✕</button></span>`).join("")}
        <input class="cj-optin" data-addopt="${i}" placeholder="+ opción incorrecta (Enter)" maxlength="40"></div>`;
  }
  if (tpl === "vivo") return `${field(i, "q", it.q, "Escribe la pregunta…", "cj-q")}
    <div class="cj-answers">${[0, 1, 2, 3].map(k => `<div class="cj-ans ${it.correct === k ? "correct" : ""}" style="--qc:${LIVE_COLORS[k]}">
      <button type="button" class="cj-mark" data-correct="${i}:${k}" title="Marcar como correcta" aria-label="Marcar como correcta">${LIVE_SHAPES[k]}</button>
      <input class="cj-in" data-i="${i}" data-k="opt${k}" value="${esc(it.options[k] || "")}" placeholder="Respuesta ${k + 1}${k > 1 ? " (opcional)" : ""}" maxlength="80" autocomplete="off">
      ${it.correct === k ? `<span class="cj-ok">✔ Correcta</span>` : ""}</div>`).join("")}</div>`;
  return "";
}
function draw() {
  $("cj-items").innerHTML = items.map((it, i) => `<div class="cj-card" data-card="${i}">
    <div class="cj-card-head"><b>${tpl === "vivo" ? "Pregunta" : tpl === "relacionar" || tpl === "memorama" ? "Par" : ""} ${i + 1}</b>
      <span class="cj-tools">
        <button type="button" data-act="up" data-i="${i}" ${i ? "" : "disabled"} title="Subir" aria-label="Subir">↑</button>
        <button type="button" data-act="down" data-i="${i}" ${i < items.length - 1 ? "" : "disabled"} title="Bajar" aria-label="Bajar">↓</button>
        <button type="button" data-act="dup" data-i="${i}" title="Duplicar" aria-label="Duplicar">⧉</button>
        <button type="button" data-act="del" data-i="${i}" title="Borrar" aria-label="Borrar">🗑</button>
      </span></div>
    ${cardBody(it, i)}</div>`).join("");
  count();
}
function count() {
  const t = templateOf(tpl), n = items.filter(isComplete).length;
  $("cj-count").textContent = `${n} ${n === 1 ? "listo" : "listos"} · mínimo ${t.min}, máximo ${t.max}`;
  $("cj-add").disabled = items.length >= t.max;
}
function isComplete(it) {
  if (tpl === "orden") return it.text.trim().split(/\s+/).length >= 2;
  if (tpl === "vf") return !!it.text.trim();
  if (tpl === "relacionar" || tpl === "memorama") return !!(it.a.trim() && it.b.trim());
  if (tpl === "completar") return it._blank >= 0 && it._blank < it._sentence.trim().split(/\s+/).filter(Boolean).length;
  if (tpl === "vivo") return !!it.q.trim() && it.options.filter(o => o.trim()).length >= 2 && !!it.options[it.correct]?.trim();
  return false;
}

// Escribir en una casilla (sin volver a dibujar todo, para no perder el cursor)
$("cj-items").addEventListener("input", e => {
  const el = e.target.closest(".cj-in");
  if (!el) return;
  const i = +el.dataset.i, k = el.dataset.k, it = items[i];
  if (k.startsWith("opt")) it.options[+k.slice(3)] = el.value;
  else it[k] = el.value;
  if (tpl === "orden") {
    const words = it.text.trim().split(/\s+/).filter(Boolean);
    document.querySelector(`[data-prev="${i}"]`).innerHTML = words.length > 1 ? `<span class="muted small">Así se verá:</span> ${scramble(words).map(w => `<span class="cj-chip">${esc(w)}</span>`).join("")}` : "";
  }
  if (tpl === "completar" && k === "_sentence") {
    const words = it._sentence.trim().split(/\s+/).filter(Boolean);
    if (it._blank >= words.length) it._blank = -1;
    document.querySelector(`[data-bp="${i}"]`).innerHTML = words.length ? `<span class="muted small">Toca la palabra que van a completar:</span> ${words.map((w, n) => `<button type="button" class="cj-chip ${n === it._blank ? "blank" : ""}" data-w="${n}">${esc(w)}</button>`).join("")}` : "";
  }
  count();
});
$("cj-items").addEventListener("click", e => {
  const t = e.target;
  const act = t.closest("[data-act]");
  if (act) {
    const i = +act.dataset.i;
    if (act.dataset.act === "up") [items[i - 1], items[i]] = [items[i], items[i - 1]];
    if (act.dataset.act === "down") [items[i + 1], items[i]] = [items[i], items[i + 1]];
    if (act.dataset.act === "dup" && items.length < templateOf(tpl).max) items.splice(i + 1, 0, JSON.parse(JSON.stringify(items[i])));
    if (act.dataset.act === "del") { if (isComplete(items[i]) && !confirm("¿Borrar este elemento?")) return; items.splice(i, 1); if (!items.length) items.push(blankItem()); }
    return draw();
  }
  const vf = t.closest("[data-vf]"); if (vf) { items[+vf.dataset.vf].answer = vf.dataset.v === "1"; return draw(); }
  const w = t.closest("[data-w]");
  if (w) { const i = +w.closest("[data-bp]").dataset.bp; items[i]._blank = items[i]._blank === +w.dataset.w ? -1 : +w.dataset.w; return draw(); }
  const rm = t.closest("[data-rmopt]"); if (rm) { const [i, k] = rm.dataset.rmopt.split(":").map(Number); items[i].options.splice(k, 1); return draw(); }
  const c = t.closest("[data-correct]"); if (c) { const [i, k] = c.dataset.correct.split(":").map(Number); items[i].correct = k; return draw(); }
});
$("cj-items").addEventListener("keydown", e => {
  const o = e.target.closest("[data-addopt]");
  if (!o || e.key !== "Enter") return;
  e.preventDefault();
  const i = +o.dataset.addopt, v = o.value.trim();
  if (v && items[i].options.length < 5 && !items[i].options.includes(v)) { items[i].options.push(v); draw(); document.querySelector(`[data-addopt="${i}"]`)?.focus(); }
});
$("cj-add").onclick = () => {
  items.push(blankItem()); draw();
  const cards = document.querySelectorAll(".cj-card");
  cards[cards.length - 1]?.scrollIntoView({ behavior: "smooth", block: "center" });
  cards[cards.length - 1]?.querySelector("input")?.focus();
};

// ---------- Etiquetas ----------
function drawTags() { $("cj-tag-chips").innerHTML = tags.map((x, i) => `<button type="button" class="mt-tag on" data-rmtag="${i}" title="Quitar">#${esc(x)} ✕</button>`).join(""); }
function addTags(text) {
  text.split(",").map(x => x.trim().replace(/^#/, "").toLowerCase().slice(0, 30)).filter(Boolean)
    .forEach(x => { if (!tags.includes(x) && tags.length < 12) tags.push(x); });
  drawTags();
}
$("cj-tags").addEventListener("keydown", e => {
  if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTags($("cj-tags").value); $("cj-tags").value = ""; }
});
$("cj-tags").addEventListener("change", () => { if ($("cj-tags").value.trim()) { addTags($("cj-tags").value); $("cj-tags").value = ""; } });
$("cj-tag-chips").addEventListener("click", e => { const x = e.target.closest("[data-rmtag]"); if (x) { tags.splice(+x.dataset.rmtag, 1); drawTags(); } });

// ---------- Pegar una lista (para quien prefiere escribir todo de una vez) ----------
document.querySelectorAll("dialog [data-close]").forEach(x => (x.onclick = () => x.closest("dialog").close()));
$("cj-paste").onclick = () => {
  const t = templateOf(tpl);
  $("paste-help").textContent = t.help;
  $("paste-text").value = ""; $("paste-text").placeholder = t.example;
  $("paste-status").textContent = "";
  $("paste-dlg").showModal(); $("paste-text").focus();
};
$("paste-text").oninput = () => {
  const { items: got, bad } = parseItems(tpl, $("paste-text").value);
  $("paste-status").className = "small " + (bad.length ? "error" : "ok-text");
  $("paste-status").textContent = bad.length ? `No entendí ${bad.length === 1 ? "la línea" : "las líneas"} ${bad.join(", ")}.` : got.length ? `✓ ${got.length} para agregar.` : "";
};
$("paste-form").addEventListener("submit", e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const { items: got } = parseItems(tpl, $("paste-text").value);
  if (!got.length) return;
  items = items.filter(isComplete).concat(got.map(toEditable)).slice(0, templateOf(tpl).max);
  $("paste-dlg").close(); draw();
});

// ---------- Armar el juego para guardar o probar ----------
function build() {
  const t = templateOf(tpl);
  const ready = items.filter(isComplete);
  const half = items.filter(it => !isComplete(it) && JSON.stringify(it) !== JSON.stringify(blankItem()));
  if (half.length) return { err: half.length === 1 ? "Hay un elemento incompleto: complétalo o bórralo." : `Hay ${half.length} elementos incompletos: complétalos o bórralos.` };
  const out = ready.map(it => {
    if (tpl === "orden") return { text: it.text.trim().replace(/\s+/g, " ") };
    if (tpl === "vf") return { text: it.text.trim(), answer: !!it.answer };
    if (tpl === "relacionar" || tpl === "memorama") return { a: it.a.trim(), b: it.b.trim() };
    if (tpl === "completar") {
      const words = it._sentence.trim().split(/\s+/);
      const raw = words[it._blank], m = raw.match(/^(.*?)([.,!?;:]*)$/);
      const answer = m[1] || raw, punct = m[1] ? m[2] : "";
      const before = words.slice(0, it._blank).join(" "), after = punct + (it._blank < words.length - 1 ? " " + words.slice(it._blank + 1).join(" ") : "");
      return { before: before ? before + " " : "", answer, after, options: it.options.length ? [answer, ...it.options] : [] };
    }
    if (tpl === "vivo") {
      const kept = it.options.map((o, k) => ({ o: o.trim(), k })).filter(x => x.o);
      return { q: it.q.trim(), options: kept.map(x => x.o), correct: kept.findIndex(x => x.k === it.correct) };
    }
    return it;
  });
  const err = checkItems(tpl, out, []);
  if (err) return { err };
  return { game: { template: tpl, items: out, ...(t.live ? { time: Number($("cj-time").value) || 20 } : {}) } };
}

$("cj-preview").onclick = () => {
  const r = build();
  if (r.err) { $("cj-error").textContent = r.err; return; }
  $("cj-error").textContent = "";
  try { sessionStorage.setItem(PREVIEW_KEY, JSON.stringify({ title: $("cj-title").value.trim() || "Vista previa", game: r.game })); } catch (e) { /* sin almacenamiento */ }
  window.open("juego.html?preview=1", "_blank");
};

const myGroupIds = () => new Set(groups.map(x => x.id));
$("cj-save").onclick = async () => {
  const title = $("cj-title").value.trim();
  if (!title) { $("cj-error").textContent = "Ponle nombre al juego."; $("cj-title").focus(); return; }
  const r = build();
  if (r.err) { $("cj-error").textContent = r.err; return; }
  $("cj-error").textContent = "";
  if ($("cj-tags").value.trim()) { addTags($("cj-tags").value); $("cj-tags").value = ""; }
  const picked = [...$("cj-groups").querySelectorAll("input:checked")].map(x => x.value);
  const bookId = $("cj-book").value, unitId = $("cj-unit").value, withUnit = !!(bookId && unitId);
  const unitTitle = withUnit ? (units[bookId] || []).find(u => u.id === unitId)?.title || "" : "";
  const base = {
    title, category: "juegos", type: "kcgame", game: r.game, description: $("cj-desc").value.trim(), tags,
    groupIds: [...(editing?.groupIds || []).filter(x => !myGroupIds().has(x)), ...picked], shared: $("cj-share").checked, updatedAt: serverTimestamp()
  };
  const btn = $("cj-save"); btn.disabled = true; btn.textContent = "Guardando…";
  try {
    if (editing) {
      await updateDoc(doc(db, "materials", editing.id), {
        ...base, bookId: bookId || deleteField(), unitId: withUnit ? unitId : deleteField(), unit: withUnit ? unitTitle : deleteField(),
        url: deleteField(), file: deleteField()
      });
    } else {
      const data = { ...base, createdBy: me.uid, createdByName: meProfile.displayName || "", createdAt: serverTimestamp() };
      if (bookId) data.bookId = bookId;
      if (withUnit) Object.assign(data, { unitId, unit: unitTitle });
      await addDoc(collection(db, "materials"), data);
    }
    location.href = "materiales.html#juegos";
  } catch (err) {
    console.error(err);
    $("cj-error").textContent = "No se pudo guardar (" + (err.code || err.message) + ").";
    btn.disabled = false; btn.textContent = "Guardar";
  }
};
$("cj-delete").onclick = async () => {
  if (!editing || !confirm(`¿Borrar “${editing.title}”? Dejará de verse en todas las clases donde esté asignado.`)) return;
  try { await deleteDoc(doc(db, "materials", editing.id)); location.href = "materiales.html#juegos"; }
  catch (err) { $("cj-error").textContent = "No se pudo borrar (" + (err.code || err.message) + ")."; }
};

// Arranque (al final, cuando todo lo anterior ya está definido)
if (!tpl) $("cj-pick").hidden = false;
else start();
