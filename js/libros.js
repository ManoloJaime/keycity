import { db, requireRole, logout, applySiteName, esc, visibleGroups, teacherVisible } from "./firebase.js?v=f03801f4";
import {
  collection, doc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, deleteField, writeBatch, serverTimestamp,
  query, where, arrayUnion, arrayRemove
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { newId } from "./grading.js?v=c8c985a1";
import { mountTeacherNav } from "./profe-nav.js?v=ea67bb0d";

const { user: me, profile: meProfile } = await requireRole("teacher");
applySiteName();
mountTeacherNav({ user: me, profile: meProfile, active: "libros" });
document.getElementById("logout").onclick = logout;

const $ = id => document.getElementById(id);
const sortEs = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
const TYPES = {
  material: { icon: "📄", label: "Material" },
  video:    { icon: "🎬", label: "Video" },
  audio:    { icon: "🎧", label: "Audio" },
  game:     { icon: "🎮", label: "Juego" },
  practice: { icon: "🎯", label: "Práctica" }
};
const COLORS = ["#d4573b", "#16794a", "#2b7bb9", "#5b4bc4", "#f3a712", "#00a6a6", "#ff5d8f", "#23263a"];

let books = [], groups = [], practices = [];
let book = null, units = [], items = [];   // libro abierto en el editor
const cache = {};                           // libro → { units, items } para la pestaña Publicar

// ---------- Pestañas ----------
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("active", x === b));
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.id === `tab-${b.dataset.tab}`));
  if (b.dataset.tab === "publish") renderPublish();
});

// ---------- Carga general ----------
async function loadBase() {
  const [b, g, e] = await Promise.all([
    getDocs(collection(db, "books")),
    getDocs(collection(db, "groups")),
    teacherVisible("exams", me.uid, [where("mode", "==", "practice")])
  ]);
  books = b.docs.map(d => ({ id: d.id, ...d.data() })).sort((x, y) => sortEs(x.title, y.title));
  groups = visibleGroups(g.docs.map(d => ({ id: d.id, ...d.data() })), me.uid).sort((x, y) => sortEs(x.name, y.name));
  practices = e.map(d => ({ ...d })).sort((x, y) => sortEs(x.title, y.title));
  renderBooks();
  renderPublishSelectors();
}

async function loadBook(id, force = false) {
  if (cache[id] && !force) return cache[id];
  const [u, i] = await Promise.all([
    getDocs(collection(db, "books", id, "units")),
    getDocs(collection(db, "books", id, "items"))
  ]);
  cache[id] = {
    units: u.docs.map(d => ({ id: d.id, topics: [], ...d.data() })).sort((a, b) => a.order - b.order),
    items: i.docs.map(d => ({ id: d.id, publishedTo: [], ...d.data() })).sort((a, b) => a.order - b.order)
  };
  return cache[id];
}

const groupsUsing = id => groups.filter(g => g.bookId === id).map(g => g.name);
const itemsOf = (list, unitId, topicId) => list.filter(i => i.unitId === unitId && i.topicId === topicId).sort((a, b) => a.order - b.order);

// =============== LISTA DE LIBROS ===============
function renderBooks() {
  $("book-list").innerHTML = books.map(b => `
    <button class="book-card" data-open="${b.id}" style="--bc:${b.color || COLORS[0]}">
      <span class="book-cover"><span class="book-title">${esc(b.title)}</span></span>
      <span class="book-info"><strong>${esc(b.title)}</strong>
        <span class="muted small">${esc(b.level || "")}</span>
        <span class="muted tiny">${groupsUsing(b.id).length ? `Grupos: ${groupsUsing(b.id).map(esc).join(", ")}` : "Sin grupos asignados"}</span></span>
    </button>`).join("") || `<p class="muted">Aún no hay libros. Crea el primero con “+ Nuevo libro”.</p>`;
}

$("book-list").addEventListener("click", e => { const b = e.target.closest("[data-open]"); if (b) openBook(b.dataset.open); });

$("new-book").onclick = async () => {
  const ref = await addDoc(collection(db, "books"), { title: "Nuevo libro", level: "", color: COLORS[books.length % COLORS.length], createdAt: serverTimestamp() });
  await loadBase();
  openBook(ref.id);
};

// ---------- Importar desde un archivo .json: un libro (unidades y temas) o un paquete de materiales ----------
$("import-book").onclick = () => $("import-file").click();
$("import-file").onchange = async e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return alert("Ese archivo no es un .json válido."); }
  const btn = $("import-book"), label = btn.textContent;
  btn.disabled = true;
  try {
    if (data?.kind === "materials") await importMaterials(data, t => (btn.textContent = t));
    else if (data?.title && Array.isArray(data.units)) await importBook(data);
    else alert("El archivo no tiene el formato de un libro ni de un paquete de materiales.");
  } catch (err) {
    console.error(err);
    alert("No se pudo terminar la importación (" + (err.code || err.message) + "). Puedes volver a importar el mismo archivo.");
  } finally { btn.disabled = false; btn.textContent = label; }
};

async function importBook(data) {
  const topics = data.units.reduce((n, u) => n + (u.topics || []).length, 0);
  const repeated = books.some(b => b.title === data.title) ? "\n\nOJO: ya existe un libro con ese título; se creará otro aparte." : "";
  if (!confirm(`¿Importar "${data.title}" con ${data.units.length} unidades y ${topics} temas?${repeated}`)) return;
  const ref = doc(collection(db, "books")), b = writeBatch(db);
  b.set(ref, { title: String(data.title), level: data.level || "", color: data.color || COLORS[0], createdAt: serverTimestamp() });
  data.units.forEach((u, i) => b.set(doc(collection(db, "books", ref.id, "units")), {
    title: u.title || `Unit ${i + 1}`, order: i + 1,
    topics: (u.topics || []).map(t => ({ id: newId(), title: t.title || "", pages: t.pages || "" }))
  }));
  await b.commit();
  await loadBase();
  openBook(ref.id);
}

// Prácticas → Exámenes y su tema del libro · Juegos y archivos → Materiales. Lo que ya exista se salta.
const MAX_FILE_CHARS = 1000000; // un documento de Firestore guarda hasta ~1 MB
// Nombres tolerantes: sin mayúsculas, acentos ni signos; una unidad también se reconoce por su número ("Unit 1" = "1 We are family")
const loose = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const unitNum = s => (String(s || "").match(/\d+/) || [])[0];
async function importMaterials(data, progress) {
  const bk = books.find(b => b.title === data.book) || books.find(b => loose(b.title) === loose(data.book));
  if (!bk) return alert(`Primero importa el libro "${data.book}".`);
  const { units: us, items: its } = await loadBook(bk.id, true);
  const { practices: ps = [], materials: ms = [] } = data;
  const unitOf = x => us.find(u => u.title === x.unitTitle) || us.find(u => loose(u.title) === loose(x.unitTitle))
    || (unitNum(x.unitTitle) && us.filter(u => unitNum(u.title) === unitNum(x.unitTitle)).length === 1 ? us.find(u => unitNum(u.title) === unitNum(x.unitTitle)) : null);
  const topicOf = x => { const ts = unitOf(x)?.topics || []; return ts.find(t => t.title === x.topic) || ts.find(t => loose(t.title) === loose(x.topic)); };
  const lost = [...ps.filter(p => !topicOf(p)), ...ms.filter(m => !unitOf(m))];
  if (lost.length) return alert(`No encontré la unidad o el tema de:\n${lost.map(x => x.title).join("\n")}\n\nRevisa que no hayas cambiado sus nombres en el libro.`);
  // Cada pregunta necesita su respuesta en el formato de Key City: answers[id] = { correct: … }
  const bad = [...ps.filter(p => !Array.isArray(p.questions) || !p.questions.length || !p.answers || typeof p.answers !== "object"
      || !p.questions.every(q => q?.id && ["mc", "fill", "match"].includes(q.type) && p.answers[q.id]?.correct !== undefined)),
    ...ms.filter(m => !m.title || (m.data && String(m.data).length > MAX_FILE_CHARS))];
  if (bad.length) return alert(`Estos elementos están incompletos o su archivo pesa más de 700 KB:\n${bad.map(x => x.title || "(sin título)").join("\n")}\n\nCorrige el archivo y vuelve a importarlo.`);
  const mine = (await teacherVisible("materials", me.uid)).filter(m => m.bookId === bk.id && (m.createdBy || me.uid) === me.uid);
  const newPs = ps.filter(p => !its.some(i => i.type === "practice" && i.title === p.title));
  const newMs = ms.filter(m => !mine.some(x => x.title === m.title));
  const total = newPs.length + newMs.length;
  if (!total) return alert("Todo lo de este paquete ya está importado.");
  if (!confirm(`¿Importar a "${bk.title}"?\n\n${newPs.length} prácticas\n${newMs.length} juegos y archivos\n\nTus alumnos no verán nada hasta que lo publiques.`)) return;
  const author = { createdBy: me.uid, createdByName: meProfile.displayName || "", createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  let n = 0;
  for (const p of newPs) {
    progress(`Importando ${++n} de ${total}…`);
    const u = unitOf(p), t = topicOf(p), prev = itemsOf(its, u.id, t.id);
    const ex = doc(collection(db, "exams")), it = doc(collection(db, "books", bk.id, "items"));
    const item = { type: "practice", unitId: u.id, topicId: t.id, title: p.title, description: p.description || "", url: "", examId: ex.id,
      order: prev.length ? Math.max(...prev.map(i => i.order)) + 1 : 1, publishedTo: [] };
    // Primero el examen (las reglas revisan que sea tuyo antes de aceptar su clave de respuestas)
    await setDoc(ex, { title: p.title, unit: p.unit || u.title, mode: "practice", timeLimitMin: 0, shuffle: p.shuffle !== false, groupIds: [], questions: p.questions,
      questionCount: p.questions.length, status: "draft", visibleTo: [], resultsPublished: false, shared: false, ...author });
    await setDoc(doc(db, "examKeys", ex.id), { answers: p.answers, overrides: {} });
    await setDoc(it, { ...item, createdAt: serverTimestamp() });
    its.push({ id: it.id, ...item });
  }
  for (const { data: content, unitTitle, ...m } of newMs) {
    progress(`Importando ${++n} de ${total}…`);
    const u = unitOf({ unitTitle }), ref = doc(collection(db, "materials"));
    await setDoc(ref, { tags: [], ...m, bookId: bk.id, unitId: u.id, unit: u.title, groupIds: [], shared: false, ...author });
    if (content) {
      try { await setDoc(doc(db, "materialFiles", ref.id), { data: content }); }
      catch (err) { await deleteDoc(ref).catch(() => {}); throw err; } // sin archivo no sirve: se reintenta al volver a importar
    }
  }
  await loadBase();
  await openBook(bk.id);
  alert(`Listo: ${newPs.length} prácticas y ${newMs.length} juegos y archivos importados.`);
}

// =============== EDITOR DE LIBRO ===============
async function openBook(id) {
  book = books.find(b => b.id === id);
  const data = await loadBook(id, true);
  units = data.units; items = data.items;
  $("view-books").hidden = true;
  $("view-book").hidden = false;
  $("b-title").value = book.title;
  $("b-level").value = book.level || "";
  renderColors();
  const using = groupsUsing(id);
  $("b-groups").textContent = using.length ? `Lo usan: ${using.join(", ")}. Asígnalo a más grupos en “Publicar por grupo”.` : "Ningún grupo usa este libro todavía. Asígnalo en “Publicar por grupo”.";
  renderUnits();
}

$("back-books").onclick = () => { $("view-book").hidden = true; $("view-books").hidden = false; book = null; loadBase(); };

function renderColors() {
  $("b-colors").innerHTML = COLORS.map(c => `<button class="swatch ${c === book.color ? "on" : ""}" style="--c:${c}" data-color="${c}" aria-label="Color"></button>`).join("");
}
$("b-colors").addEventListener("click", e => { const c = e.target.dataset.color; if (c) { book.color = c; renderColors(); } });

$("b-save").onclick = async () => {
  const title = $("b-title").value.trim() || "Sin título";
  await updateDoc(doc(db, "books", book.id), { title, level: $("b-level").value.trim(), color: book.color });
  Object.assign(book, { title, level: $("b-level").value.trim() });
  $("b-save").textContent = "✓ Guardado";
  setTimeout(() => ($("b-save").textContent = "Guardar"), 1500);
};

$("b-delete").onclick = async () => {
  if (!confirm(`¿Borrar "${book.title}" con todas sus unidades y contenidos? No se puede deshacer.`)) return;
  const b = writeBatch(db);
  units.forEach(u => b.delete(doc(db, "books", book.id, "units", u.id)));
  items.forEach(i => b.delete(doc(db, "books", book.id, "items", i.id)));
  groups.filter(g => g.bookId === book.id).forEach(g => b.update(doc(db, "groups", g.id), { bookId: deleteField() }));
  b.delete(doc(db, "books", book.id));
  await b.commit();
  delete cache[book.id];
  $("back-books").onclick();
};

function renderUnits() {
  $("units").innerHTML = units.map((u, ui) => `
    <div class="card unit-card" data-u="${u.id}">
      <div class="unit-head">
        <span class="unit-badge">Unidad ${ui + 1}</span>
        <input class="unit-title" data-u="${u.id}" value="${esc(u.title)}" placeholder="Nombre de la unidad" maxlength="80">
        <button class="icon-btn" data-act="u-up" ${ui === 0 ? "disabled" : ""}>↑</button>
        <button class="icon-btn" data-act="u-down" ${ui === units.length - 1 ? "disabled" : ""}>↓</button>
        <button class="icon-btn danger" data-act="u-del" title="Borrar unidad">✕</button>
      </div>
      ${u.topics.map(t => `
        <div class="topic" data-t="${t.id}">
          <div class="topic-head">
            <span class="topic-dot"></span>
            <input class="topic-title" data-t="${t.id}" value="${esc(t.title)}" placeholder="Nombre del tema" maxlength="80">
            <button class="icon-btn danger" data-act="t-del" title="Borrar tema">✕</button>
          </div>
          <div class="topic-items">
            ${itemsOf(items, u.id, t.id).map((it, ii, arr) => `
              <div class="b-item" data-i="${it.id}">
                <span class="b-icon">${TYPES[it.type]?.icon ?? "📄"}</span>
                <span class="grow"><strong>${esc(it.title)}</strong>${it.publishedTo.length ? ` <span class="pub-pill">publicado en ${it.publishedTo.length}</span>` : ""}</span>
                <button class="icon-btn" data-act="i-up" ${ii === 0 ? "disabled" : ""}>↑</button>
                <button class="icon-btn" data-act="i-down" ${ii === arr.length - 1 ? "disabled" : ""}>↓</button>
                <button class="icon-btn" data-act="i-edit" title="Editar">✎</button>
                <button class="icon-btn danger" data-act="i-del" title="Borrar">✕</button>
              </div>`).join("")}
          </div>
          <button class="btn btn-sm" data-act="i-add">+ Contenido</button>
        </div>`).join("")}
      <button class="btn btn-sm btn-ghost add-topic" data-act="t-add">+ Tema</button>
    </div>`).join("") || `<p class="muted">Este libro aún no tiene unidades.</p>`;
}

$("add-unit").onclick = async () => {
  const order = units.length ? Math.max(...units.map(u => u.order)) + 1 : 1;
  const data = { title: `Unit ${units.length + 1}`, order, topics: [{ id: newId(), title: "Tema 1" }] };
  const ref = await addDoc(collection(db, "books", book.id, "units"), data);
  units.push({ id: ref.id, ...data });
  renderUnits();
  $("units").lastElementChild.scrollIntoView({ behavior: "smooth", block: "center" });
};

// Cambios de nombre (se guardan al salir del campo)
$("units").addEventListener("change", async e => {
  const el = e.target, card = el.closest(".unit-card");
  if (!card) return;
  const u = units.find(x => x.id === card.dataset.u);
  if (el.classList.contains("unit-title")) {
    u.title = el.value.trim() || "Sin nombre";
    await updateDoc(doc(db, "books", book.id, "units", u.id), { title: u.title });
  }
  if (el.classList.contains("topic-title")) {
    u.topics.find(t => t.id === el.dataset.t).title = el.value.trim() || "Sin nombre";
    await updateDoc(doc(db, "books", book.id, "units", u.id), { topics: u.topics });
  }
});

$("units").addEventListener("click", async e => {
  const act = e.target.dataset.act;
  if (!act) return;
  const card = e.target.closest(".unit-card"), u = units.find(x => x.id === card.dataset.u);
  const topicEl = e.target.closest(".topic"), t = topicEl && u.topics.find(x => x.id === topicEl.dataset.t);
  const itemEl = e.target.closest(".b-item"), it = itemEl && items.find(x => x.id === itemEl.dataset.i);
  const ui = units.indexOf(u);

  if (act === "u-up" || act === "u-down") {
    const other = units[ui + (act === "u-up" ? -1 : 1)];
    const b = writeBatch(db);
    b.update(doc(db, "books", book.id, "units", u.id), { order: other.order });
    b.update(doc(db, "books", book.id, "units", other.id), { order: u.order });
    await b.commit();
    [u.order, other.order] = [other.order, u.order];
    units.sort((a, b) => a.order - b.order);
  }
  if (act === "u-del") {
    const n = items.filter(i => i.unitId === u.id).length;
    if (!confirm(`¿Borrar "${u.title}"${n ? ` y sus ${n} contenidos` : ""}?`)) return;
    const b = writeBatch(db);
    items.filter(i => i.unitId === u.id).forEach(i => b.delete(doc(db, "books", book.id, "items", i.id)));
    b.delete(doc(db, "books", book.id, "units", u.id));
    await b.commit();
    items = items.filter(i => i.unitId !== u.id);
    units.splice(ui, 1);
  }
  if (act === "t-add") {
    u.topics.push({ id: newId(), title: `Tema ${u.topics.length + 1}` });
    await updateDoc(doc(db, "books", book.id, "units", u.id), { topics: u.topics });
  }
  if (act === "t-del") {
    const list = itemsOf(items, u.id, t.id);
    if (!confirm(`¿Borrar el tema "${t.title}"${list.length ? ` y sus ${list.length} contenidos` : ""}?`)) return;
    const b = writeBatch(db);
    list.forEach(i => b.delete(doc(db, "books", book.id, "items", i.id)));
    u.topics = u.topics.filter(x => x.id !== t.id);
    b.update(doc(db, "books", book.id, "units", u.id), { topics: u.topics });
    await b.commit();
    items = items.filter(i => !list.includes(i));
  }
  if (act === "i-up" || act === "i-down") {
    const list = itemsOf(items, u.id, t.id), k = list.indexOf(it);
    const other = list[k + (act === "i-up" ? -1 : 1)];
    const b = writeBatch(db);
    b.update(doc(db, "books", book.id, "items", it.id), { order: other.order });
    b.update(doc(db, "books", book.id, "items", other.id), { order: it.order });
    await b.commit();
    [it.order, other.order] = [other.order, it.order];
  }
  if (act === "i-del") {
    if (!confirm(`¿Borrar "${it.title}"?`)) return;
    await deleteDoc(doc(db, "books", book.id, "items", it.id));
    items = items.filter(x => x !== it);
  }
  if (act === "i-add") return openItemDialog(u, t, null);
  if (act === "i-edit") return openItemDialog(u, t, it);
  delete cache[book.id];
  renderUnits();
});

// ---------- Formulario de contenido ----------
let dlgCtx = null;
const HINTS = {
  material: "Comparte el archivo de Drive como “Cualquier persona con el enlace”. PDFs, Docs y presentaciones se abren dentro de Key City.",
  video: "YouTube o Drive. Se reproduce dentro de Key City.",
  audio: "Drive o un enlace directo a .mp3.",
  game: "Para que el juego se abra dentro de Key City, usa el enlace de “Insertar / Embed” (Wordwall, Quizlet, Genially, LearningApps…). Si no, se abrirá en otra pestaña."
};

function syncDialogType() {
  const type = $("i-type").value;
  $("i-url-wrap").hidden = type === "practice";
  $("i-practice-wrap").hidden = type !== "practice";
  $("i-hint").textContent = type === "practice"
    ? (practices.length ? "Al publicarla para un grupo, también aparece en La Escuela de ese grupo." : "Primero crea una práctica en 📝 Exámenes (tipo “Práctica”).")
    : HINTS[type];
}
$("i-type").onchange = syncDialogType;

function openItemDialog(u, t, it) {
  dlgCtx = { u, t, it };
  $("i-heading").textContent = it ? "Editar contenido" : "Nuevo contenido";
  $("i-where").textContent = `${u.title} › ${t.title}`;
  $("i-type").value = it?.type ?? "material";
  $("i-title").value = it?.title ?? "";
  $("i-url").value = it?.url ?? "";
  $("i-desc").value = it?.description ?? "";
  $("i-practice").innerHTML = practices.map(p => `<option value="${p.id}">${esc(p.title)} · ${esc(p.unit)}</option>`).join("") || `<option value="">No hay prácticas</option>`;
  if (it?.examId) $("i-practice").value = it.examId;
  $("i-error").textContent = "";
  syncDialogType();
  $("item-dialog").showModal();
}
$("i-cancel").onclick = () => $("item-dialog").close();

$("item-form").addEventListener("submit", async e => {
  e.preventDefault();
  const { u, t, it } = dlgCtx;
  const type = $("i-type").value;
  const data = { type, unitId: u.id, topicId: t.id, description: $("i-desc").value.trim() };
  if (type === "practice") {
    const p = practices.find(x => x.id === $("i-practice").value);
    if (!p) return ($("i-error").textContent = "Elige una práctica.");
    data.examId = p.id;
    data.url = "";
    data.title = $("i-title").value.trim() || p.title;
  } else {
    data.url = $("i-url").value.trim();
    data.title = $("i-title").value.trim();
    if (!data.title) return ($("i-error").textContent = "Escribe un título.");
    if (!/^https?:\/\//.test(data.url)) return ($("i-error").textContent = "Pega un link que empiece con https://");
    data.examId = deleteField();
  }
  try {
    if (it) {
      await updateDoc(doc(db, "books", book.id, "items", it.id), data);
      Object.assign(it, data, { examId: type === "practice" ? data.examId : undefined });
    } else {
      const list = itemsOf(items, u.id, t.id);
      const order = list.length ? Math.max(...list.map(i => i.order)) + 1 : 1;
      if (type !== "practice") delete data.examId;
      const ref = await addDoc(collection(db, "books", book.id, "items"), { ...data, order, publishedTo: [], createdAt: serverTimestamp() });
      items.push({ id: ref.id, ...data, order, publishedTo: [] });
    }
    delete cache[book.id];
    $("item-dialog").close();
    renderUnits();
  } catch (err) {
    console.error(err);
    $("i-error").textContent = "No se pudo guardar. Revisa tu conexión y las reglas de Firestore.";
  }
});

// =============== PUBLICAR POR GRUPO ===============
function renderPublishSelectors() {
  const keep = $("p-group").value;
  $("p-group").innerHTML = groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("") || `<option value="">Primero crea grupos</option>`;
  if (keep && groups.some(g => g.id === keep)) $("p-group").value = keep;
  $("p-book").innerHTML = `<option value="">— Sin libro —</option>` + books.map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join("");
}

$("p-group").onchange = renderPublish;
$("p-book").onchange = async () => {
  const g = groups.find(x => x.id === $("p-group").value);
  if (!g) return;
  const next = $("p-book").value;
  if (g.bookId && !confirm(`¿Cambiar el libro de ${g.name}? Lo que publicaste del libro anterior dejará de verse (no se borra).`)) {
    $("p-book").value = g.bookId; return;
  }
  await updateDoc(doc(db, "groups", g.id), { bookId: next || deleteField() });
  g.bookId = next || undefined;
  renderPublish();
};

async function renderPublish() {
  const g = groups.find(x => x.id === $("p-group").value);
  if (!g) { $("p-tree").innerHTML = ""; $("p-summary").textContent = ""; return; }
  $("p-book").value = g.bookId || "";
  if (!g.bookId) {
    $("p-summary").textContent = "Elige qué libro lleva este grupo.";
    $("p-tree").innerHTML = "";
    return;
  }
  $("p-tree").innerHTML = `<p class="muted">Cargando…</p>`;
  const { units: us, items: its } = await loadBook(g.bookId);
  const pub = its.filter(i => i.publishedTo.includes(g.id)).length;
  $("p-summary").innerHTML = `<strong>${pub}</strong> de ${its.length} contenidos publicados para ${esc(g.name)}.`;
  const on = i => i.publishedTo.includes(g.id);
  const btns = (list, scope) => list.length ? `
    <button class="btn btn-sm" data-bulk="on" data-scope="${scope}" ${list.every(on) ? "disabled" : ""}>Publicar todo</button>
    <button class="btn btn-sm btn-ghost" data-bulk="off" data-scope="${scope}" ${!list.some(on) ? "disabled" : ""}>Ocultar todo</button>` : "";

  $("p-tree").innerHTML = us.map((u, ui) => {
    const uItems = its.filter(i => i.unitId === u.id);
    return `<div class="card p-unit">
      <div class="p-unit-head"><span class="unit-badge">Unidad ${ui + 1}</span><h3>${esc(u.title)}</h3>
        <span class="muted small">${uItems.filter(on).length}/${uItems.length}</span><span class="spacer"></span>${btns(uItems, `u:${u.id}`)}</div>
      ${u.topics.map(t => {
        const tItems = itemsOf(its, u.id, t.id);
        return `<div class="p-topic">
          <div class="p-topic-head"><strong>${esc(t.title)}</strong><span class="spacer"></span>${btns(tItems, `t:${u.id}:${t.id}`)}</div>
          ${tItems.map(i => `<label class="p-item ${on(i) ? "on" : ""}">
              <input type="checkbox" data-item="${i.id}" ${on(i) ? "checked" : ""}>
              <span class="b-icon">${TYPES[i.type]?.icon ?? "📄"}</span>
              <span class="grow">${esc(i.title)}</span>
              <span class="p-state">${on(i) ? "Publicado" : "Oculto"}</span>
            </label>`).join("") || `<p class="muted tiny">Sin contenidos.</p>`}
        </div>`;
      }).join("")}
    </div>`;
  }).join("") || `<p class="muted">Este libro aún no tiene unidades. Agrégalas en “Biblioteca de libros”.</p>`;
}

async function setPublished(list, groupId, publish) {
  const g = groups.find(x => x.id === groupId);
  const b = writeBatch(db);
  for (const i of list) {
    b.update(doc(db, "books", g.bookId, "items", i.id), { publishedTo: publish ? arrayUnion(groupId) : arrayRemove(groupId) });
    // Las prácticas también se abren (o se ocultan) en La Escuela de ese grupo
    if (i.type === "practice" && i.examId) {
      b.update(doc(db, "exams", i.examId), publish
        ? { groupIds: arrayUnion(groupId), visibleTo: arrayUnion(groupId), status: "open" }
        : { groupIds: arrayRemove(groupId), visibleTo: arrayRemove(groupId) });
    }
  }
  await b.commit();
  for (const i of list) {
    i.publishedTo = publish ? [...new Set([...i.publishedTo, groupId])] : i.publishedTo.filter(x => x !== groupId);
  }
}

$("p-tree").addEventListener("change", async e => {
  const id = e.target.dataset.item;
  if (!id) return;
  const g = groups.find(x => x.id === $("p-group").value);
  const it = cache[g.bookId].items.find(x => x.id === id);
  e.target.disabled = true;
  try { await setPublished([it], g.id, e.target.checked); }
  catch (err) { console.error(err); alert("No se pudo cambiar. Intenta de nuevo."); }
  renderPublish();
});

$("p-tree").addEventListener("click", async e => {
  const { bulk, scope } = e.target.dataset;
  if (!bulk) return;
  const g = groups.find(x => x.id === $("p-group").value);
  const its = cache[g.bookId].items;
  const [kind, uId, tId] = scope.split(":");
  const list = its.filter(i => i.unitId === uId && (kind === "u" || i.topicId === tId))
    .filter(i => i.publishedTo.includes(g.id) !== (bulk === "on"));
  if (!list.length) return;
  e.target.disabled = true;
  try { await setPublished(list, g.id, bulk === "on"); }
  catch (err) { console.error(err); alert("No se pudo cambiar. Intenta de nuevo."); }
  renderPublish();
});

loadBase().then(() => {
  // Desde Mis clases: libros.html?grupo=<id> abre "Publicar por grupo" con esa clase
  const g = new URLSearchParams(location.search).get("grupo");
  if (g && groups.some(x => x.id === g)) {
    document.querySelector('.tabs button[data-tab="publish"]')?.click();
    $("p-group").value = g;
    renderPublish();
  }
}).catch(err => { console.error(err); alert("No se pudieron cargar los libros. Revisa las reglas de Firestore."); });
