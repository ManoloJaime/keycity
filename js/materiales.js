// Materiales: biblioteca compartida de la escuela.
//   materials/{id}     → { title, description, category, type, url?, file?: { name, type, size }, tags: [], bookId?, unitId?, unit?,
//                          groupIds: [], createdBy, createdByName, createdAt, updatedAt }
//   materialFiles/{id} → { data }  (el archivo subido, aparte para que la lista cargue rápido)
// Cualquier maestro puede sumar materiales y asignarlos a SUS clases; solo quien lo subió (o un administrador) lo edita o borra.
import { db, requireRole, logout, applySiteName, esc, isAdmin, ownerOf, teacherVisible } from "./firebase.js?v=f03801f4";
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, deleteField, serverTimestamp, query, where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { mountTeacherNav } from "./profe-nav.js?v=ea67bb0d";
import { TEMPLATES, templateOf, parseItems, itemsToText, checkItems } from "./juegos.js?v=988ad3d1";

const { user: me, profile: meProfile } = await requireRole("teacher");
applySiteName();
mountTeacherNav({ user: me, profile: meProfile, active: "materiales" });
document.getElementById("logout").onclick = logout;

const $ = id => document.getElementById(id);
const sortEs = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ADMIN = isAdmin(me.uid);

// Pestañas (en el orden que pidió el profe) y cómo lo abre el alumno
const CATS = [
  { id: "examenes",    icon: "📝", label: "Exámenes",    type: "pdf" },
  { id: "lecturas",    icon: "📖", label: "Lecturas",    type: "pdf" },
  { id: "audios",      icon: "🎧", label: "Audios",      type: "audio" },
  { id: "videos",      icon: "🎬", label: "Videos",      type: "video" },
  { id: "actividades", icon: "✏️", label: "Actividades", type: "link" },
  { id: "juegos",      icon: "🎮", label: "Juegos",      type: "game" },
  { id: "otros",       icon: "📦", label: "Otros",       type: "link" }
];
const catOf = id => CATS.find(c => c.id === id) || CATS.at(-1);
// Materiales de antes (Extras) no tienen categoría: se deduce de su tipo
const LEGACY = { video: "videos", audio: "audios", pdf: "lecturas", game: "juegos", link: "otros" };
const categoryOf = m => m.category || LEGACY[m.type] || "otros";

let mats = [], exams = [], books = [], groups = [], teachers = [];
const units = {}; // bookId → [{ id, title, order }]
let tab = "todos", tags = new Set();

// ---------- Carga ----------
async function load() {
  const [m, e, b, g, t] = await Promise.all([
    teacherVisible("materials", me.uid),
    teacherVisible("exams", me.uid),
    getDocs(collection(db, "books")),
    getDocs(collection(db, "groups")),
    getDocs(query(collection(db, "users"), where("role", "==", "teacher")))
  ]);
  mats = m.map(d => ({ groupIds: [], tags: [], ...d }));
  exams = e.map(d => ({ groupIds: [], ...d }));
  books = b.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => sortEs(x.title, y.title));
  groups = g.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => ownerOf(x) === me.uid).sort((x, y) => sortEs(x.name, y.name));
  teachers = t.docs.map(d => ({ id: d.id, ...d.data() }));
  await Promise.all(books.map(async bk => {
    const u = await getDocs(collection(db, "books", bk.id, "units"));
    units[bk.id] = u.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => (x.order ?? 0) - (y.order ?? 0));
  }));
  $("f-book").innerHTML = `<option value="">Todos los libros</option>` + books.map(bk => `<option value="${bk.id}">${esc(bk.title)}</option>`).join("");
  $("md-book").innerHTML = `<option value="">— Ninguno en particular —</option>` + books.map(bk => `<option value="${bk.id}">${esc(bk.title)}</option>`).join("");
  render();
}

const authorOf = m => m.createdBy || ownerOf({});
const authorName = m => m.createdByName || teachers.find(t => t.id === authorOf(m))?.displayName || "La escuela";
const canEdit = m => ADMIN || authorOf(m) === me.uid;
const bookTitle = id => books.find(b => b.id === id)?.title || "";
const unitTitle = (bid, uid) => (units[bid] || []).find(u => u.id === uid)?.title || "";
const unitLabel = m => m.unitId ? unitTitle(m.bookId, m.unitId) : (m.unit || "");
const myGroupIds = () => new Set(groups.map(g => g.id));

// ---------- Pestañas ----------
function drawTabs() {
  const count = id => id === "todos" ? mats.length : mats.filter(m => categoryOf(m) === id).length + (id === "examenes" ? exams.length : 0);
  $("mt-tabs").innerHTML = [{ id: "todos", icon: "📚", label: "Todos" }, ...CATS].map(c =>
    `<button type="button" role="tab" aria-selected="${tab === c.id}" class="${tab === c.id ? "on" : ""}" data-tab="${c.id}">${c.icon} ${c.label} <small>${count(c.id)}</small></button>`).join("");
}
$("mt-tabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; render(); } });

// ---------- Filtros ----------
$("f-q").oninput = render;
$("f-who").onchange = render;
$("f-book").onchange = () => { fillUnits($("f-unit"), $("f-book").value, "Todas las unidades"); render(); };
$("f-unit").onchange = render;
function fillUnits(sel, bookId, empty) {
  const us = units[bookId] || [];
  sel.disabled = !bookId || !us.length;
  sel.innerHTML = `<option value="">${empty}</option>` + us.map((u, i) => `<option value="${u.id}">Unidad ${i + 1}: ${esc(u.title || "")}</option>`).join("");
}
$("f-tags").addEventListener("click", e => {
  const b = e.target.closest("[data-tag]");
  if (!b) return;
  const t = b.dataset.tag;
  tags.has(t) ? tags.delete(t) : tags.add(t);
  render();
});

function filtered() {
  const q = norm($("f-q").value), book = $("f-book").value, unit = $("f-unit").value, who = $("f-who").value, mine = myGroupIds();
  return mats.filter(m => {
    if (tab !== "todos" && categoryOf(m) !== tab) return false;
    if (book && m.bookId !== book) return false;
    if (unit && m.unitId !== unit) return false;
    if (who === "mine" && authorOf(m) !== me.uid) return false;
    if (who === "shared" && (authorOf(m) === me.uid || m.shared !== true)) return false;
    if (who === "private" && (authorOf(m) !== me.uid || m.shared === true)) return false;
    if (who === "assigned" && !m.groupIds.some(g => mine.has(g))) return false;
    if (tags.size && ![...tags].every(t => (m.tags || []).map(norm).includes(t))) return false;
    if (q) {
      const hay = norm([m.title, m.description, ...(m.tags || []), bookTitle(m.bookId), unitLabel(m), authorName(m)].join(" "));
      if (!q.split(/\s+/).every(w => hay.includes(w))) return false;
    }
    return true;
  }).sort((a, b) => (b.updatedAt?.seconds ?? b.createdAt?.seconds ?? 0) - (a.updatedAt?.seconds ?? a.createdAt?.seconds ?? 0));
}

// ---------- Pintar ----------
// Privado (solo quien lo creó) o publicado (lo ven y usan los demás maestros)
function privacyLine(kind, it, mine) {
  const pub = it.shared === true;
  if (!mine) return pub ? `<p class="mt-priv pub">🌐 Publicado</p>` : `<p class="mt-priv">🔒 Privado de quien lo creó (lo ves porque eres administrador)</p>`;
  return `<p class="mt-priv ${pub ? "pub" : ""}">${pub ? "🌐 Publicado: lo ven los demás maestros" : "🔒 Privado: solo tú lo ves"}
    <button type="button" class="mt-pubbtn" data-share="${kind}:${it.id}">${pub ? "Hacer privado" : "Publicar"}</button></p>`;
}
function tagChips(list, cls = "") { return (list || []).map(t => `<span class="mt-tag ${cls}">#${esc(t)}</span>`).join(""); }
function card(m) {
  const c = catOf(categoryOf(m)), mine = myGroupIds();
  const assigned = m.groupIds.filter(g => mine.has(g)).map(g => groups.find(x => x.id === g)?.name).filter(Boolean);
  const where = [bookTitle(m.bookId), unitLabel(m)].filter(Boolean).join(" · ");
  return `<article class="mt-card" style="--mc:var(--mc-${c.id})">
    <div class="mt-top"><span>${c.icon} ${c.label}</span>${m.game ? `<span class="mt-kind">${templateOf(m.game.template)?.icon || "🎲"} ${esc(templateOf(m.game.template)?.label || "Juego")}</span>` : m.file ? `<span class="mt-kind">📎 Archivo</span>` : `<span class="mt-kind">🔗 Enlace</span>`}
      ${canEdit(m) ? `<button type="button" class="mt-edit" data-edit="${m.id}" aria-label="Editar ${esc(m.title)}" title="Editar">✏️</button>` : ""}</div>
    <div class="mt-body">
      <h3>${esc(m.title)}</h3>
      ${m.description ? `<p class="mt-desc">${esc(m.description)}</p>` : ""}
      ${where ? `<p class="mt-where">📘 ${esc(where)}</p>` : ""}
      ${m.tags?.length ? `<div class="mt-chips">${tagChips(m.tags)}</div>` : ""}
      <p class="mt-by">Subido por ${esc(authorName(m))}${authorOf(m) === me.uid ? " (tú)" : ""}</p>
      ${privacyLine("m", m, authorOf(m) === me.uid)}
      <div class="mt-assigned">${assigned.length ? `✅ En ${assigned.map(esc).join(", ")}` : `<span class="muted">No está en tus clases</span>`}</div>
      <div class="mt-actions">
        <button type="button" class="btn btn-sm" data-open="${m.id}">${m.game ? "Probar" : "Ver"}</button>
        <button type="button" class="btn btn-sm btn-primary" data-assign="${m.id}">${assigned.length ? "Cambiar clases" : "Asignar"}</button>
        ${m.game ? `<button type="button" class="btn btn-sm btn-ghost" data-scores="${m.id}" title="Puntajes de tus alumnos">📊</button>` : ""}
      </div>
      ${m.game?.template === "vivo" ? `<a class="btn btn-sm mt-live" href="vivo.html?id=${m.id}">🏆 Jugar en vivo con una clase</a>` : ""}
    </div>
  </article>`;
}
const examOwner = x => ownerOf({ teacherId: x.createdBy });
const examAuthor = x => x.createdByName || teachers.find(t => t.id === examOwner(x))?.displayName || "La escuela";
function examCard(x) {
  const mine = myGroupIds(), own = examOwner(x) === me.uid;
  const copies = exams.filter(y => y.copiedFrom === x.id && examOwner(y) === me.uid);
  const assigned = x.groupIds.filter(g => mine.has(g)).map(g => groups.find(y => y.id === g)?.name).filter(Boolean);
  const st = { draft: "Borrador", open: "Abierto", closed: "Cerrado" }[x.status] || "";
  return `<article class="mt-card" style="--mc:var(--mc-examenes)">
    <div class="mt-top"><span>${x.mode === "practice" ? "🎯 Práctica" : "📝 Examen"} de Key City</span><span class="mt-kind">${esc(st)}</span></div>
    <div class="mt-body">
      <h3>${esc(x.title)}</h3>
      <p class="mt-where">${x.unit ? `📘 ${esc(x.unit)} · ` : ""}${plural(x.questionCount || x.questions?.length || 0, "pregunta", "preguntas")}</p>
      <p class="mt-by">${own ? "Tuyo" : `De ${esc(examAuthor(x))}`}${x.copiedFrom ? " · copia" : ""}</p>
      ${privacyLine("e", x, own)}
      ${own
        ? `<div class="mt-assigned">${assigned.length ? `✅ En ${assigned.map(esc).join(", ")}` : `<span class="muted">No está en tus clases</span>`}</div>`
        : `<div class="mt-assigned">${copies.length ? `✅ Ya tienes ${copies.length === 1 ? "una copia" : copies.length + " copias"}` : `<span class="muted">Usa una copia: tendrás tus propios resultados</span>`}</div>`}
      <div class="mt-actions">
        ${own ? `<a class="btn btn-sm" href="profe-examenes.html">Abrir en Exámenes</a>
        <button type="button" class="btn btn-sm btn-primary" data-assign-exam="${x.id}">${assigned.length ? "Cambiar clases" : "Asignar"}</button>`
        : `<button type="button" class="btn btn-sm btn-primary" data-copy-exam="${x.id}">📄 Usar una copia</button>`}
      </div>
    </div>
  </article>`;
}
function render() {
  drawTabs();
  // Etiquetas más usadas en lo que se ve (sin contar el filtro de etiquetas)
  const inTab = mats.filter(m => tab === "todos" || categoryOf(m) === tab);
  const freq = {};
  inTab.forEach(m => (m.tags || []).forEach(t => { const k = norm(t); if (k) freq[k] = (freq[k] || 0) + 1; }));
  [...tags].forEach(t => (freq[t] ??= 0));
  const top = Object.entries(freq).sort((a, b) => b[1] - a[1] || sortEs(a[0], b[0])).slice(0, 24);
  $("f-tags").innerHTML = top.length ? `<span class="muted small">Etiquetas:</span>` + top.map(([t, n]) =>
    `<button type="button" class="mt-tag ${tags.has(t) ? "on" : ""}" data-tag="${esc(t)}" aria-pressed="${tags.has(t)}">#${esc(t)} <small>${n}</small></button>`).join("") : "";
  $("tag-list").innerHTML = Object.keys(freq).sort(sortEs).map(t => `<option value="${esc(t)}">`).join("");

  const list = filtered();
  const filtering = $("f-q").value || $("f-book").value || $("f-who").value || tags.size;
  $("mt-count").textContent = `${plural(list.length, "material", "materiales")}${filtering ? " con esos filtros" : ""}.`;
  $("mt-grid").innerHTML = list.map(card).join("") || `<div class="mt-empty"><p>${mats.length ? "Nada coincide con tu búsqueda." : "La biblioteca está vacía."}</p>
    <button type="button" class="btn btn-primary" data-new>➕ Agregar el primer material</button></div>`;

  // Exámenes de Key City: en Exámenes (y en Todos, si se busca)
  const showEx = tab === "examenes";
  const q = norm($("f-q").value);
  const exs = exams.filter(x => !q || norm(`${x.title} ${x.unit}`).includes(q))
    .filter(x => $("f-who").value !== "assigned" || x.groupIds.some(g => myGroupIds().has(g)))
    .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  $("kc-exams").hidden = !showEx || !exams.length;
  $("ex-grid").innerHTML = exs.map(examCard).join("") || `<p class="muted">Ningún examen coincide.</p>`;
}

// ---------- Abrir un material ----------
async function openMaterial(m) {
  if (m.game) { location.href = `juego.html?id=${encodeURIComponent(m.id)}`; return; }
  if (!m.file) { window.open(m.url, "_blank", "noopener"); return; }
  const w = window.open("", "_blank");
  try {
    const f = await getDoc(doc(db, "materialFiles", m.id));
    const data = f.data()?.data;
    if (!data) throw new Error("No se encontró el archivo.");
    const blob = await (await fetch(data)).blob();
    const url = URL.createObjectURL(blob);
    if (w && /^(image|audio|video)\/|pdf/.test(m.file.type)) w.location = url;
    else { w?.close(); Object.assign(document.createElement("a"), { href: url, download: m.file.name }).click(); }
  } catch (err) { w?.close(); alert("No se pudo abrir (" + (err.code || err.message) + ")."); }
}

document.querySelector("main").addEventListener("click", e => {
  const t = e.target;
  if (t.closest("[data-new]")) return openEditor(null);
  const o = t.closest("[data-open]"); if (o) return openMaterial(mats.find(m => m.id === o.dataset.open));
  const ed = t.closest("[data-edit]");
  if (ed) { const em = mats.find(m => m.id === ed.dataset.edit); if (em?.game) { location.href = `crear-juego.html?id=${em.id}`; return; } return openEditor(em); }
  const as = t.closest("[data-assign]"); if (as) return openAssign("m", mats.find(m => m.id === as.dataset.assign));
  const ax = t.closest("[data-assign-exam]"); if (ax) return openAssign("e", exams.find(x => x.id === ax.dataset.assignExam));
  const sh = t.closest("[data-share]"); if (sh) return toggleShare(...sh.dataset.share.split(":"));
  const sc = t.closest("[data-scores]"); if (sc) return showScores(mats.find(m => m.id === sc.dataset.scores));
  const cx = t.closest("[data-copy-exam]"); if (cx) return openAssign("c", exams.find(x => x.id === cx.dataset.copyExam));
});
document.querySelectorAll("dialog [data-close]").forEach(b => (b.onclick = () => b.closest("dialog").close()));

// ---------- Publicar / hacer privado ----------
async function toggleShare(kind, id) {
  const it = (kind === "e" ? exams : mats).find(x => x.id === id);
  if (!it) return;
  const on = it.shared !== true;
  const others = (it.groupIds || []).filter(g => !myGroupIds().has(g)).length;
  if (on && !confirm(`¿Publicar “${it.title}”?\n\nLos demás maestros podrán verlo y ${kind === "e" ? "usar una copia en sus clases" : "asignarlo a sus clases"}. Solo tú podrás editarlo o borrarlo.`)) return;
  if (!on && !confirm(`¿Hacer privado “${it.title}”?\n\nLos demás maestros ya no lo verán en la biblioteca.${others ? `\nOjo: ya está asignado en ${others === 1 ? "una clase" : others + " clases"} de otros maestros; esos alumnos lo seguirán viendo.` : ""}`)) return;
  try {
    await updateDoc(doc(db, kind === "e" ? "exams" : "materials", id), { shared: on });
    it.shared = on;
    render();
  } catch (err) { alert("No se pudo cambiar (" + (err.code || err.message) + ")."); }
}

// ---------- Puntajes de un juego (solo tus alumnos) ----------
async function showScores(m) {
  $("sc-title").textContent = `📊 ${m.title}`;
  $("sc-body").innerHTML = `<p class="muted">Cargando…</p>`;
  $("sc-dlg").showModal();
  try {
    const [sc, us] = await Promise.all([
      getDocs(query(collection(db, "gameScores"), where("gameId", "==", m.id))),
      getDocs(query(collection(db, "users"), where("role", "==", "student")))
    ]);
    // Tus clases donde está asignado (si no está en ninguna, todas tus clases)
    const assignedMine = m.groupIds.filter(g => myGroupIds().has(g));
    const mine = new Set(assignedMine.length ? assignedMine : myGroupIds());
    const byUid = Object.fromEntries(sc.docs.map(d => [d.data().uid, d.data()]));
    const rows = us.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(s => mine.has(s.groupId) && (s.active || byUid[s.id]))
      .map(s => ({ s, r: byUid[s.id] }))
      .sort((a, b) => sortEs(groups.find(g => g.id === a.s.groupId)?.name, groups.find(g => g.id === b.s.groupId)?.name) || (b.r?.best ?? -1) - (a.r?.best ?? -1) || sortEs(a.s.displayName, b.s.displayName));
    const played = rows.filter(x => x.r);
    const avg = played.length ? Math.round(played.reduce((a, x) => a + x.r.best, 0) / played.length) : 0;
    $("sc-body").innerHTML = rows.length ? `<p class="muted small">${played.length} de ${rows.length} ya jugaron${played.length ? ` · promedio de su mejor puntaje: ${avg}%` : ""}.</p>
      <div class="table-wrap"><table class="sc-table"><thead><tr><th>Alumno</th><th>Clase</th><th>Mejor</th><th>Último</th><th>Veces</th></tr></thead><tbody>
      ${rows.map(({ s, r }) => `<tr class="${r ? "" : "off"}"><td>${esc(s.displayName)}</td><td>${esc(groups.find(g => g.id === s.groupId)?.name || "")}</td>
        <td>${r ? `<b>${r.best}%</b>` : "—"}</td><td>${r ? r.last + "%" : "—"}</td><td>${r?.plays ?? 0}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">No tienes alumnos en tus clases todavía.</p>`;
  } catch (err) { $("sc-body").innerHTML = `<p class="error">No se pudieron cargar (${esc(err.code || err.message)}).</p>`; }
}

// ---------- Asignar a mis clases ----------
let assigning = null;
function openAssign(kind, item) {
  if (!item) return;
  if (!groups.length) { alert("Todavía no tienes clases. Créalas en Mis clases."); return; }
  assigning = { kind, item };
  const copy = kind === "c";
  $("asg-title").textContent = copy ? `Usar una copia de “${item.title}”` : `Asignar “${item.title}”`;
  $("asg-groups").innerHTML = groups.map(g => `<label><input type="checkbox" value="${g.id}" ${!copy && item.groupIds.includes(g.id) ? "checked" : ""}> ${esc(g.name)}</label>`).join("");
  $("asg-open-wrap").hidden = !copy;
  $("asg-open").checked = copy && item.mode === "practice";
  $("asg-form").querySelector('[value="save"]').textContent = copy ? "Crear mi copia" : "Guardar";
  $("asg-error").textContent = "";
  $("asg-dlg").showModal();
}
// Mezcla: las clases de otros maestros se quedan; las mías, según lo marcado
const mergeGroups = (current, picked) => [...current.filter(g => !myGroupIds().has(g)), ...picked];
$("asg-form").addEventListener("submit", async e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const picked = [...$("asg-groups").querySelectorAll("input:checked")].map(i => i.value);
  const { kind, item } = assigning;
  if (kind === "c") return copyExam(item, picked);
  const next = mergeGroups(item.groupIds, picked);
  try {
    if (kind === "m") await updateDoc(doc(db, "materials", item.id), { groupIds: next });
    else await updateDoc(doc(db, "exams", item.id), { groupIds: next, visibleTo: item.status === "draft" ? [] : next });
    item.groupIds = next;
    if (kind === "e" && item.status !== "draft") item.visibleTo = next;
    $("asg-dlg").close();
    render();
  } catch (err) { console.error(err); $("asg-error").textContent = "No se pudo guardar (" + (err.code || err.message) + ")."; }
});

// Copia de un examen de otro maestro: mismas preguntas y respuestas, pero tuya (tus resultados, tu horario de abrir/cerrar)
async function copyExam(x, picked) {
  if (!picked.length) { $("asg-error").textContent = "Elige al menos una de tus clases."; return; }
  const btn = $("asg-form").querySelector('[value="save"]'); btn.disabled = true;
  try {
    const key = (await getDoc(doc(db, "examKeys", x.id))).data() || {};
    const open = $("asg-open").checked;
    const ref = doc(collection(db, "exams"));
    const copy = {
      title: x.title, unit: x.unit || "", mode: x.mode, timeLimitMin: x.timeLimitMin || 0, shuffle: !!x.shuffle,
      questions: x.questions || [], questionCount: x.questionCount || (x.questions || []).length,
      groupIds: picked, status: open ? "open" : "draft", visibleTo: open ? picked : [], resultsPublished: false,
      copiedFrom: x.id, shared: false, createdBy: me.uid, createdByName: meProfile.displayName || "", createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    };
    await setDoc(ref, copy);
    await setDoc(doc(db, "examKeys", ref.id), { answers: key.answers || {}, overrides: {} });
    exams.unshift({ id: ref.id, ...copy, createdAt: { seconds: Date.now() / 1000 } });
    $("asg-dlg").close();
    render();
    alert(`✅ Listo: “${x.title}” ya es tuyo${open ? " y tus alumnos ya lo ven" : " (como borrador)"}.\n\nLo encuentras en 📝 Exámenes, donde puedes editarlo${open ? "" : ", publicarlo"} y ver tus resultados.`);
  } catch (err) { console.error(err); $("asg-error").textContent = "No se pudo crear la copia (" + (err.code || err.message) + ")."; }
  finally { btn.disabled = false; }
}

// ---------- Nuevo / editar ----------
$("md-cat").innerHTML = CATS.map(c => `<option value="${c.id}">${c.icon} ${c.label}</option>`).join("");
let editing = null, draftTags = [], newFile = null;
let gameTpl = ""; // "" = juego externo (enlace); si no, la plantilla de Key City
$("md-tpls").innerHTML = `<button type="button" class="md-tpl" data-tpl=""><span>🔗</span><b>Enlace externo</b><small>Wordwall, Genially, Educaplay…</small></button>` +
  Object.entries(TEMPLATES).map(([id, t]) => `<button type="button" class="md-tpl" data-tpl="${id}"><span>${t.icon}</span><b>${t.label}</b><small>${t.desc}</small></button>`).join("");
$("md-tpls").addEventListener("click", e => {
  const b = e.target.closest("[data-tpl]");
  if (!b) return;
  if (b.dataset.tpl) { location.href = `crear-juego.html?tpl=${b.dataset.tpl}`; return; }
  gameTpl = ""; syncGame();
});
function syncGame() {
  const isGame = $("md-cat").value === "juegos", t = isGame && templateOf(gameTpl);
  $("md-game-pick").hidden = !isGame;
  $("md-tpls").querySelectorAll(".md-tpl").forEach(b => b.classList.toggle("on", isGame && b.dataset.tpl === gameTpl));
  $("md-game").hidden = !t;
  $("md-kind-wrap").hidden = !!t;
  if (t) { $("md-url-wrap").hidden = true; $("md-file-wrap").hidden = true; } else syncKind();
  if (t) {
    $("mg-label").textContent = `${t.icon} ${t.label}`;
    $("mg-help").textContent = t.help;
    $("mg-text").placeholder = t.example;
    $("mg-time-wrap").hidden = !t.live;
    gameStatus();
  }
}
function gameStatus() {
  const t = templateOf(gameTpl);
  if (!t) return;
  const { items, bad } = parseItems(gameTpl, $("mg-text").value);
  const err = items.length || bad.length ? checkItems(gameTpl, items, bad) : "";
  $("mg-status").className = "small " + (err ? "error" : "ok-text");
  $("mg-status").textContent = err || (items.length ? (gameTpl === "vivo" ? `✓ ${items.length === 1 ? "1 pregunta lista" : items.length + " preguntas listas"}.` : `✓ ${items.length} ${gameTpl === "relacionar" || gameTpl === "memorama" ? (items.length === 1 ? "par listo" : "pares listos") : (items.length === 1 ? "elemento listo" : "elementos listos")}.`) : "");
}
$("mg-text").oninput = gameStatus;
$("mg-example").onclick = () => {
  if ($("mg-text").value.trim() && !confirm("¿Reemplazar lo que escribiste con el ejemplo?")) return;
  $("mg-text").value = templateOf(gameTpl).example; gameStatus();
};
$("md-cat").addEventListener("change", syncGame); // newFile: { name, type, size, data }
const MAX_FILE = 700 * 1024;
$("new-mat").onclick = () => openEditor(null);
// Paso 1 (solo al agregar): elegir el tipo
let pickedCat = "";
$("md-cats").innerHTML = CATS.map(c => `<button type="button" role="radio" aria-checked="false" class="md-cat" data-cat="${c.id}" style="--mc:var(--mc-${c.id})"><span>${c.icon}</span><b>${c.label}</b></button>`).join("");
function showStep(n) {
  $("md-step1").hidden = n !== 1;
  $("mat-form").hidden = n !== 2;
}
function pickCat(id) {
  pickedCat = id;
  $("md-cats").querySelectorAll(".md-cat").forEach(b => { const on = b.dataset.cat === id; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
  $("md-next").disabled = !id;
}
$("md-cats").addEventListener("click", e => { const b = e.target.closest("[data-cat]"); if (b) pickCat(b.dataset.cat); });
$("md-cats").addEventListener("dblclick", e => { const b = e.target.closest("[data-cat]"); if (b) { pickCat(b.dataset.cat); goStep2(); } });
function goStep2() {
  if (!pickedCat) return;
  if (pickedCat === "juegos") { location.href = "crear-juego.html"; return; } // los juegos tienen su propia pantalla
  const c = catOf(pickedCat);
  $("md-cat").value = pickedCat;
  $("md-title").textContent = `${c.icon} Nuevo material: ${c.label}`;
  $("md-kc-note").hidden = pickedCat !== "examenes";
  if (pickedCat === "juegos" && !editing) gameTpl = gameTpl || "orden";
  // Lo más común para cada tipo
  if (!$("md-url").value && !newFile) $("md-kind").value = ["lecturas", "examenes", "actividades"].includes(pickedCat) ? "file" : "link";
  syncKind();
  syncGame();
  showStep(2);
  $("md-name").focus();
}
$("md-next").onclick = goStep2;
$("md-back").onclick = () => { showStep(1); $("md-cats").querySelector(".on")?.focus(); };
function openEditor(m) {
  editing = m;
  $("md-title").textContent = m ? "✏️ Editar material" : "➕ Nuevo material";
  $("md-save").textContent = m ? "Guardar" : "Agregar a la biblioteca";
  $("md-name").value = m?.title || "";
  $("md-cat").value = m ? categoryOf(m) : (tab !== "todos" ? tab : "lecturas");
  $("md-kind").value = m?.file ? "file" : "link";
  $("md-url").value = m?.url || "";
  newFile = null;
  $("md-file-name").textContent = m?.file ? `${m.file.name} (${Math.round((m.file.size || 0) / 1024)} KB)` : "Ningún archivo";
  $("md-desc").value = m?.description || "";
  $("md-book").value = m?.bookId || $("f-book").value || "";
  fillUnits($("md-unit"), $("md-book").value, "— Toda la unidad / ninguna —");
  $("md-unit").value = m?.unitId || $("f-unit").value || "";
  draftTags = [...(m?.tags || [])];
  gameTpl = m?.game?.template || (m && categoryOf(m) === "juegos" ? "" : "");
  $("mg-text").value = m?.game ? itemsToText(m.game.template, m.game.items) : "";
  $("mg-time").value = String(m?.game?.time || 20);
  drawDraftTags();
  $("md-tags").value = "";
  $("md-groups").innerHTML = groups.map(g => `<label><input type="checkbox" value="${g.id}" ${m?.groupIds.includes(g.id) ? "checked" : ""}> ${esc(g.name)}</label>`).join("")
    || `<span class="muted small">Aún no tienes clases.</span>`;
  $("md-delete").hidden = !m;
  $("md-share").checked = m?.shared === true;
  $("md-error").textContent = "";
  syncKind();
  syncGame();
  // Al agregar: primero el tipo. Al editar: directo al formulario (el tipo se puede cambiar ahí)
  $("md-back").hidden = !!m;
  $("md-cat-wrap").hidden = !m;
  $("md-kc-note").hidden = true;
  $("mat-dlg").showModal();
  if (m) { showStep(2); $("md-name").focus(); }
  else { pickCat(tab !== "todos" ? tab : ""); showStep(1); ($("md-cats").querySelector(".on") || $("md-cats").querySelector(".md-cat")).focus(); }
}
const syncKind = () => { const f = $("md-kind").value === "file"; $("md-url-wrap").hidden = f; $("md-file-wrap").hidden = !f; };
$("md-kind").onchange = syncKind;
$("md-book").onchange = () => fillUnits($("md-unit"), $("md-book").value, "— Toda la unidad / ninguna —");
$("md-file").onchange = async () => {
  const f = $("md-file").files[0];
  $("md-file").value = "";
  if (!f) return;
  if (f.size > MAX_FILE) { $("md-error").textContent = `El archivo pesa ${(f.size / 1024 / 1024).toFixed(1)} MB; el máximo es 700 KB. Para archivos grandes súbelo a Google Drive y usa el enlace.`; return; }
  const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
  newFile = { name: f.name.slice(0, 120), type: (f.type || "application/octet-stream").slice(0, 100), size: f.size, data };
  $("md-file-name").textContent = `${newFile.name} (${Math.max(1, Math.round(f.size / 1024))} KB)`;
  $("md-error").textContent = "";
  if (!$("md-name").value) $("md-name").value = f.name.replace(/\.[^.]+$/, "").slice(0, 100);
};
// Etiquetas: Enter o coma para agregar
function drawDraftTags() {
  $("md-tag-chips").innerHTML = draftTags.map((t, i) => `<button type="button" class="mt-tag on" data-rm="${i}" title="Quitar">#${esc(t)} ✕</button>`).join("");
}
function addTags(text) {
  text.split(",").map(t => t.trim().replace(/^#/, "").toLowerCase().slice(0, 30)).filter(Boolean)
    .forEach(t => { if (!draftTags.includes(t) && draftTags.length < 12) draftTags.push(t); });
  drawDraftTags();
}
$("md-tags").addEventListener("keydown", e => {
  if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTags($("md-tags").value); $("md-tags").value = ""; }
  if (e.key === "Backspace" && !$("md-tags").value && draftTags.length) { draftTags.pop(); drawDraftTags(); }
});
$("md-tags").addEventListener("change", () => { if ($("md-tags").value.trim()) { addTags($("md-tags").value); $("md-tags").value = ""; } });
$("md-tag-chips").addEventListener("click", e => { const b = e.target.closest("[data-rm]"); if (b) { draftTags.splice(+b.dataset.rm, 1); drawDraftTags(); } });

$("mat-form").addEventListener("submit", async e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  if ($("md-tags").value.trim()) { addTags($("md-tags").value); $("md-tags").value = ""; }
  const title = $("md-name").value.trim(), category = $("md-cat").value;
  const tpl = category === "juegos" ? gameTpl : "";
  const isFile = !tpl && $("md-kind").value === "file";
  const url = $("md-url").value.trim();
  if (!title) return;
  let game = null;
  if (tpl) {
    const { items, bad } = parseItems(tpl, $("mg-text").value);
    const err = checkItems(tpl, items, bad);
    if (err) { $("md-error").textContent = err; return; }
    game = { template: tpl, items, ...(templateOf(tpl).live ? { time: Number($("mg-time").value) || 20 } : {}) };
  }
  if (!tpl && !isFile && !/^https?:\/\//i.test(url)) { $("md-error").textContent = "Pega el enlace completo (empieza con https://)."; return; }
  if (isFile && !newFile && !editing?.file) { $("md-error").textContent = "Elige el archivo que quieres subir."; return; }
  const picked = [...$("md-groups").querySelectorAll("input:checked")].map(i => i.value);
  const bookId = $("md-book").value, unitId = $("md-unit").value;
  // Cómo lo abre el alumno
  let type = tpl ? "kcgame" : catOf(category).type;
  if (!tpl && !isFile && /youtu\.?be|vimeo\.com/i.test(url)) type = "video";
  if (isFile) type = /^audio\//.test((newFile || editing.file).type) ? "audio" : /^video\//.test((newFile || editing.file).type) ? "video" : "pdf";
  const fileMeta = isFile ? (newFile ? { name: newFile.name, type: newFile.type, size: newFile.size } : editing.file) : null;
  const withUnit = !!(bookId && unitId);
  const base = { title, category, type, description: $("md-desc").value.trim(), tags: draftTags,
    groupIds: mergeGroups(editing?.groupIds || [], picked), updatedAt: serverTimestamp() };
  const btn = $("md-save"); btn.disabled = true;
  try {
    let id = editing?.id;
    if (editing) {
      await updateDoc(doc(db, "materials", id), {
        ...base,
        bookId: bookId || deleteField(),
        unitId: withUnit ? unitId : deleteField(),
        unit: withUnit ? unitTitle(bookId, unitId) : (bookId || editing.unitId ? deleteField() : (editing.unit || deleteField())),
        url: isFile || tpl ? deleteField() : url,
        file: fileMeta || deleteField(),
        shared: $("md-share").checked,
        game: game || deleteField()
      });
    } else {
      const data = { ...base, shared: $("md-share").checked, createdBy: me.uid, createdByName: meProfile.displayName || "", createdAt: serverTimestamp() };
      if (bookId) data.bookId = bookId;
      if (withUnit) Object.assign(data, { unitId, unit: unitTitle(bookId, unitId) });
      if (game) data.game = game; else if (isFile) data.file = fileMeta; else data.url = url;
      id = (await addDoc(collection(db, "materials"), data)).id;
    }
    if (isFile && newFile) await setDoc(doc(db, "materialFiles", id), { data: newFile.data });
    if (!isFile && editing?.file) await deleteDoc(doc(db, "materialFiles", id)).catch(() => {});
    $("mat-dlg").close();
    await load();
  } catch (err) { console.error(err); $("md-error").textContent = "No se pudo guardar (" + (err.code || err.message) + ")."; }
  finally { btn.disabled = false; }
});
$("md-delete").onclick = async () => {
  if (!editing) return;
  const others = editing.groupIds.filter(g => !myGroupIds().has(g)).length;
  if (!confirm(`¿Borrar “${editing.title}” de la biblioteca?${others ? `\n\nOjo: también está asignado en ${plural(others, "clase", "clases")} de otros maestros y dejará de verse ahí.` : ""}`)) return;
  try {
    if (editing.file) await deleteDoc(doc(db, "materialFiles", editing.id)).catch(() => {});
    await deleteDoc(doc(db, "materials", editing.id));
    $("mat-dlg").close();
    await load();
  } catch (err) { $("md-error").textContent = "No se pudo borrar (" + (err.code || err.message) + ")."; }
};

// #juegos → abre esa pestaña; #juegos/enlace → agregar un juego de otra página
const [hTab, hAct] = decodeURIComponent(location.hash.slice(1)).split("/");
if (CATS.some(c => c.id === hTab)) tab = hTab;
load().then(() => {
  if (hTab === "juegos" && hAct === "enlace") {
    openEditor(null); pickedCat = "juegos";
    const c = catOf("juegos");
    $("md-cat").value = "juegos"; $("md-title").textContent = `${c.icon} Nuevo material: ${c.label}`;
    gameTpl = ""; $("md-kind").value = "link"; syncKind(); syncGame(); showStep(2); $("md-name").focus();
    history.replaceState(null, "", "#juegos");
  }
}).catch(err => { console.error(err); $("mt-grid").innerHTML = `<p class="error">No se pudo cargar la biblioteca (${esc(err.code || err.message)}).</p>`; });
