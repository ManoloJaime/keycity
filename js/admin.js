import { auth, db, firebaseConfig, USER_DOMAIN, SITE_NAME, requireRole, logout, applySiteName, esc } from "./firebase.js?v=81d3fda6";
import { mountTeacherNav, refreshTeacherNav, setNavActive, avatarCircle, fetchLook } from "./profe-nav.js?v=4b5564c8";
import { gradeAttempt } from "./grading.js?v=c8c985a1";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signOut, EmailAuthProvider, reauthenticateWithCredential, updatePassword } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, deleteField,
  serverTimestamp, query, where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";

const { user: me, profile: myProfile } = await requireRole("teacher");
applySiteName();
document.getElementById("logout").onclick = logout;
const pref = k => { try { return localStorage.getItem("kc-" + k); } catch (e) { return null; } };
const setPref = (k, v) => { try { localStorage.setItem("kc-" + k, v); } catch (e) { /* sin almacenamiento */ } };

// Al entrar desde el inicio de sesión: si así lo configuraste, directo a La Plaza
if (!location.hash && pref("start") === "plaza" && /index\.html|\/$/.test(document.referrer)) location.replace("plaza.html");

mountTeacherNav({ user: me, profile: myProfile, active: "clases" });

// Segunda instancia de Auth: crea cuentas sin cerrar la sesión del profesor
const creatorAuth = getAuth(initializeApp(firebaseConfig, "creator"));

const $ = id => document.getElementById(id);
let groups = [], students = [], materials = [], books = [], exams = [];
const bookData = {}; // bookId → { units, items }
const groupName = id => groups.find(g => g.id === id)?.name ?? "Sin grupo";
const sortEs = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- Vistas: #clases · #clase/<id> · #perfil · #alumnos[/<grupo>] · #extras ----------
const VIEWS = ["clases", "clase", "perfil", "alumnos", "extras"];
const SUB = { clases: "Mis clases", clase: "Mis clases", perfil: "Mi perfil", alumnos: "Alumnos", extras: "Extras" };
function route() {
  let [view, arg] = decodeURIComponent(location.hash.slice(1)).split("/");
  if (!VIEWS.includes(view)) view = "clases";
  VIEWS.forEach(v => ($(`view-${v}`).hidden = v !== view));
  setNavActive(view === "clase" ? "clases" : view);
  $("top-sub").textContent = `Ayuntamiento · ${SUB[view]}`;
  if (view === "clase") renderClass(arg);
  if (view === "perfil") renderProfile();
  if (view === "alumnos" && arg && groups.some(g => g.id === arg)) {
    $("new-group").value = arg; $("filter-group").value = arg; renderStudents();
  }
  window.scrollTo({ top: 0 });
}
addEventListener("hashchange", route);

// ---------- Carga ----------
async function loadAll() {
  const [g, s, m, b, e] = await Promise.all([
    getDocs(collection(db, "groups")),
    getDocs(query(collection(db, "users"), where("role", "==", "student"))),
    getDocs(collection(db, "materials")),
    getDocs(collection(db, "books")),
    getDocs(collection(db, "exams"))
  ]);
  groups = g.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortEs(a.name, b.name));
  students = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortEs(a.displayName, b.displayName));
  materials = m.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => sortEs(a.unit, b.unit) || (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  books = b.docs.map(d => ({ id: d.id, ...d.data() }));
  exams = e.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  // Unidades y contenidos de los libros que usan tus clases (para el avance)
  await Promise.all([...new Set(groups.map(x => x.bookId).filter(Boolean))].map(loadBook));
  renderClasses(); renderGroupControls(); renderStudents(); renderMaterials();
  route();
}
async function loadBook(id) {
  const [u, i] = await Promise.all([getDocs(collection(db, "books", id, "units")), getDocs(collection(db, "books", id, "items"))]);
  bookData[id] = {
    units: u.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    items: i.docs.map(d => ({ id: d.id, publishedTo: [], ...d.data() }))
  };
}

// Avance de una clase en su libro: contenidos publicados y la última unidad en la que ya hay algo
function progressOf(g) {
  const bd = g.bookId && bookData[g.bookId];
  if (!bd) return null;
  const on = i => (i.publishedTo || []).includes(g.id);
  const units = bd.units.map((u, n) => {
    const its = bd.items.filter(i => i.unitId === u.id);
    return { ...u, n: n + 1, total: its.length, pub: its.filter(on).length };
  });
  const pub = bd.items.filter(on).length, total = bd.items.length;
  const now = [...units].reverse().find(u => u.pub > 0) || null;
  return { units, pub, total, pct: total ? Math.round((pub / total) * 100) : 0, now };
}
const bookOf = g => books.find(b => b.id === g.bookId);
const studentsOf = id => students.filter(s => s.groupId === id && s.active);

// ---------- Mis clases ----------
function renderClasses() {
  const first = (myProfile.displayName || "").split(" ")[0];
  $("hello").textContent = first ? `Hola, ${first} 👋` : "Mis clases";
  const activeStudents = students.filter(s => s.active).length;
  $("hello-sub").textContent = `${plural(groups.length, "clase", "clases")} · ${plural(activeStudents, "alumno", "alumnos")}`;
  $("class-grid").innerHTML = groups.map(g => {
    const b = bookOf(g), p = progressOf(g), n = studentsOf(g.id).length;
    return `<div class="class-card" role="link" tabindex="0" data-open="${g.id}" style="--bc:${esc(b?.color || "#16794a")}">
      <div class="cc-top"><h2>${esc(g.name)}</h2><div class="cc-book">${b ? "📖 " + esc(b.title) : "Sin libro asignado"}</div></div>
      <div class="cc-body">
        <div class="cc-stats"><span>👥 <b>${n}</b> ${n === 1 ? "alumno" : "alumnos"}</span>${p ? `<span>📈 <b>${p.pct}%</b> del libro</span>` : ""}</div>
        ${p ? `<div class="bar" title="${p.pub} de ${p.total} contenidos publicados"><span style="--p:${p.pct}%"></span></div>
          <div class="cc-where">${p.now ? `Van en la unidad ${p.now.n}: ${esc(p.now.title || "")}` : "Aún no publicas contenidos del libro"}</div>` : ""}
        <div class="cc-actions">
          <a class="btn btn-sm btn-call" href="envivo.html?grupo=${encodeURIComponent(g.id)}">📹 Iniciar llamada</a>
          <span class="btn btn-sm">Abrir →</span>
        </div>
      </div>
    </div>`;
  }).join("") + `<div class="class-card class-new">
      <form id="group-form"><h2>+ Nueva clase</h2>
        <input id="group-name" placeholder="Nombre, ej. 2°B" required maxlength="40" aria-label="Nombre de la clase nueva">
        <button class="btn btn-primary">Crear clase</button></form>
    </div>`;
}
const openCard = e => {
  if (e.target.closest("a, button, input, form")) return;
  const c = e.target.closest("[data-open]");
  if (c) location.hash = "clase/" + c.dataset.open;
};
$("class-grid").addEventListener("click", openCard);
$("class-grid").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("[data-open]")) openCard(e); });
$("class-grid").addEventListener("submit", async e => {
  if (e.target.id !== "group-form") return;
  e.preventDefault();
  const name = $("group-name").value.trim();
  if (!name) return;
  e.target.querySelector("button").disabled = true;
  await addDoc(collection(db, "groups"), { name, createdAt: serverTimestamp() });
  loadAll();
});

// ---------- Una clase ----------
let current = null;
function renderClass(id) {
  const g = groups.find(x => x.id === id);
  if (!g) { location.hash = "clases"; return; }
  current = g;
  const b = bookOf(g), p = progressOf(g), list = students.filter(s => s.groupId === id);
  const act = list.filter(s => s.active);
  $("view-clase").style.setProperty("--bc", b?.color || "#16794a");
  $("class-hero").innerHTML = `<div class="grow"><h1>${esc(g.name)}</h1>
      <p>${plural(act.length, "alumno", "alumnos")} · ${b ? "📖 " + esc(b.title) : "sin libro"}${p ? ` · ${p.pct}% del libro` : ""}</p></div>
    <a class="btn btn-call" href="envivo.html?grupo=${encodeURIComponent(g.id)}">📹 Iniciar llamada</a>`;

  // Libro y avance
  $("c-book-link").href = `libros.html?grupo=${encodeURIComponent(g.id)}`;
  $("c-book").innerHTML = !b ? `<p class="muted">Esta clase aún no tiene libro. Asígnalo en <a href="libros.html?grupo=${encodeURIComponent(g.id)}">📖 Libros → Publicar por grupo</a>.</p>`
    : !p.units.length ? `<p class="muted">El libro ${esc(b.title)} aún no tiene unidades.</p>`
    : `<p class="muted small">${p.pub} de ${p.total} contenidos publicados para esta clase.</p>` + p.units.map(u => {
        const pct = u.total ? Math.round((u.pub / u.total) * 100) : 0;
        return `<div class="unit-prog ${p.now?.id === u.id ? "now" : ""}"><span class="u-n">Unidad ${u.n}</span><span class="u-t">${esc(u.title || "")}</span>
          <span class="u-c">${u.pub}/${u.total}</span><span></span><div class="bar"><span style="--p:${pct}%"></span></div></div>`;
      }).join("");

  // Alumnos
  $("c-add-students").href = `#alumnos/${encodeURIComponent(g.id)}`;
  $("c-students").innerHTML = list.length ? `<div class="mini-list">${list.sort((a, b) => (b.active - a.active) || sortEs(a.displayName, b.displayName)).map(s => `
      <div class="mini-row ${s.active ? "" : "off"}"><div class="grow"><strong>${esc(s.displayName)}</strong>
        <div class="meta mono">${esc(s.username)}${s.active ? "" : " · desactivada"}</div></div></div>`).join("")}</div>
      <p style="margin:.6em 0 0"><a href="#alumnos/${encodeURIComponent(g.id)}">Administrar alumnos (contraseñas, mover, desactivar) →</a></p>`
    : `<p class="muted">Esta clase aún no tiene alumnos.</p>`;

  // Clase
  $("c-name").value = g.name;
  $("c-delete").disabled = list.length > 0;
  $("c-del-note").textContent = list.length ? "Para eliminarla, primero mueve a sus alumnos a otra clase (en Alumnos)." : "";

  renderClassExams(g, act);
}

// Exámenes y prácticas de la clase, con cuántos presentaron y su promedio
async function renderClassExams(g, act) {
  const box = $("c-exams");
  const list = exams.filter(x => (x.groupIds || []).includes(g.id));
  if (!list.length) { box.innerHTML = `<p class="muted">Esta clase aún no tiene exámenes ni prácticas.</p>`; return; }
  box.innerHTML = `<p class="muted">Calculando calificaciones…</p>`;
  const ids = new Set(act.map(s => s.id));
  const STATUS = { draft: "Borrador", open: "Abierto", closed: "Cerrado" };
  const rows = await Promise.all(list.map(async x => {
    let stat = "";
    if (x.status !== "draft") {
      try {
        const [k, at] = await Promise.all([getDoc(doc(db, "examKeys", x.id)), getDocs(query(collection(db, "attempts"), where("examId", "==", x.id)))]);
        const key = k.data() || {};
        const mine = at.docs.map(d => d.data()).filter(a => ids.has(a.uid));
        const scores = mine.map(a => { const r = gradeAttempt(x.questions || [], key.answers || {}, a.answers || {}, key.overrides?.[a.uid] || {}); return r.total ? r.points / r.total : 0; });
        const avg = scores.length ? Math.round((scores.reduce((s, v) => s + v, 0) / scores.length) * 100) : null;
        stat = `<span class="score" title="Promedio de la clase">${avg == null ? "—" : avg + "%"}</span>`;
        x._done = `${mine.length} de ${act.length} presentaron`;
      } catch (e) { console.warn(e); }
    }
    return `<div class="mini-row"><div class="grow"><strong>${x.mode === "exam" ? "📝" : "🎯"} ${esc(x.title)}</strong>
        <div class="meta">${esc(x.unit || "")}${x._done ? " · " + x._done : ""}</div></div>
      <span class="pill ${x.status}">${STATUS[x.status] || x.status}</span>${stat}
      ${x.status !== "draft" ? `<a class="btn btn-sm" href="profe-examenes.html?resultados=${encodeURIComponent(x.id)}">Ver</a>` : `<a class="btn btn-sm" href="profe-examenes.html">Editar</a>`}</div>`;
  }));
  if (current?.id === g.id) box.innerHTML = `<div class="mini-list">${rows.join("")}</div>`;
}

$("c-rename").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("c-name").value.trim();
  if (!current || !name || name === current.name) return;
  await updateDoc(doc(db, "groups", current.id), { name });
  loadAll();
});
$("c-delete").onclick = async () => {
  if (!current || !confirm(`¿Eliminar la clase ${current.name}?`)) return;
  await deleteDoc(doc(db, "groups", current.id));
  location.hash = "clases";
  loadAll();
};

// ---------- Mi perfil ----------
let draft = null;
function renderProfile() {
  draft = { displayName: myProfile.displayName || "", photoMode: myProfile.photoMode || (myProfile.photo ? "photo" : "avatar"), photo: myProfile.photo || "" };
  $("pf-name").value = draft.displayName;
  $("pf-email").value = me.email || "";
  document.querySelectorAll("[name=pf-mode]").forEach(r => (r.checked = r.value === draft.photoMode));
  drawCircle();
  $("pf-msg").textContent = ""; $("pw-msg").textContent = "";
  $("cfg-fold").checked = document.body.classList.contains("tnav-collapsed");
  $("cfg-start").checked = pref("start") === "plaza";
  fetchLook(me.uid).then(drawCircle).catch(() => {});
}
const drawCircle = () => ($("pf-circle").innerHTML = avatarCircle({ ...draft, photo: draft.photoMode === "photo" ? draft.photo : "" }, me.uid, 120));
document.querySelectorAll("[name=pf-mode]").forEach(r => (r.onchange = () => {
  draft.photoMode = r.value;
  if (r.value === "photo" && !draft.photo) $("pf-file").click();
  drawCircle();
}));
// La foto se recorta en cuadro y se reduce (256 px) para que pese poco
$("pf-file").onchange = async e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const url = URL.createObjectURL(f);
    const im = new Image(); im.src = url; await im.decode(); URL.revokeObjectURL(url);
    const side = Math.min(im.naturalWidth, im.naturalHeight), c = document.createElement("canvas");
    c.width = c.height = 256;
    c.getContext("2d").drawImage(im, (im.naturalWidth - side) / 2, (im.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
    let data = c.toDataURL("image/webp", 0.85);
    if (!data.startsWith("data:image/webp")) data = c.toDataURL("image/jpeg", 0.85);
    draft.photo = data; draft.photoMode = "photo";
    document.querySelectorAll("[name=pf-mode]").forEach(r => (r.checked = r.value === "photo"));
    drawCircle();
    $("pf-msg").textContent = "Foto lista: dale Guardar perfil.";
  } catch (err) { console.warn(err); $("pf-msg").textContent = "No se pudo abrir esa imagen."; }
};
$("pf-form").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("pf-name").value.trim().slice(0, 40);
  if (!name) return;
  const btn = e.target.querySelector("button.btn-primary");
  btn.disabled = true;
  try {
    const data = { displayName: name, photoMode: draft.photoMode, photo: draft.photo || deleteField() };
    await updateDoc(doc(db, "users", me.uid), data);
    Object.assign(myProfile, { displayName: name, photoMode: draft.photoMode, photo: draft.photo || undefined });
    refreshTeacherNav(myProfile, me.uid);
    renderClasses();
    $("pf-msg").textContent = "✅ Perfil guardado.";
  } catch (err) {
    console.error(err);
    $("pf-msg").textContent = "No se pudo guardar (" + (err.code || err.message) + ").";
  } finally { btn.disabled = false; }
});
$("pw-form").addEventListener("submit", async e => {
  e.preventDefault();
  const msg = $("pw-msg"), old = $("pw-old").value, nw = $("pw-new").value;
  if (nw !== $("pw-new2").value) { msg.textContent = "Las contraseñas nuevas no coinciden."; return; }
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  try {
    await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, old));
    await updatePassword(auth.currentUser, nw);
    e.target.reset();
    msg.textContent = "✅ Contraseña cambiada.";
  } catch (err) {
    console.warn(err);
    msg.textContent = { "auth/invalid-credential": "La contraseña actual no es correcta.", "auth/wrong-password": "La contraseña actual no es correcta.",
      "auth/weak-password": "La nueva es muy débil: usa al menos 8 caracteres.", "auth/too-many-requests": "Demasiados intentos; espera unos minutos." }[err.code]
      || "No se pudo cambiar (" + (err.code || err.message) + ").";
  } finally { btn.disabled = false; }
});
$("cfg-fold").onchange = e => {
  document.body.classList.toggle("tnav-collapsed", e.target.checked);
  setPref("tnav", e.target.checked ? "1" : "0");
  document.querySelector(".tnav-fold span").textContent = e.target.checked ? "»" : "«";
};
$("cfg-start").onchange = e => setPref("start", e.target.checked ? "plaza" : "");

function renderGroupControls() {
  const opts = groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
  const keepNew = $("new-group").value, keepFilter = $("filter-group").value;
  $("new-group").innerHTML = opts || `<option value="">Primero crea una clase</option>`;
  $("filter-group").innerHTML = `<option value="">Todas</option>` + opts;
  if (keepNew) $("new-group").value = keepNew;
  $("filter-group").value = keepFilter;
  const checked = new Set([...document.querySelectorAll("#m-groups input:checked")].map(i => i.value));
  $("m-groups").innerHTML = groups.map(g =>
    `<label><input type="checkbox" value="${g.id}" ${checked.has(g.id) ? "checked" : ""}> ${esc(g.name)}</label>`).join("")
    || `<span class="muted">Primero crea una clase.</span>`;
}

// ---------- Alumnos: generar cuentas ----------
const WORDS = ["tigre","nube","cohete","pizza","delfin","lobo","mango","rayo","panda","volcan",
  "cometa","jaguar","limon","faro","robot","koala","taco","planeta","pulpo","trueno"];
const rnd = n => Math.floor(Math.random() * n);
const clean = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z\s]/g, "").trim();

function makeUsername(name, taken) {
  const p = clean(name).split(/\s+/).filter(Boolean);
  const base = ((p[0] ?? "alumno") + (p[1]?.[0] ?? "")).slice(0, 12);
  let u;
  do { u = base + (10 + rnd(90)); } while (taken.has(u));
  taken.add(u);
  return u;
}
const makePassword = () => WORDS[rnd(WORDS.length)] + (100 + rnd(900));

let pending = [];

$("preview-btn").onclick = () => {
  const groupId = $("new-group").value;
  const names = $("new-names").value.split("\n").map(s => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (!groupId) { $("preview").innerHTML = `<p class="error">Primero crea una clase.</p>`; return; }
  if (!names.length) { $("preview").innerHTML = `<p class="error">Escribe al menos un nombre.</p>`; return; }
  const taken = new Set(students.map(s => s.username));
  pending = names.map(n => ({ displayName: n, username: makeUsername(n, taken), password: makePassword(), groupId, status: "" }));
  renderPreview(false);
};

function renderPreview(done) {
  const rows = pending.map((r, i) => `<tr>
    <td>${esc(r.displayName)}</td>
    <td>${done ? `<span class="mono">${esc(r.username)}</span>` : `<input class="mono" data-u="${i}" value="${esc(r.username)}" pattern="[a-z0-9]{3,20}">`}</td>
    <td class="mono">${esc(r.password)}</td>
    <td>${r.status === "ok" ? `<span class="status-ok">✓ creada</span>` : r.status ? `<span class="status-err">${esc(r.status)}</span>` : ""}</td>
  </tr>`).join("");
  $("preview").innerHTML = `
    <table><thead><tr><th>Nombre</th><th>Usuario</th><th>Contraseña</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    ${done
      ? `<div class="notice"><strong>Guarda o imprime esta lista ahora.</strong> Las contraseñas no se guardan en ningún lado.</div>
         <div class="actions"><button id="print-btn" class="btn btn-primary">🖨️ Imprimir tarjetas</button>
         <button id="csv-btn" class="btn">Descargar CSV</button></div>`
      : `<div class="actions"><button id="create-btn" class="btn btn-primary">Crear ${pending.length} cuenta${pending.length === 1 ? "" : "s"} en ${esc(groupName(pending[0].groupId))}</button></div>`}`;
}

$("preview").addEventListener("input", e => {
  const i = e.target.dataset.u;
  if (i !== undefined) pending[i].username = e.target.value.trim().toLowerCase();
});

$("preview").addEventListener("click", async e => {
  if (e.target.id === "create-btn") createAccounts(e.target);
  if (e.target.id === "print-btn") printCards();
  if (e.target.id === "csv-btn") downloadCsv();
});

async function createAccounts(btn) {
  const bad = pending.find(r => !/^[a-z0-9]{3,20}$/.test(r.username));
  if (bad) { alert(`Usuario no válido: "${bad.username}". Solo minúsculas y números (3 a 20).`); return; }
  btn.disabled = true;
  for (let i = 0; i < pending.length; i++) {
    const r = pending[i];
    btn.textContent = `Creando ${i + 1} de ${pending.length}…`;
    try {
      const cred = await createUserWithEmailAndPassword(creatorAuth, `${r.username}@${USER_DOMAIN}`, r.password);
      await setDoc(doc(db, "users", cred.user.uid), {
        username: r.username, displayName: r.displayName, role: "student",
        groupId: r.groupId, active: true, createdAt: serverTimestamp()
      });
      r.status = "ok";
    } catch (ex) {
      console.error(ex);
      r.status = ex.code === "auth/email-already-in-use" ? "ese usuario ya existe" : "error, intenta de nuevo";
    } finally {
      await signOut(creatorAuth).catch(() => {});
    }
  }
  renderPreview(true);
  $("new-names").value = "";
  loadAll();
}

function printCards() {
  $("print-area").innerHTML = pending.filter(r => r.status === "ok").map(r => `
    <div class="cred"><b>${esc(SITE_NAME)}</b>${esc(r.displayName)} · ${esc(groupName(r.groupId))}<br>
    Usuario: <span class="mono">${esc(r.username)}</span><br>Contraseña: <span class="mono">${esc(r.password)}</span></div>`).join("");
  window.print();
}

function downloadCsv() {
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  const csv = "﻿Nombre,Usuario,Contraseña,Grupo\n" + pending.filter(r => r.status === "ok")
    .map(r => [r.displayName, r.username, r.password, groupName(r.groupId)].map(q).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `cuentas-${groupName(pending[0].groupId).replace(/[^\w-]+/g, "_")}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Alumnos: lista ----------
$("filter-group").onchange = renderStudents;

function renderStudents() {
  const f = $("filter-group").value;
  const list = students.filter(s => !f || s.groupId === f);
  const opts = id => groups.map(g => `<option value="${g.id}" ${g.id === id ? "selected" : ""}>${esc(g.name)}</option>`).join("");
  $("student-list").innerHTML = list.length ? list.map(s => `
    <div class="item ${s.active ? "" : "inactive"}">
      <div class="grow"><strong>${esc(s.displayName)}</strong>
        <div class="meta mono">${esc(s.username)}${s.active ? "" : " · desactivada"}</div></div>
      <select data-move="${s.id}" aria-label="Grupo">${opts(s.groupId)}</select>
      <button class="btn btn-sm" data-reset="${s.id}" title="Cambiar contraseña">🔑 Contraseña</button>
      <button class="btn btn-sm ${s.active ? "btn-danger" : ""}" data-toggle="${s.id}">${s.active ? "Desactivar" : "Activar"}</button>
    </div>`).join("") : `<p class="muted">No hay alumnos aquí.</p>`;
}

// ---------- Cambiar la contraseña de un alumno (vía el Apps Script común de la escuela) ----------
$("student-list").addEventListener("click", async e => {
  const id = e.target.dataset.reset;
  if (!id) return;
  const s = students.find(x => x.id === id);
  const pw = makePassword();
  if (!confirm(`¿Darle a ${s.displayName} una contraseña nueva? La anterior dejará de funcionar.`)) return;
  const btn = e.target;
  btn.disabled = true;
  btn.textContent = "Cambiando…";
  try {
    const cfg = (await getDoc(doc(db, "config", "sheets"))).data();
    if (!cfg?.url) throw new Error("Primero conecta el Apps Script de la escuela en 📝 Exámenes → Resultados → 📊 Google Sheets.");
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ key: cfg.key, action: "resetPassword", idToken: await auth.currentUser.getIdToken(), studentUid: id, newPassword: pw })
    });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error || "Error en Apps Script");
    showNewPassword(s, pw);
  } catch (err) {
    console.error(err);
    alert(`No se pudo cambiar la contraseña.\n\n${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "🔑 Contraseña";
  }
});

function showNewPassword(s, pw) {
  const box = document.createElement("div");
  box.className = "notice";
  box.innerHTML = `✅ Nueva contraseña de <strong>${esc(s.displayName)}</strong>: usuario <span class="mono">${esc(s.username)}</span> · contraseña <span class="mono"><strong>${esc(pw)}</strong></span>
    <div class="actions"><button class="btn btn-sm btn-primary">🖨️ Imprimir tarjeta</button></div>`;
  box.querySelector("button").onclick = () => {
    $("print-area").innerHTML = `<div class="cred"><b>${esc(SITE_NAME)}</b>${esc(s.displayName)} · ${esc(groupName(s.groupId))}<br>
      Usuario: <span class="mono">${esc(s.username)}</span><br>Contraseña: <span class="mono">${esc(pw)}</span></div>`;
    window.print();
  };
  $("student-list").before(box);
}

$("student-list").addEventListener("change", async e => {
  const id = e.target.dataset.move;
  if (!id) return;
  await updateDoc(doc(db, "users", id), { groupId: e.target.value });
  loadAll();
});

$("student-list").addEventListener("click", async e => {
  const id = e.target.dataset.toggle;
  if (!id) return;
  const s = students.find(x => x.id === id);
  await updateDoc(doc(db, "users", id), { active: !s.active });
  loadAll();
});

// ---------- Materiales ----------
let editingId = null;
const TYPE_ICON = { pdf: "📄", video: "🎬", audio: "🎧", link: "🔗" };

function renderMaterials() {
  $("units").innerHTML = [...new Set(materials.map(m => m.unit))].map(u => `<option value="${esc(u)}">`).join("");
  $("material-list").innerHTML = materials.length ? materials.map(m => `
    <div class="item">
      <div class="grow"><strong>${TYPE_ICON[m.type] ?? "🔗"} ${esc(m.title)}</strong>
        <div class="meta">${esc(m.unit)} · ${m.groupIds.map(groupName).map(esc).join(", ")}</div></div>
      <a class="btn btn-sm" href="${esc(m.url)}" target="_blank" rel="noopener">Ver</a>
      <button class="btn btn-sm" data-edit="${m.id}">Editar</button>
      <button class="btn btn-danger btn-sm" data-del="${m.id}">Borrar</button>
    </div>`).join("") : `<p class="muted">Aún no hay materiales.</p>`;
}

function resetMaterialForm() {
  editingId = null;
  $("material-form").reset();
  document.querySelectorAll("#m-groups input").forEach(i => (i.checked = false));
  $("material-form-title").textContent = "Nuevo material extra";
  $("m-cancel").hidden = true;
  $("m-error").textContent = "";
}
$("m-cancel").onclick = resetMaterialForm;

$("material-form").addEventListener("submit", async e => {
  e.preventDefault();
  const groupIds = [...document.querySelectorAll("#m-groups input:checked")].map(i => i.value);
  if (!groupIds.length) { $("m-error").textContent = "Elige al menos un grupo."; return; }
  const data = {
    title: $("m-title").value.trim(), unit: $("m-unit").value.trim(), type: $("m-type").value,
    url: $("m-url").value.trim(), description: $("m-desc").value.trim(), groupIds,
    updatedAt: serverTimestamp()
  };
  if (editingId) await updateDoc(doc(db, "materials", editingId), data);
  else await addDoc(collection(db, "materials"), { ...data, createdAt: serverTimestamp() });
  resetMaterialForm();
  loadAll();
});

$("material-list").addEventListener("click", async e => {
  const { edit, del } = e.target.dataset;
  if (edit) {
    const m = materials.find(x => x.id === edit);
    editingId = edit;
    $("m-title").value = m.title; $("m-unit").value = m.unit; $("m-type").value = m.type;
    $("m-url").value = m.url; $("m-desc").value = m.description ?? "";
    document.querySelectorAll("#m-groups input").forEach(i => (i.checked = m.groupIds.includes(i.value)));
    $("material-form-title").textContent = "Editar material";
    $("m-cancel").hidden = false;
    $("material-form").scrollIntoView({ behavior: "smooth" });
  }
  if (del && confirm("¿Borrar este material?")) {
    await deleteDoc(doc(db, "materials", del));
    loadAll();
  }
});

loadAll().catch(err => {
  console.error(err);
  alert("No se pudieron cargar los datos. Revisa las reglas de Firestore.");
});
