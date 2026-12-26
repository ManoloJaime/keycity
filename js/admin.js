import { auth, db, firebaseConfig, USER_DOMAIN, SITE_NAME, requireRole, logout, applySiteName, esc, roleBadge, isAdmin, isMainAdmin, ownerOf, ADMIN_UIDS, teacherVisible } from "./firebase.js?v=f03801f4";
import { mountTeacherNav, refreshTeacherNav, setNavActive, avatarCircle, fetchLook, lookCircle } from "./profe-nav.js?v=ea67bb0d";
import { openThread, openStaffThread, rtdb, fmtTime, nameTag } from "./buzon.js?v=6e9551fc";
import { lookOf, defaultColor } from "./avatar.js?v=336389a9";
import { ref as dbRef, get as dbGet, set as dbSet } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { gradeAttempt } from "./grading.js?v=c8c985a1";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, EmailAuthProvider, reauthenticateWithCredential, updatePassword } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, deleteField,
  serverTimestamp, query, where, writeBatch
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
// Toda la escuela (para el administrador) y los maestros
const ADMIN = isAdmin(me.uid);
let showPw = false;
let allGroups = [], allStudents = [], teachers = [];
const isAdminT = t => isAdmin(t.id) || t.admin === true;
const teacherName = uid => { const t = teachers.find(x => x.id === uid); return t ? (t.displayName || t.email || "Maestro") : (uid === me.uid ? (myProfile.displayName || "Tú") : "—"); };
const bookData = {}; // bookId → { units, items }
const groupName = id => allGroups.find(g => g.id === id)?.name ?? "Sin grupo";
// El administrador puede abrir cualquier clase y a cualquier alumno
const findStudent = id => (ADMIN ? allStudents : students).find(x => x.id === id);
const sortEs = (a, b) => String(a).localeCompare(String(b), "es", { numeric: true });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- Vistas: #clases · #clase/<id> · #perfil · #alumnos[/<grupo>] · #extras ----------
const VIEWS = ["clases", "clase", "horario", "perfil", "alumnos", "extras", "mensajes", "maestros", "escuela"];
const ADMIN_VIEWS = ["maestros", "escuela"];
const SUB = { clases: "Mis clases", clase: "Mis clases", horario: "Horario", perfil: "Mi perfil", alumnos: "Alumnos", extras: "Extras", mensajes: "Mensajes", maestros: "Maestros", escuela: "Escuela" };
function route() {
  let [view, arg] = decodeURIComponent(location.hash.slice(1)).split("/");
  if (view === "extras") { location.replace("materiales.html"); return; } // Extras ahora es Materiales
  if (!VIEWS.includes(view) || (ADMIN_VIEWS.includes(view) && !ADMIN)) { if (location.hash) history.replaceState(null, "", "#clases"); view = "clases"; }
  VIEWS.forEach(v => ($(`view-${v}`).hidden = v !== view));
  setNavActive(view === "clase" ? "clases" : view);
  $("top-sub").textContent = `Ayuntamiento · ${SUB[view]}`;
  if (view === "clase") renderClass(arg);
  if (view === "perfil") renderProfile();
  if (view === "mensajes") { renderThreads(); renderStaff(); }
  if (view === "horario") renderCalendar();
  if (view === "maestros") renderTeachers();
  if (view === "escuela") renderSchool();
  if (view === "alumnos" && arg && groups.some(g => g.id === arg)) {
    $("new-group").value = arg; $("filter-group").value = arg; renderStudents();
  }
  window.scrollTo({ top: 0 });
}
addEventListener("hashchange", route);

// ---------- Carga ----------
async function loadAll() {
  const [g, s, m, b, e, t] = await Promise.all([
    getDocs(collection(db, "groups")),
    getDocs(query(collection(db, "users"), where("role", "==", "student"))),
    teacherVisible("materials", me.uid),
    getDocs(collection(db, "books")),
    teacherVisible("exams", me.uid),
    getDocs(query(collection(db, "users"), where("role", "==", "teacher")))
  ]);
  allGroups = g.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortEs(a.name, b.name));
  allStudents = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => sortEs(a.displayName, b.displayName));
  teachers = t.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (isMainAdmin(b.id) - isMainAdmin(a.id)) || (isAdminT(b) - isAdminT(a)) || sortEs(a.displayName, b.displayName));
  // Mis clases y mis alumnos (los alumnos sin clase los ve el administrador)
  groups = allGroups.filter(x => ownerOf(x) === me.uid);
  const mine = new Set(groups.map(x => x.id));
  students = allStudents.filter(x => mine.has(x.groupId) || (ADMIN && !allGroups.some(y => y.id === x.groupId)));
  materials = m.map(d => ({ groupIds: [], ...d }))
    .sort((a, b) => sortEs(a.unit, b.unit) || (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  books = b.docs.map(d => ({ id: d.id, ...d.data() }));
  exams = e.map(d => ({ groupIds: [], ...d })).sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
  // Unidades y contenidos de los libros que usan tus clases (para el avance)
  await Promise.all([...new Set((ADMIN ? allGroups : groups).map(x => x.bookId).filter(Boolean))].map(loadBook));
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

// ---------- Horario ----------
// schedule = { days: [0-6] (0 = domingo), start: "10:00", dur: 60 (min), end: "11:00",
//              limited: true/false, from: "2027-01-08", to: "2027-06-30", off: [{ date: "2027-03-21", note: "Feriado" }] }
const DAY = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const DAY_LONG = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTH = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MONTH_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // la semana empieza en lunes
const listEs = a => a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " y " + a.at(-1);
const toMin = t => { const [h, m] = String(t || "").split(":").map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
const fromMin = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseYmd = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const fmtDate = s => { const d = parseYmd(s); return `${d.getDate()} ${MONTH[d.getMonth()]}`; };
const durOf = sc => Number(sc?.dur) || (toMin(sc?.end) != null && toMin(sc?.start) != null ? toMin(sc.end) - toMin(sc.start) : 60);
const endOf = sc => sc?.start ? fromMin(toMin(sc.start) + durOf(sc)) : "";
// ¿Hay clase ese día? → { on: true } · { off: "Feriado" } (día sin clase) · null (no toca)
function occurs(sc, date) {
  if (!sc?.days?.length || !sc.days.includes(date.getDay())) return null;
  const k = ymd(date);
  if (sc.limited && ((sc.from && k < sc.from) || (sc.to && k > sc.to))) return null;
  const off = (sc.off || []).find(o => o.date === k);
  return off ? { off: off.note || "Sin clase" } : { on: true };
}
function schedText(sc) {
  if (!sc?.days?.length) return "";
  const days = WEEK.filter(d => sc.days.includes(d)).map(d => DAY[d]);
  const range = sc.limited && (sc.from || sc.to) ? ` · ${sc.from ? fmtDate(sc.from) : "…"} al ${sc.to ? fmtDate(sc.to) : "…"}` : "";
  return `${listEs(days)}${sc.start ? " · " + sc.start + "–" + endOf(sc) : ""}${range}`;
}
// "En clase ahora", "Hoy 10:00", "Próxima: Mié 10:00", "Empieza el 8 ene" o "Terminó"
function nextText(sc) {
  if (!sc?.days?.length) return "";
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  if (sc.limited && sc.to && ymd(now) > sc.to) return "Terminó";
  const st = toMin(sc.start), en = st != null ? st + durOf(sc) : null;
  const today = occurs(sc, now);
  if (today?.on && st != null) {
    if (mins >= st && mins < en) return "🟢 En clase ahora";
    if (mins < st) return `Hoy ${sc.start}`;
  }
  for (let k = 1; k <= 400; k++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k);
    if (sc.limited && sc.to && ymd(d) > sc.to) return "Terminó";
    if (occurs(sc, d)?.on) {
      if (sc.limited && sc.from && ymd(now) < sc.from) return `Empieza el ${fmtDate(ymd(d))}`;
      return `Próxima: ${k === 1 ? "mañana" : k < 7 ? DAY[d.getDay()] : fmtDate(ymd(d))}${sc.start ? " " + sc.start : ""}`;
    }
  }
  return "";
}

// ---------- Mensajes sin leer (los avisa la barra lateral) ----------
let inbox = {};
document.addEventListener("kc-inbox", e => {
  inbox = e.detail || {};
  document.querySelectorAll("[data-unread]").forEach(el => {
    const n = Number(inbox[el.dataset.unread]?.unreadT) || 0;
    el.hidden = !n; el.textContent = n;
  });
  if (!$("view-mensajes").hidden) renderThreads();
});
const unreadBadge = sid => { const n = Number(inbox[sid]?.unreadT) || 0; return `<span class="dot-badge" data-unread="${sid}" ${n ? "" : "hidden"}>${n}</span>`; };

// Personajes de los alumnos (para su círculo)
let avatars = null;
async function loadAvatars() {
  if (avatars) return avatars;
  try { avatars = (await dbGet(dbRef(rtdb, "avatars"))).val() || {}; } catch (e) { console.warn(e); avatars = {}; }
  return avatars;
}
const studentCircle = (s, size = 38) => {
  const av = avatars?.[s.id] || {};
  return lookCircle(lookOf(av), av.color || defaultColor(s.id), size);
};

// ---------- Apariencia de cada clase: color propio (o el del libro) e imagen de banner ----------
const CLASS_COLORS = ["#16794a", "#2b7bb9", "#d4573b", "#5b4bc4", "#e0a100", "#00a6a6", "#ff5d8f", "#8d6346", "#4361ee", "#23263a"];
const colorOf = g => g.color || bookOf(g)?.color || "#16794a";
// Fondo de la cabecera: el color y, si hay, la imagen (oscurecida un poco para que se lea el texto)
const bannerStyle = g => g.banner
  ? `background-image:linear-gradient(180deg, rgba(0,0,0,.05), rgba(0,0,0,.55)), url('${g.banner}');background-size:cover;background-position:center ${Number(g.bannerY ?? 50)}%`
  : "";

// ---------- Mis clases ----------
function renderClasses() {
  const first = (myProfile.displayName || "").split(" ")[0];
  $("hello").textContent = first ? `Hola, ${first} 👋` : "Mis clases";
  const activeStudents = students.filter(s => s.active).length;
  $("hello-sub").textContent = `${plural(groups.length, "clase", "clases")} · ${plural(activeStudents, "alumno", "alumnos")}`;
  $("class-grid").innerHTML = orderedGroups().map(g => {
    const b = bookOf(g), p = progressOf(g), n = studentsOf(g.id).length;
    return `<div class="class-card" role="link" tabindex="0" data-open="${g.id}" style="--bc:${esc(colorOf(g))}"
        aria-description="Arrastra para acomodar, o usa Ctrl + flechas">
      <div class="cc-top ${g.banner ? "has-banner" : ""}" style="${bannerStyle(g)}"><span class="cc-grip" title="Arrastra para acomodar" aria-hidden="true">⠿</span><h2>${esc(g.name)}</h2><div class="cc-book">${b ? "📖 " + esc(b.title) : "Sin libro asignado"}${g.lang === "en" ? ` <span class="lang-pill" title="Los alumnos ven la plataforma en inglés">🇺🇸 EN</span>` : ""}</div>
        ${g.schedule?.days?.length ? `<div class="cc-sched">🗓️ ${esc(schedText(g.schedule))}<b>${esc(nextText(g.schedule))}</b>${nextText(g.schedule) === "Terminó" ? `<button type="button" class="renew-pill" data-renew="${g.id}">🔄 Renovar</button>` : ""}</div>` : ""}</div>
      <div class="cc-body">
        <div class="cc-stats"><span>👥 <b>${n}</b> ${n === 1 ? "alumno" : "alumnos"}</span>${p ? `<span>📈 <b>${p.pct}%</b> del libro</span>` : ""}</div>
        ${p ? `<div class="bar" title="${p.pub} de ${p.total} contenidos publicados"><span style="--p:${p.pct}%"></span></div>
          <div class="cc-where">${p.now ? `Van en la unidad ${p.now.n}: ${esc(p.now.title || "")}` : "Aún no publicas contenidos del libro"}</div>` : ""}
        <div class="cc-actions">
          <a class="btn btn-sm btn-call" href="envivo.html?grupo=${encodeURIComponent(g.id)}" title="Iniciar llamada con ${esc(g.name)}">📹 Llamada</a>
          <span class="btn btn-sm">Abrir →</span>
        </div>
      </div>
    </div>`;
  }).join("") || `<p class="muted">Aún no tienes clases. Crea la primera con el botón +.</p>`;
}
// Orden de tus clases (el que acomodaste arrastrando; si no, por nombre)
const orderedGroups = () => [...groups].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || sortEs(a.name, b.name));

// ---------- Acomodar clases arrastrando (con un rebote suave) ----------
const BOUNCE = "cubic-bezier(.34, 1.56, .64, 1)";
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// FLIP: recuerda dónde estaba cada tarjeta y la anima hasta su lugar nuevo
function flip(cards, change) {
  const before = new Map(cards.map(c => [c, c.getBoundingClientRect()]));
  change();
  if (reduceMotion()) return;
  for (const c of cards) {
    const a = before.get(c), b = c.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 380, easing: BOUNCE });
  }
}
let dragged = false;
async function saveOrder() {
  const ids = [...$("class-grid").querySelectorAll("[data-open]")].map(c => c.dataset.open);
  const b = writeBatch(db);
  ids.forEach((id, i) => { const g = groups.find(x => x.id === id); if (g && g.order !== i) { g.order = i; b.update(doc(db, "groups", id), { order: i }); } });
  try { await b.commit(); } catch (err) { console.error(err); alert("No se pudo guardar el orden (" + (err.code || err.message) + ")."); }
}
$("class-grid").addEventListener("pointerdown", e => {
  const card = e.target.closest(".class-card[data-open]");
  if (!card || e.button > 0) return;
  const onGrip = !!e.target.closest(".cc-grip");
  if (!onGrip && (e.pointerType !== "mouse" || e.target.closest("a, button, input"))) return; // en pantallas táctiles se arrastra desde ⠿
  const grid = $("class-grid"), x0 = e.clientX, y0 = e.clientY;
  let ghost = null, hole = null, offX = 0, offY = 0, raf = 0, lastX = x0, lastY = y0;
  const start = () => {
    const r = card.getBoundingClientRect();
    offX = x0 - r.left; offY = y0 - r.top;
    hole = document.createElement("div");
    hole.className = "class-card cc-hole";
    hole.style.height = r.height + "px";
    card.after(hole);
    ghost = card;
    Object.assign(ghost.style, { width: r.width + "px", height: r.height + "px", left: r.left + "px", top: r.top + "px" });
    ghost.classList.add("cc-dragging");
    document.body.classList.add("cc-drag-on");
  };
  const place = () => {
    raf = 0;
    ghost.style.left = lastX - offX + "px";
    ghost.style.top = lastY - offY + "px";
    // ¿Sobre qué tarjeta va? Se inserta antes o después según el centro
    const others = [...grid.querySelectorAll(".class-card[data-open]:not(.cc-dragging)")];
    let target = null, after = false;
    for (const c of others) {
      const r = c.getBoundingClientRect();
      if (lastX >= r.left && lastX <= r.right && lastY >= r.top && lastY <= r.bottom) { target = c; after = lastX > r.left + r.width / 2; break; }
    }
    if (!target) return;
    const ref = after ? target.nextElementSibling : target;
    if (ref === hole || (after && target.nextElementSibling === hole) || (!after && target.previousElementSibling === hole && ref === target)) return;
    flip(others, () => grid.insertBefore(hole, ref));
  };
  const move = ev => {
    lastX = ev.clientX; lastY = ev.clientY;
    if (!ghost) {
      if (Math.hypot(lastX - x0, lastY - y0) < 6) return;
      start();
    }
    ev.preventDefault();
    if (!raf) raf = requestAnimationFrame(place);
  };
  const up = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", up);
    removeEventListener("pointercancel", up);
    if (!ghost) return;
    dragged = true;
    cancelAnimationFrame(raf);
    const from = ghost.getBoundingClientRect(), to = hole.getBoundingClientRect();
    hole.replaceWith(ghost);
    ghost.classList.remove("cc-dragging");
    ["width", "height", "left", "top"].forEach(k => ghost.style.removeProperty(k)); // el color (--bc) se queda
    document.body.classList.remove("cc-drag-on");
    if (!reduceMotion()) ghost.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(1.04)` }, { transform: "none" }], { duration: 420, easing: BOUNCE });
    saveOrder();
    setTimeout(() => (dragged = false), 0);
  };
  addEventListener("pointermove", move, { passive: false });
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
});
// Con el teclado: Ctrl + ← → ↑ ↓ mueve la tarjeta enfocada
$("class-grid").addEventListener("keydown", e => {
  const card = e.target.closest?.(".class-card[data-open]");
  if (!card || !(e.ctrlKey || e.metaKey) || !e.key.startsWith("Arrow")) return;
  e.preventDefault();
  const cards = [...$("class-grid").querySelectorAll(".class-card[data-open]")];
  const i = cards.indexOf(card), back = e.key === "ArrowLeft" || e.key === "ArrowUp";
  const j = back ? i - 1 : i + 1;
  if (j < 0 || j >= cards.length) return;
  flip(cards, () => (back ? cards[j].before(card) : cards[j].after(card)));
  card.focus();
  saveOrder();
});

const openCard = e => {
  if (dragged) return;
  if (e.target.closest("a, button, input, form, .cc-grip")) return;
  const c = e.target.closest("[data-open]");
  if (c) location.hash = "clase/" + c.dataset.open;
};
$("class-grid").addEventListener("click", openCard);
$("class-grid").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.matches("[data-open]")) openCard(e); });
$("new-class").onclick = () => openClassSettings(null);

// ---------- Una clase ----------
let current = null;
function renderClass(id) {
  const g = (ADMIN ? allGroups : groups).find(x => x.id === id);
  if (!g) { location.hash = "clases"; return; }
  current = g;
  const b = bookOf(g), p = progressOf(g), list = (ADMIN ? allStudents : students).filter(s => s.groupId === id);
  const act = list.filter(s => s.active);
  $("view-clase").style.setProperty("--bc", colorOf(g));
  $("class-hero").setAttribute("style", bannerStyle(g));
  $("class-hero").classList.toggle("has-banner", !!g.banner);
  const sc = g.schedule;
  $("class-hero").innerHTML = `<div class="grow"><h1>${esc(g.name)}</h1>
      <p class="hero-sched">${sc?.days?.length ? `🗓️ ${esc(schedText(sc))} <b>${esc(nextText(sc))}</b>${nextText(sc) === "Terminó" ? ` <button type="button" class="renew-pill" data-renew="${g.id}">🔄 Renovar</button>` : ""}` : `<button type="button" class="link-btn" data-gear>🗓️ Agregar horario</button>`}</p>
      <p>${plural(act.length, "alumno", "alumnos")} · ${b ? "📖 " + esc(b.title) : "sin libro"}${p ? ` · ${p.pct}% del libro` : ""}</p></div>
    <div class="hero-icons">
      <a class="icon-round call" href="envivo.html?grupo=${encodeURIComponent(g.id)}" title="Iniciar llamada" aria-label="Iniciar llamada">📹</a>
      <button type="button" class="icon-round" data-gear title="Ajustes de la clase" aria-label="Ajustes de la clase">⚙️</button>
    </div>`;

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
  const drawStudents = () => {
    $("c-students").innerHTML = list.length ? `<div class="mini-list">${list.sort((a, b) => (b.active - a.active) || sortEs(a.displayName, b.displayName)).map(s => `
      <div class="mini-row st-row ${s.active ? "" : "off"}">${studentCircle(s)}
        <div class="grow"><strong>${esc(s.displayName)}</strong><div class="meta mono">${esc(s.username)}${s.active ? "" : " · desactivada"}${showPw ? ` · 🔑 <span data-notranslate>${pwCache.get(s.id) ? esc(pwCache.get(s.id)) : "<em>sin guardar</em>"}</span>` : ""}</div></div>
        <button type="button" class="icon-round sm" data-msg="${s.id}" title="Mensaje privado" aria-label="Mensaje privado a ${esc(s.displayName)}">💬${unreadBadge(s.id)}</button>
        <button type="button" class="icon-round sm" data-menu="${s.id}" title="Opciones" aria-label="Opciones de ${esc(s.displayName)}" aria-haspopup="menu">⋯</button>
      </div>`).join("")}</div>` : `<p class="muted">Esta clase aún no tiene alumnos.</p>`;
  };
  drawStudents();
  const pwBtn = $("c-show-pw");
  pwBtn.hidden = !ADMIN || !list.length;
  pwBtn.textContent = showPw ? "🙈 Ocultar" : "👁️ Contraseñas";
  pwBtn.onclick = async () => {
    showPw = !showPw;
    pwBtn.textContent = showPw ? "🙈 Ocultar" : "👁️ Contraseñas";
    if (showPw) { pwBtn.disabled = true; await Promise.all(list.map(s => readPassword(s.id))); pwBtn.disabled = false; }
    if (current?.id === id) drawStudents();
  };
  loadAvatars().then(() => { if (current?.id === id) drawStudents(); });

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

// ---------- Ajustes de la clase (engrane): nombre, horario y eliminar ----------
$("cs-days").innerHTML = WEEK.map(d => `<label><input type="checkbox" value="${d}"><span>${DAY[d]}</span></label>`).join("");
$("view-clase").addEventListener("click", e => { if (e.target.closest("[data-gear]")) openClassSettings(); });
// Ajustes de una clase existente, o una clase nueva (g = null) con todas sus opciones
let editing = null;
function openClassSettings(g = current) {
  editing = g;
  const isNew = !g;
  const sc = g?.schedule || {};
  $("cs-title").textContent = isNew ? "➕ Nueva clase" : "⚙️ Ajustes de la clase";
  $("cs-save").textContent = isNew ? "Crear clase" : "Guardar";
  $("cs-name").value = g?.name || "";
  $("cs-book").innerHTML = `<option value="">— Sin libro por ahora —</option>` +
    [...books].sort((a, b) => sortEs(a.title, b.title)).map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join("");
  $("cs-book").value = g?.bookId || "";
  $("cs-lang").value = g?.lang === "en" ? "en" : "es";
  $("cs-teacher-wrap").hidden = !ADMIN;
  if (ADMIN) {
    $("cs-teacher").innerHTML = teachers.filter(t => t.active !== false || t.id === ownerOf(g || {})).map(t => `<option value="${t.id}">${esc(t.displayName || t.email)}${isAdminT(t) ? " (administrador)" : ""}</option>`).join("");
    $("cs-teacher").value = g ? ownerOf(g) : me.uid;
  }
  look = { color: g?.color || "", banner: g?.banner || "", bannerY: Number(g?.bannerY ?? 50) };
  $("cs-banner-msg").textContent = "";
  drawLook();
  $("cs-days").querySelectorAll("input").forEach(i => (i.checked = (sc.days || []).includes(Number(i.value))));
  $("cs-start").value = sc.start || "";
  setDur(sc.days?.length ? durOf(sc) : 60);
  $("cs-limited").checked = !!sc.limited;
  $("cs-limits").hidden = !sc.limited;
  $("cs-from").value = sc.from || "";
  $("cs-to").value = sc.to || "";
  csOff.list = [...(sc.off || [])];
  csOff.draw();
  $("cs-renew").hidden = !(sc.limited && sc.to);
  showEnds();
  $("cs-error").textContent = "";
  const n = isNew ? 0 : students.filter(s => s.groupId === g.id).length;
  $("cs-delete").hidden = isNew;
  $("cs-delete").disabled = n > 0;
  $("cs-del-note").textContent = n ? "Para eliminarla, primero mueve a sus alumnos a otra clase." : "";
  $("class-dlg").showModal();
  if (isNew) $("cs-name").focus();
}
document.querySelectorAll("dialog [data-close]").forEach(b => (b.onclick = () => b.closest("dialog").close()));
// Apariencia (en la ventana de ajustes): vista previa en vivo
let look = { color: "", banner: "", bannerY: 50 };
const dlgBookColor = () => books.find(b => b.id === $("cs-book").value)?.color;
function drawLook() {
  const g = editing, color = look.color || dlgBookColor() || "#16794a";
  const pv = $("cs-preview");
  pv.style.setProperty("--bc", color);
  pv.setAttribute("style", `--bc:${color};` + bannerStyle({ banner: look.banner, bannerY: look.bannerY }));
  $("cs-preview-name").textContent = $("cs-name").value || g?.name || "Nueva clase";
  const bookColor = dlgBookColor();
  $("cs-colors").innerHTML = (bookColor ? `<button type="button" role="radio" class="sw sw-book ${!look.color ? "on" : ""}" data-color="" aria-checked="${!look.color}" title="El color del libro" style="--sw:${esc(bookColor)}">📖</button>` : "")
    + CLASS_COLORS.map(c => `<button type="button" role="radio" class="sw ${look.color === c ? "on" : ""}" data-color="${c}" aria-checked="${look.color === c}" style="--sw:${c}" aria-label="Color ${c}"></button>`).join("")
    + `<label class="sw sw-custom ${look.color && !CLASS_COLORS.includes(look.color) ? "on" : ""}" title="Otro color" style="--sw:${esc(look.color && !CLASS_COLORS.includes(look.color) ? look.color : "#ffffff")}">🎨<input type="color" id="cs-color-custom" value="${esc(look.color || color)}"></label>`;
  $("cs-banner-del").hidden = !look.banner;
  $("cs-banner-pos-wrap").hidden = !look.banner;
  $("cs-banner-pos").value = look.bannerY;
}
$("cs-colors").addEventListener("click", e => { const b = e.target.closest("[data-color]"); if (b) { look.color = b.dataset.color; drawLook(); } });
$("cs-colors").addEventListener("input", e => { if (e.target.id === "cs-color-custom") { look.color = e.target.value; const pv = $("cs-preview"); pv.style.setProperty("--bc", look.color); } });
$("cs-colors").addEventListener("change", e => { if (e.target.id === "cs-color-custom") drawLook(); });
$("cs-name").addEventListener("input", () => ($("cs-preview-name").textContent = $("cs-name").value || "Nueva clase"));
$("cs-book").onchange = drawLook;
$("cs-banner-pos").oninput = e => { look.bannerY = Number(e.target.value); $("cs-preview").style.backgroundPosition = `center ${look.bannerY}%`; };
$("cs-banner-del").onclick = () => { look.banner = ""; drawLook(); };
// La imagen se recorta a 1200×400 como máximo y se comprime para que pese poco
$("cs-banner-file").onchange = async e => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  $("cs-banner-msg").textContent = "Preparando imagen…";
  try {
    const url = URL.createObjectURL(f);
    const im = new Image(); im.src = url; await im.decode(); URL.revokeObjectURL(url);
    const W = Math.min(1200, im.naturalWidth), H = Math.round(W * Math.min(im.naturalHeight / im.naturalWidth, 0.6));
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const sh = im.naturalWidth * (H / W); // recorte centrado (la franja se mueve después con el control)
    c.getContext("2d").drawImage(im, 0, Math.max(0, (im.naturalHeight - sh) / 2), im.naturalWidth, Math.min(sh, im.naturalHeight), 0, 0, W, H);
    let data = "", q = 0.8;
    do { data = c.toDataURL("image/webp", q); if (!data.startsWith("data:image/webp")) data = c.toDataURL("image/jpeg", q); q -= 0.15; } while (data.length > 250000 && q > 0.3);
    look.banner = data; look.bannerY = 50;
    $("cs-banner-msg").textContent = "Imagen lista: dale Guardar.";
    drawLook();
  } catch (err) { console.warn(err); $("cs-banner-msg").textContent = "No se pudo abrir esa imagen."; }
};

// Duración (si es un valor que no está en la lista, se agrega)
function setDur(m) {
  const sel = $("cs-dur");
  if (![...sel.options].some(o => Number(o.value) === m)) sel.add(new Option(`${m} min`, m));
  sel.value = String(m);
}
const showEnds = () => {
  const st = $("cs-start").value;
  $("cs-ends").textContent = st ? `Termina a las ${fromMin(toMin(st) + Number($("cs-dur").value))}.` : "";
};
$("cs-start").oninput = showEnds;
$("cs-dur").onchange = showEnds;
$("cs-limited").onchange = e => {
  $("cs-limits").hidden = !e.target.checked;
  if (e.target.checked && !$("cs-from").value) $("cs-from").value = ymd(new Date());
};
// Días sin clase: editor reutilizable (ajustes de la clase y renovar)
function offEditor(prefix, onChange = () => {}) {
  const ed = { list: [] };
  ed.draw = () => {
    ed.list.sort((a, b) => a.date.localeCompare(b.date));
    $(`${prefix}-off-list`).innerHTML = ed.list.map((o, i) => `<span class="off-chip">🚫 ${esc(DAY[parseYmd(o.date).getDay()])} ${esc(fmtDate(o.date))}${o.note ? " · " + esc(o.note) : ""}
      <button type="button" data-off="${i}" aria-label="Quitar">×</button></span>`).join("") || `<span class="muted small">Ninguno.</span>`;
    onChange();
  };
  $(`${prefix}-off-btn`).onclick = () => {
    const date = $(`${prefix}-off-date`).value;
    if (!date) return $(`${prefix}-off-date`).focus();
    if (!ed.list.some(o => o.date === date)) ed.list.push({ date, note: $(`${prefix}-off-note`).value.trim().slice(0, 40) });
    $(`${prefix}-off-date`).value = ""; $(`${prefix}-off-note`).value = "";
    ed.draw();
  };
  $(`${prefix}-off-list`).addEventListener("click", e => { const i = e.target.dataset.off; if (i !== undefined) { ed.list.splice(Number(i), 1); ed.draw(); } });
  return ed;
}
const csOff = offEditor("cs");
$("class-form").addEventListener("submit", async e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const name = $("cs-name").value.trim();
  const days = [...$("cs-days").querySelectorAll("input:checked")].map(i => Number(i.value));
  const start = $("cs-start").value, dur = Number($("cs-dur").value) || 60;
  const limited = $("cs-limited").checked, from = $("cs-from").value, to = $("cs-to").value;
  if (!name) return;
  if (days.length && !start) { $("cs-error").textContent = "Pon a qué hora empieza la clase."; return; }
  if (limited && (!from || !to)) { $("cs-error").textContent = "Elige desde qué día y hasta qué día hay clase."; return; }
  if (limited && to < from) { $("cs-error").textContent = "La fecha final debe ser después de la inicial."; return; }
  const schedule = { days, start, dur, end: fromMin(toMin(start) + dur), limited };
  if (limited) Object.assign(schedule, { from, to, off: csOff.list.filter(o => o.date >= from && o.date <= to) });
  else if (csOff.list.length) schedule.off = csOff.list;
  const bookId = $("cs-book").value;
  if (editing?.bookId && bookId !== editing.bookId &&
      !confirm(`¿Cambiar el libro de ${editing.name}? Lo que publicaste del libro anterior dejará de verse (no se borra).`)) return;
  try {
    if (!editing) {
      // Clase nueva: va al final de tu lista (si las demás aún no tienen orden, se les fija el actual)
      const list = orderedGroups();
      if (list.some(g => typeof g.order !== "number")) {
        const b = writeBatch(db);
        list.forEach((g, i) => { g.order = i; b.update(doc(db, "groups", g.id), { order: i }); });
        await b.commit();
      }
      const teacherId = ADMIN ? ($("cs-teacher").value || me.uid) : me.uid;
      const data = { name, teacherId, order: teacherId === me.uid ? list.length : 1e6, createdAt: serverTimestamp() };
      if ($("cs-lang").value === "en") data.lang = "en";
      if (bookId) data.bookId = bookId;
      if (days.length) data.schedule = schedule;
      if (look.color) data.color = look.color;
      if (look.banner) Object.assign(data, { banner: look.banner, bannerY: look.bannerY });
      const ref = await addDoc(collection(db, "groups"), data);
      $("class-dlg").close();
      await loadAll();
      location.hash = teacherId === me.uid ? "clase/" + ref.id : "escuela";
      return;
    }
    const teacherId = ADMIN ? ($("cs-teacher").value || ownerOf(editing)) : ownerOf(editing);
    if (teacherId !== ownerOf(editing) && !confirm(`¿Pasar ${editing.name} a ${teacherName(teacherId)}? Sus alumnos se van con la clase.`)) return;
    await updateDoc(doc(db, "groups", editing.id), {
      name, teacherId, lang: $("cs-lang").value === "en" ? "en" : deleteField(), schedule: days.length ? schedule : deleteField(), bookId: bookId || deleteField(),
      color: look.color || deleteField(), banner: look.banner || deleteField(), bannerY: look.banner ? look.bannerY : deleteField()
    });
    $("class-dlg").close();
    await loadAll();
    if (teacherId !== me.uid) location.hash = "escuela";
  } catch (err) { console.error(err); $("cs-error").textContent = "No se pudo guardar (" + (err.code || err.message) + ")."; }
});
$("cs-delete").onclick = async () => {
  if (!editing || !confirm(`¿Eliminar la clase ${editing.name}?`)) return;
  await deleteDoc(doc(db, "groups", editing.id));
  $("class-dlg").close();
  location.hash = "clases";
  loadAll();
};

// ---------- Renovar: mismo horario, nuevas fechas y feriados ----------
const rnOff = offEditor("rn", () => countRenew());
let renewing = null;
// Cuántas clases habrá en el periodo (sin contar los días sin clase)
function countRenew() {
  const from = $("rn-from").value, to = $("rn-to").value;
  if (!renewing || !from || !to || to < from) { $("rn-count").textContent = ""; return; }
  const sc = { ...renewing.schedule, limited: true, from, to, off: rnOff.list };
  let n = 0;
  for (let d = parseYmd(from); ymd(d) <= to; d = addDays(d, 1)) if (occurs(sc, d)?.on) n++;
  $("rn-count").textContent = `Serán ${plural(n, "clase", "clases")} en ese periodo.`;
}
function openRenew(g) {
  const sc = g?.schedule;
  if (!sc?.days?.length) return;
  renewing = g;
  // Propuesta: empieza al día siguiente de que terminó (o hoy) y dura lo mismo que el periodo anterior
  const today = ymd(new Date());
  const len = sc.from && sc.to ? Math.round((parseYmd(sc.to) - parseYmd(sc.from)) / 864e5) : 90;
  const start = sc.to && ymd(addDays(parseYmd(sc.to), 1)) > today ? ymd(addDays(parseYmd(sc.to), 1)) : today;
  $("rn-from").value = start;
  $("rn-to").value = ymd(addDays(parseYmd(start), Math.max(len, 7)));
  $("rn-sched").innerHTML = `<strong>${esc(g.name)}</strong> · ${esc(WEEK.filter(d => sc.days.includes(d)).map(d => DAY[d]).join(", "))} · ${esc(sc.start)}–${esc(endOf(sc))}`;
  rnOff.list = [];
  rnOff.draw();
  $("rn-error").textContent = "";
  $("class-dlg").close();
  $("renew-dlg").showModal();
}
$("rn-from").oninput = countRenew;
$("rn-to").oninput = countRenew;
$("cs-renew").onclick = () => openRenew(current);
document.addEventListener("click", e => {
  const b = e.target.closest("[data-renew]");
  if (b) { e.preventDefault(); e.stopPropagation(); openRenew(groups.find(g => g.id === b.dataset.renew)); }
}, true);
$("renew-form").addEventListener("submit", async e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const from = $("rn-from").value, to = $("rn-to").value;
  if (!from || !to) { $("rn-error").textContent = "Elige las dos fechas."; return; }
  if (to < from) { $("rn-error").textContent = "La fecha final debe ser después de la inicial."; return; }
  const sc = renewing.schedule;
  // El periodo anterior queda guardado (por si quieres consultarlo después)
  const past = [...(sc.past || []), ...(sc.from && sc.to ? [{ from: sc.from, to: sc.to }] : [])].slice(-10);
  const schedule = { ...sc, limited: true, from, to, off: rnOff.list.filter(o => o.date >= from && o.date <= to), past };
  try {
    await updateDoc(doc(db, "groups", renewing.id), { schedule });
    $("renew-dlg").close();
    await loadAll();
  } catch (err) { console.error(err); $("rn-error").textContent = "No se pudo guardar (" + (err.code || err.message) + ")."; }
});

// ---------- Cada alumno: mensaje y menú de opciones ----------
const menu = document.createElement("div");
menu.className = "pop-menu";
menu.setAttribute("role", "menu");
menu.hidden = true;
document.body.append(menu);
let menuFor = null;
const closeMenu = () => { menu.hidden = true; menuFor = null; };
document.addEventListener("click", e => {
  const msg = e.target.closest("[data-msg]"), m = e.target.closest("[data-menu]");
  if (msg) {
    const s = findStudent(msg.dataset.msg);
    if (s) openThread({ sid: s.id, who: "t", title: s.displayName, subtitle: groupName(s.groupId) + " · " + s.username });
    return;
  }
  if (m) {
    e.stopPropagation();
    if (menuFor === m.dataset.menu) return closeMenu();
    const s = findStudent(m.dataset.menu);
    menuFor = s.id;
    menu.innerHTML = `
      <button role="menuitem" data-act="grades">📊 Ver sus calificaciones</button>
${ADMIN ? `<button role="menuitem" data-act="seepw">👁️ Ver contraseña</button>` : ""}
      <button role="menuitem" data-act="password">🔑 Nueva contraseña</button>
      <button role="menuitem" data-act="move">🔀 Mover a otra clase</button>
      <button role="menuitem" data-act="toggle" class="${s.active ? "danger" : ""}">${s.active ? "⛔ Desactivar cuenta" : "✅ Activar cuenta"}</button>`;
    menu.hidden = false;
    const r = m.getBoundingClientRect();
    const w = menu.offsetWidth;
    menu.style.top = `${r.bottom + window.scrollY + 6}px`;
    menu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + window.scrollX}px`;
    menu.querySelector("button").focus();
    return;
  }
  if (!e.target.closest(".pop-menu")) closeMenu();
});
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
menu.addEventListener("click", async e => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  const s = findStudent(menuFor);
  closeMenu();
  if (!act || !s) return;
  if (act === "grades") return showGrades(s);
  if (act === "password") return resetPassword(s, $("c-students"));
  if (act === "seepw") {
    const pw = await readPassword(s.id);
    if (pw) return showNewPassword(s, pw, $("c-students"), "🔑 Contraseña de");
    return alert(`La contraseña de ${s.displayName} no está guardada (su cuenta se creó antes de esta función). Usa 🔑 Nueva contraseña para darle una que sí quede guardada.`);
  }
  if (act === "move") {
    $("mv-title").textContent = `Mover a ${s.displayName}`;
    $("mv-group").innerHTML = (ADMIN ? allGroups : groups).map(g => `<option value="${g.id}" ${g.id === s.groupId ? "selected" : ""}>${esc(g.name)}${ADMIN && ownerOf(g) !== me.uid ? " · " + esc(teacherName(ownerOf(g))) : ""}</option>`).join("");
    $("move-dlg").dataset.sid = s.id;
    return $("move-dlg").showModal();
  }
  if (act === "toggle") {
    if (s.active && !confirm(`¿Desactivar la cuenta de ${s.displayName}? Ya no podrá entrar.`)) return;
    await updateDoc(doc(db, "users", s.id), { active: !s.active });
    loadAll();
  }
});
$("move-form").addEventListener("submit", async e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const sid = $("move-dlg").dataset.sid, to = $("mv-group").value;
  const s = findStudent(sid);
  if (s && to && to !== s.groupId) await updateDoc(doc(db, "users", sid), { groupId: to });
  $("move-dlg").close();
  loadAll();
});

// Calificaciones de un alumno en todos sus exámenes y prácticas
async function showGrades(s) {
  $("gr-title").textContent = `📊 ${s.displayName}`;
  $("gr-body").innerHTML = `<p class="muted">Cargando…</p>`;
  $("grades-dlg").showModal();
  try {
    const at = await getDocs(query(collection(db, "attempts"), where("uid", "==", s.id)));
    const mine = Object.fromEntries(at.docs.map(d => [d.data().examId, d.data()]));
    const list = exams.filter(x => x.status !== "draft" && ((x.groupIds || []).includes(s.groupId) || mine[x.id]));
    const rows = await Promise.all(list.map(async x => {
      const a = mine[x.id];
      let txt = `<span class="muted small">Sin presentar</span>`;
      if (a) {
        const key = (await getDoc(doc(db, "examKeys", x.id))).data() || {};
        const r = gradeAttempt(x.questions || [], key.answers || {}, a.answers || {}, key.overrides?.[s.id] || {});
        txt = `<span class="score">${r.total ? Math.round((r.points / r.total) * 100) : 0}%</span> <span class="muted small">${r.points}/${r.total}</span>`;
      }
      return `<div class="mini-row ${a ? "" : "off"}"><div class="grow"><strong>${x.mode === "exam" ? "📝" : "🎯"} ${esc(x.title)}</strong>
        <div class="meta">${esc(x.unit || "")}</div></div>${txt}
        <a class="btn btn-sm" href="profe-examenes.html?resultados=${encodeURIComponent(x.id)}">Ver</a></div>`;
    }));
    $("gr-body").innerHTML = rows.length ? `<div class="mini-list">${rows.join("")}</div>` : `<p class="muted">Todavía no hay exámenes ni prácticas para su clase.</p>`;
  } catch (err) { console.error(err); $("gr-body").innerHTML = `<p class="error">No se pudieron cargar (${esc(err.code || err.message)}).</p>`; }
}

// ---------- Horario: calendario de tus clases (semana o mes) ----------
let calView = "week", calDate = new Date();
const startOfWeek = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
// De quién es el horario: "me" (mis clases), "all" (todos los maestros) o el uid de un maestro
let calWho = "me";
const calGroups = () => !ADMIN || calWho === "me" ? groups : calWho === "all" ? allGroups : allGroups.filter(g => ownerOf(g) === calWho);
const scheduled = () => calGroups().filter(g => g.schedule?.days?.length && g.schedule.start);
const initials = n => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("");
const whoTag = g => ADMIN && calWho === "all" ? ` · ${teacherName(ownerOf(g))}` : "";
// Clases de un día: [{ g, st, en, off }]
const eventsOn = d => scheduled().map(g => {
  const o = occurs(g.schedule, d);
  return o && { g, st: toMin(g.schedule.start), en: toMin(g.schedule.start) + durOf(g.schedule), off: o.off || null };
}).filter(Boolean).sort((a, b) => a.st - b.st);

document.querySelectorAll("[data-calview]").forEach(b => (b.onclick = () => {
  calView = b.dataset.calview;
  document.querySelectorAll("[data-calview]").forEach(x => x.classList.toggle("on", x === b));
  renderCalendar();
}));
$("cal-prev").onclick = () => { calDate = calView === "week" ? addDays(calDate, -7) : new Date(calDate.getFullYear(), calDate.getMonth() - 1, 1); renderCalendar(); };
$("cal-next").onclick = () => { calDate = calView === "week" ? addDays(calDate, 7) : new Date(calDate.getFullYear(), calDate.getMonth() + 1, 1); renderCalendar(); };
$("cal-today").onclick = () => { calDate = new Date(); renderCalendar(); };
$("cal").addEventListener("click", e => { const c = e.target.closest("[data-cls]"); if (c) location.hash = "clase/" + c.dataset.cls; });
$("cal-who").onchange = e => { calWho = e.target.value; renderCalendar(); };

function renderCalendar() {
  if (ADMIN) {
    const sel = $("cal-who");
    sel.hidden = false;
    sel.innerHTML = `<option value="me">Mis clases</option><option value="all">Todos los maestros</option>` +
      teachers.filter(t => t.id !== me.uid).map(t => `<option value="${t.id}">🧑‍🏫 ${esc(t.displayName || t.email)}</option>`).join("");
    if (![...sel.options].some(o => o.value === calWho)) calWho = "me";
    sel.value = calWho;
  }
  const list = scheduled();
  $("cal-empty").hidden = !!list.length;
  const today = ymd(new Date());
  if (calView === "week") {
    const w0 = startOfWeek(calDate), days = [...Array(7)].map((_, i) => addDays(w0, i)), w6 = days[6];
    $("cal-title").textContent = w0.getMonth() === w6.getMonth()
      ? `${w0.getDate()} al ${w6.getDate()} de ${MONTH_LONG[w0.getMonth()]} ${w0.getFullYear()}`
      : `${w0.getDate()} ${MONTH[w0.getMonth()]} al ${w6.getDate()} ${MONTH[w6.getMonth()]} ${w6.getFullYear()}`;
    const evs = days.map(eventsOn);
    const all = evs.flat();
    // Horas visibles: de la clase más temprana a la más tarde (mínimo 8:00 a 15:00)
    let lo = Math.min(8 * 60, ...all.map(e => e.st)), hi = Math.max(15 * 60, ...all.map(e => e.en));
    lo = Math.floor(lo / 60) * 60; hi = Math.ceil(hi / 60) * 60;
    const H = 52, px = m => ((m - lo) / 60) * H;
    const total = evs.reduce((a, l) => a + l.filter(e => !e.off).length, 0);
    $("cal-sub").textContent = `${plural(total, "clase", "clases")} esta semana.`;
    const hours = [];
    for (let m = lo; m < hi; m += 60) hours.push(m);
    const now = new Date(), nowM = now.getHours() * 60 + now.getMinutes();
    $("cal").className = "cal cal-week";
    $("cal").innerHTML = `
      <div class="cw-head"><span></span>${days.map(d => `<span class="${ymd(d) === today ? "today" : ""}">${DAY[d.getDay()]} <b>${d.getDate()}</b></span>`).join("")}</div>
      <div class="cw-body" style="height:${px(hi)}px">
        <div class="cw-hours">${hours.map(m => `<span style="top:${px(m)}px">${fromMin(m)}</span>`).join("")}</div>
        ${days.map((d, i) => {
          const es = evs[i];
          // Clases que se enciman: se reparten el ancho
          const cols = es.map(e => es.filter(x => x.st < e.en && x.en > e.st));
          return `<div class="cw-day ${ymd(d) === today ? "today" : ""}">
            ${hours.map(m => `<i style="top:${px(m)}px"></i>`).join("")}
            ${es.map((e, k) => {
              const n = cols[k].length, pos = cols[k].indexOf(e);
              return `<button type="button" class="cw-ev ${e.off ? "off" : ""}" data-cls="${e.g.id}" style="--bc:${esc(colorOf(e.g))};top:${px(e.st)}px;height:${Math.max(px(e.en) - px(e.st) - 2, 22)}px;left:calc(${(pos / n) * 100}% + 2px);width:calc(${100 / n}% - 4px)"
                title="${esc(e.g.name)}${esc(whoTag(e.g))} · ${fromMin(e.st)}–${fromMin(e.en)}${e.off ? " · " + esc(e.off) : ""}">
                <strong>${esc(e.g.name)}${ADMIN && calWho === "all" ? ` <span class="cw-who">${esc(initials(teacherName(ownerOf(e.g))))}</span>` : ""}</strong><small>${e.off ? "🚫 " + esc(e.off) : `${fromMin(e.st)}–${fromMin(e.en)}`}</small></button>`;
            }).join("")}
            ${ymd(d) === today && nowM >= lo && nowM <= hi ? `<span class="cw-now" style="top:${px(nowM)}px"></span>` : ""}
          </div>`;
        }).join("")}
      </div>`;
  } else {
    const m0 = new Date(calDate.getFullYear(), calDate.getMonth(), 1);
    $("cal-title").textContent = `${MONTH_LONG[m0.getMonth()][0].toUpperCase() + MONTH_LONG[m0.getMonth()].slice(1)} ${m0.getFullYear()}`;
    const g0 = startOfWeek(m0), cells = [...Array(42)].map((_, i) => addDays(g0, i));
    let total = 0;
    $("cal").className = "cal cal-month";
    $("cal").innerHTML = `<div class="cm-head">${WEEK.map(d => `<span>${DAY[d]}</span>`).join("")}</div>
      <div class="cm-grid">${cells.map(d => {
        const es = eventsOn(d), inMonth = d.getMonth() === m0.getMonth();
        if (inMonth) total += es.filter(e => !e.off).length;
        return `<div class="cm-cell ${inMonth ? "" : "out"} ${ymd(d) === today ? "today" : ""}"><span class="cm-n">${d.getDate()}</span>
          ${es.map(e => `<button type="button" class="cm-ev ${e.off ? "off" : ""}" data-cls="${e.g.id}" style="--bc:${esc(colorOf(e.g))}"
            title="${esc(e.g.name)}${esc(whoTag(e.g))} · ${fromMin(e.st)}${e.off ? " · " + esc(e.off) : ""}">${e.off ? "🚫" : fromMin(e.st)} ${esc(e.g.name)}${ADMIN && calWho === "all" ? ` <span class="cw-who">${esc(initials(teacherName(ownerOf(e.g))))}</span>` : ""}</button>`).join("")}</div>`;
      }).join("")}</div>`;
    $("cal-sub").textContent = `${plural(total, "clase", "clases")} este mes.`;
  }
  if (!list.length) $("cal-sub").textContent = calWho === "me" ? "Tus clases aparecerán aquí cuando les pongas horario." : "Estas clases aún no tienen horario.";
  else if (ADMIN && calWho !== "me") $("cal-sub").textContent += calWho === "all" ? ` · ${plural(teachers.length, "maestro", "maestros")}` : ` · ${teacherName(calWho)}`;
}


// ---------- Mensajes: todas las conversaciones ----------
function renderThreads() {
  const ids = new Set([...Object.keys(inbox), ...students.filter(s => s.active).map(s => s.id)]);
  const rows = [...ids].map(id => ({ s: findStudent(id), m: inbox[id] || {} })).filter(r => r.s)
    .sort((a, b) => (b.m.unreadT || 0) - (a.m.unreadT || 0) || (b.m.lastAt || 0) - (a.m.lastAt || 0) || sortEs(a.s.displayName, b.s.displayName));
  const withMsgs = rows.filter(r => r.m.lastAt), without = rows.filter(r => !r.m.lastAt);
  const row = ({ s, m }) => `<div class="mini-row st-row">${studentCircle(s)}
      <div class="grow"><strong>${nameTag(s.displayName, { uid: s.id })}</strong> <span class="muted small">· ${esc(groupName(s.groupId))}</span>
        <div class="meta">${m.lastAt ? `${m.lastFrom === "t" ? "Tú: " : ""}${esc(m.lastText || "")} · ${fmtTime(m.lastAt)}` : "Sin mensajes"}</div></div>
      <button type="button" class="icon-round sm" data-msg="${s.id}" aria-label="Abrir conversación con ${esc(s.displayName)}">💬${unreadBadge(s.id)}</button></div>`;
  $("thread-list").innerHTML = (withMsgs.length ? withMsgs.map(row).join("") : `<p class="muted">Aún no tienes conversaciones. Escríbele a un alumno con 💬 desde su clase o aquí abajo.</p>`)
    + (without.length ? `<details class="more-st"><summary>Escribir a otro alumno (${without.length})</summary>${without.map(row).join("")}</details>` : "");
  if (!avatars) loadAvatars().then(() => { if (!$("view-mensajes").hidden) renderThreads(); });
}

// ---------- Mi perfil ----------
let draft = null;
function renderProfile() {
  draft = { displayName: myProfile.displayName || "", photoMode: myProfile.photoMode || (myProfile.photo ? "photo" : "avatar"), photo: myProfile.photo || "" };
  $("pf-name").value = draft.displayName;
  $("pf-email").value = me.email || "";
  $("pf-role").innerHTML = roleBadge(myProfile, me.uid);
  document.querySelectorAll("[name=pf-mode]").forEach(r => (r.checked = r.value === draft.photoMode));
  drawCircle();
  $("pf-msg").textContent = ""; $("pw-msg").textContent = "";
  $("cfg-fold").checked = document.body.classList.contains("tnav-collapsed");
  $("cfg-start").checked = pref("start") === "plaza";
  $("cfg-lang").value = myProfile.lang === "en" ? "en" : "es";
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
    await saveProfile(); // la foto se guarda en cuanto la eliges
  } catch (err) { console.warn(err); $("pf-msg").textContent = "No se pudo abrir esa imagen."; }
};
// Guarda y luego vuelve a leer tu perfil del servidor para confirmar que de verdad quedó
async function saveProfile() {
  const name = $("pf-name").value.trim().slice(0, 40) || myProfile.displayName || "Profe";
  const btn = $("pf-form").querySelector("button.btn-primary");
  btn.disabled = true;
  $("pf-msg").className = "ok-msg";
  $("pf-msg").textContent = "Guardando…";
  try {
    const data = { displayName: name, photoMode: draft.photoMode, photo: draft.photo || deleteField() };
    await updateDoc(doc(db, "users", me.uid), data);
    const back = (await getDoc(doc(db, "users", me.uid))).data() || {};
    if ((back.photo || "") !== (draft.photo || "") || back.displayName !== name) throw new Error("el servidor no conservó los cambios");
    Object.assign(myProfile, { displayName: back.displayName, photoMode: back.photoMode, photo: back.photo });
    refreshTeacherNav(myProfile, me.uid);
    renderClasses();
    $("pf-msg").textContent = "✅ Perfil guardado.";
  } catch (err) {
    console.error(err);
    $("pf-msg").className = "error";
    $("pf-msg").textContent = "No se pudo guardar (" + (err.code || err.message) + ").";
  } finally { btn.disabled = false; }
}
$("pf-form").addEventListener("submit", e => { e.preventDefault(); saveProfile(); });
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
// Idioma de tus páginas: se guarda en tu perfil (sirve en cualquier computadora) y se recarga la página
$("cfg-lang").onchange = async e => {
  const lang = e.target.value;
  e.target.disabled = true;
  try {
    await updateDoc(doc(db, "users", me.uid), { lang: lang === "en" ? "en" : deleteField() });
    try { localStorage.setItem("kc-lang", JSON.stringify({ uid: me.uid, role: "teacher", lang })); } catch (err) { /* nada */ }
    location.reload();
  } catch (err) {
    console.error(err);
    alert("No se pudo cambiar el idioma (" + (err.code || err.message) + "). ¿Publicaste las reglas nuevas de Firestore?");
    e.target.value = myProfile.lang === "en" ? "en" : "es"; e.target.disabled = false;
  }
};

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
      ? `<div class="notice"><strong>Imprime o descarga la lista.</strong> Los administradores también pueden consultar cada contraseña después en la clase (👁️ Contraseñas).</div>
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
      await savePassword(cred.user.uid, r, r.password);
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
$("student-list").addEventListener("click", e => {
  const id = e.target.dataset.reset;
  const s = id && findStudent(id);
  if (s) resetPassword(s, $("student-list"), e.target);
});
async function resetPassword(s, where, btn) {
  const pw = makePassword();
  if (!confirm(`¿Darle a ${s.displayName} una contraseña nueva? La anterior dejará de funcionar.`)) return;
  if (btn) { btn.disabled = true; btn.textContent = "Cambiando…"; }
  try {
    // Si hay copia guardada de la contraseña actual, se cambia directo (sin Apps Script)
    const old = ADMIN ? await readPassword(s.id) : null;
    if (old) {
      try {
        const cred = await signInWithEmailAndPassword(creatorAuth, `${s.username}@${USER_DOMAIN}`, old);
        await updatePassword(cred.user, pw);
        await savePassword(s.id, s, pw);
        return showNewPassword(s, pw, where);
      } catch (err) { console.warn("Cambio directo falló; se intenta con Apps Script", err); }
      finally { await signOut(creatorAuth).catch(() => {}); }
    }
    const cfg = (await getDoc(doc(db, "config", "sheets"))).data();
    if (!cfg?.url) throw new Error("Primero conecta el Apps Script de la escuela en 📝 Exámenes → Resultados → 📊 Google Sheets.");
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ key: cfg.key, action: "resetPassword", idToken: await auth.currentUser.getIdToken(), studentUid: s.id, newPassword: pw })
    });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error || "Error en Apps Script");
    await savePassword(s.id, s, pw);
    showNewPassword(s, pw, where);
  } catch (err) {
    console.error(err);
    alert(`No se pudo cambiar la contraseña.\n\n${err.message}`);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "🔑 Contraseña"; }
  }
}

// Copia de la contraseña que solo los administradores pueden leer (studentPasswords/{uid})
async function savePassword(uid, s, pw) {
  try {
    await setDoc(doc(db, "studentPasswords", uid), { password: pw, username: s.username, displayName: s.displayName, groupId: s.groupId || null, by: me.uid, at: serverTimestamp() });
  } catch (err) { console.warn("No se guardó la copia de la contraseña", err); }
}
const pwCache = new Map();
async function readPassword(uid) {
  if (!pwCache.has(uid)) {
    try { pwCache.set(uid, (await getDoc(doc(db, "studentPasswords", uid))).data()?.password || null); }
    catch (err) { console.warn(err); return null; }
  }
  return pwCache.get(uid);
}

function showNewPassword(s, pw, where = $("student-list"), label = "✅ Nueva contraseña de") {
  pwCache.set(s.id, pw);
  where.parentElement.querySelectorAll(".pw-notice").forEach(n => n.remove());
  const box = document.createElement("div");
  box.className = "notice pw-notice";
  box.innerHTML = `${label} <strong>${esc(s.displayName)}</strong>: usuario <span class="mono">${esc(s.username)}</span> · contraseña <span class="mono"><strong>${esc(pw)}</strong></span>
    <div class="actions"><button class="btn btn-sm btn-primary">🖨️ Imprimir tarjeta</button></div>`;
  box.querySelector("button").onclick = () => {
    $("print-area").innerHTML = `<div class="cred"><b>${esc(SITE_NAME)}</b>${esc(s.displayName)} · ${esc(groupName(s.groupId))}<br>
      Usuario: <span class="mono">${esc(s.username)}</span><br>Contraseña: <span class="mono">${esc(pw)}</span></div>`;
    window.print();
  };
  where.before(box);
  box.scrollIntoView({ behavior: "smooth", block: "center" });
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
  const s = findStudent(id);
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


// ---------- Maestros (solo administrador) ----------
const classesOf = uid => allGroups.filter(g => ownerOf(g) === uid);
const studentsOfTeacher = uid => { const ids = new Set(classesOf(uid).map(g => g.id)); return allStudents.filter(s => ids.has(s.groupId) && s.active); };
function renderTeachers() {
  if (!ADMIN) return;
  $("t-sub").textContent = `${plural(teachers.length, "maestro", "maestros")} · ${plural(allGroups.length, "clase", "clases")} · ${plural(allStudents.filter(s => s.active).length, "alumno activo", "alumnos activos")}`;
  $("teacher-grid").innerHTML = teachers.map(t => {
    const cls = classesOf(t.id), n = studentsOfTeacher(t.id).length, off = t.active === false;
    const canManage = !isMainAdmin(t.id) && t.id !== me.uid;
    return `<div class="teacher-card ${off ? "off" : ""}">
      ${canManage ? `<button type="button" class="icon-round sm tc-more" data-tmenu="${t.id}" aria-label="Opciones de ${esc(t.displayName || t.email)}" title="Opciones">⋯</button>` : ""}
      <div class="tc-head">${avatarCircle(t, t.id, 54)}
        <div class="grow"><strong>${esc(t.displayName || "Sin nombre")}</strong>${roleBadge(t, t.id)}<div class="muted small">${esc(t.email || "")}</div></div></div>
      <div class="tc-stats"><span>🏫 <b>${cls.length}</b> ${cls.length === 1 ? "clase" : "clases"}</span><span>👥 <b>${n}</b> ${n === 1 ? "alumno" : "alumnos"}</span></div>
      <div class="tc-classes">${cls.map(g => `<a class="tc-chip" href="#clase/${g.id}" style="--bc:${esc(colorOf(g))}">${esc(g.name)}</a>`).join("") || `<span class="muted small">Sin clases todavía. Asígnale una desde ⚙️ Ajustes de la clase.</span>`}</div>
      <div class="cc-actions">
        <button type="button" class="btn btn-sm" data-tsched="${t.id}">🗓️ Horario</button>
        ${t.id === me.uid ? "" : `<button type="button" class="btn btn-sm" data-tmsg="${t.id}">💬 Mensaje${staffBadge(t.id)}</button>`}
      </div>
      ${off ? `<p class="tc-off">⏸️ Cuenta suspendida: no puede entrar.</p>` : ""}
    </div>`;
  }).join("") || `<p class="muted">No hay maestros todavía.</p>`;
}
$("teacher-grid").addEventListener("click", e => {
  const sc = e.target.closest("[data-tsched]");
  if (sc) { calWho = sc.dataset.tsched === me.uid ? "me" : sc.dataset.tsched; location.hash = "horario"; return; }
  const ms = e.target.closest("[data-tmsg]");
  if (ms) return openStaff(ms.dataset.tmsg);
  const mn = e.target.closest("[data-tmenu]");
  if (mn) { e.stopPropagation(); return openTeacherMenu(mn); }
});

// Menú ⋯ de cada maestro: administrador, suspender y borrar
const tMenu = document.createElement("div");
tMenu.className = "pop-menu"; tMenu.role = "menu"; tMenu.hidden = true;
document.body.append(tMenu);
let tMenuFor = null;
const closeTMenu = () => { tMenu.hidden = true; tMenuFor = null; };
document.addEventListener("click", e => { if (!tMenu.hidden && !e.target.closest(".pop-menu")) closeTMenu(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeTMenu(); });
function openTeacherMenu(btn) {
  if (tMenuFor === btn.dataset.tmenu) return closeTMenu();
  const t = teachers.find(x => x.id === btn.dataset.tmenu);
  if (!t) return;
  tMenuFor = t.id;
  const off = t.active === false;
  tMenu.innerHTML = `
    <button role="menuitem" data-tact="admin">${t.admin === true ? "🎓 Quitar rol de administrador" : "🛡️ Hacer administrador"}</button>
    <button role="menuitem" data-tact="suspend" class="${off ? "" : "danger"}">${off ? "▶️ Reactivar cuenta" : "⏸️ Suspender cuenta"}</button>
    <button role="menuitem" data-tact="delete" class="danger">🗑️ Borrar cuenta</button>`;
  tMenu.hidden = false;
  const r = btn.getBoundingClientRect(), w = tMenu.offsetWidth;
  tMenu.style.top = `${r.bottom + window.scrollY + 6}px`;
  tMenu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + window.scrollX}px`;
  tMenu.querySelector("button").focus();
}
tMenu.addEventListener("click", async e => {
  const act = e.target.closest("[data-tact]")?.dataset.tact;
  const t = teachers.find(x => x.id === tMenuFor);
  closeTMenu();
  if (!act || !t || isMainAdmin(t.id) || t.id === me.uid) return;
  const who = t.displayName || t.email;
  try {
    if (act === "admin") {
      const on = t.admin !== true;
      if (!confirm(on ? `¿Hacer administrador a ${who}? Podrá ver a todos los maestros y alumnos, crear y suspender maestros y dar este mismo rol.` : `¿Quitarle el rol de administrador a ${who}? Seguirá siendo maestro.`)) return;
      await updateDoc(doc(db, "users", t.id), { admin: on ? true : deleteField() });
      t.admin = on || undefined;
    }
    if (act === "suspend") {
      const on = t.active === false;
      if (!on && !confirm(`¿Suspender la cuenta de ${who}? No podrá entrar hasta que la reactives. Sus clases y alumnos se quedan igual.`)) return;
      await updateDoc(doc(db, "users", t.id), { active: on });
      try { await dbSet(dbRef(rtdb, `teachers/${t.id}`), on ? true : null); } catch (err) { console.warn(err); }
      t.active = on;
    }
    if (act === "delete") {
      const cls = classesOf(t.id);
      if (cls.length) { alert(`${who} todavía tiene ${plural(cls.length, "clase", "clases")} (${cls.map(g => g.name).join(", ")}).\n\nPrimero pásalas a otro maestro desde ⚙️ Ajustes de cada clase.`); return; }
      if (!confirm(`¿Borrar la cuenta de ${who}?\n\nYa no podrá entrar y desaparecerá de la lista. Esto no se puede deshacer.`)) return;
      await deleteDoc(doc(db, "users", t.id));
      try { await dbSet(dbRef(rtdb, `teachers/${t.id}`), null); } catch (err) { console.warn(err); }
      teachers = teachers.filter(x => x.id !== t.id);
      alert(`Cuenta de ${who} borrada de Key City.\n\nSu correo (${t.email || "—"}) sigue registrado en Firebase: si quieres volver a usarlo, bórralo en la consola de Firebase → Authentication.`);
    }
    renderTeachers();
  } catch (err) { console.error(err); alert("No se pudo hacer el cambio (" + (err.code || err.message) + "). ¿Ya publicaste las reglas nuevas de Firestore?"); }
});

// ---------- Mensajes entre maestros ----------
let staffMeta = {};
document.addEventListener("kc-staff", e => {
  staffMeta = e.detail || {};
  document.querySelectorAll("[data-sunread]").forEach(el => {
    const n = Number(staffMeta[el.dataset.sunread]?.unread) || 0;
    el.hidden = !n; el.textContent = n;
  });
  if (!$("view-mensajes").hidden) renderStaff();
});
const staffBadge = uid => { const n = Number(staffMeta[uid]?.unread) || 0; return `<span class="dot-badge" data-sunread="${uid}" ${n ? "" : "hidden"}>${n}</span>`; };
function openStaff(uid) {
  const t = teachers.find(x => x.id === uid);
  if (t) openStaffThread({ me: me.uid, other: uid, title: t.displayName || t.email, subtitle: isAdminT(t) ? "Administrador" : "Maestro" });
}
function renderStaff() {
  const others = teachers.filter(t => t.id !== me.uid && t.active !== false)
    .sort((a, b) => (Number(staffMeta[b.id]?.unread) || 0) - (Number(staffMeta[a.id]?.unread) || 0) || (staffMeta[b.id]?.lastAt || 0) - (staffMeta[a.id]?.lastAt || 0) || sortEs(a.displayName, b.displayName));
  $("staff-card").hidden = !others.length;
  $("staff-list").innerHTML = others.map(t => {
    const m = staffMeta[t.id] || {};
    return `<div class="mini-row st-row">${avatarCircle(t, t.id, 38)}
      <div class="grow"><strong>${nameTag(t.displayName || t.email, { staff: true, uid: t.id })}</strong> ${roleBadge(t, t.id)}
        <div class="meta">${m.lastAt ? `${m.lastFrom === me.uid ? "Tú: " : ""}${esc(m.lastText || "")} · ${fmtTime(m.lastAt)}` : "Sin mensajes"}</div></div>
      <button type="button" class="icon-round sm" data-tmsg="${t.id}" aria-label="Abrir conversación con ${esc(t.displayName || t.email)}">💬${staffBadge(t.id)}</button></div>`;
  }).join("");
}
$("staff-list").addEventListener("click", e => { const b = e.target.closest("[data-tmsg]"); if (b) openStaff(b.dataset.tmsg); });

// Agregar maestro: crea su cuenta (con la segunda instancia, sin cerrar tu sesión) y su perfil
const teacherPw = () => { const c = "abcdefghjkmnpqrstuvwxyz23456789"; return [...crypto.getRandomValues(new Uint8Array(10))].map(x => c[x % c.length]).join(""); };
let pendingTeacher = null; // cuenta ya creada cuyo perfil falta guardar (para reintentar)
$("new-teacher").onclick = () => {
  $("teacher-form").reset(); pendingTeacher = null;
  $("tc-pw").value = teacherPw(); $("tc-error").textContent = ""; $("tc-save").textContent = "Crear cuenta";
  ["tc-name", "tc-email", "tc-pw"].forEach(id => ($(id).disabled = false));
  $("teacher-dlg").showModal(); $("tc-name").focus();
};
$("tc-gen").onclick = () => ($("tc-pw").value = teacherPw());
$("teacher-form").addEventListener("submit", async e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const name = $("tc-name").value.trim(), email = $("tc-email").value.trim().toLowerCase(), pw = $("tc-pw").value;
  if (!name || !email || pw.length < 8) return;
  if (!pendingTeacher && teachers.some(t => (t.email || "").toLowerCase() === email)) { $("tc-error").textContent = "Ese correo ya es maestro."; return; }
  const btn = $("tc-save"); btn.disabled = true; $("tc-error").textContent = "";
  try {
    if (!pendingTeacher) {
      btn.textContent = "Creando cuenta…";
      const cred = await createUserWithEmailAndPassword(creatorAuth, email, pw);
      pendingTeacher = { uid: cred.user.uid, name, email, pw };
      await signOut(creatorAuth);
      ["tc-name", "tc-email", "tc-pw"].forEach(id => ($(id).disabled = true));
    }
    btn.textContent = "Guardando perfil…";
    const t = pendingTeacher;
    await setDoc(doc(db, "users", t.uid), { role: "teacher", active: true, displayName: t.name, email: t.email, createdAt: serverTimestamp(), createdBy: me.uid });
    try { await dbSet(dbRef(rtdb, `teachers/${t.uid}`), true); } catch (err) { console.warn("RTDB teachers:", err); }
    $("teacher-dlg").close();
    pendingTeacher = null;
    await loadAll();
    location.hash = "maestros";
    alert(`✅ Cuenta creada.\n\nCorreo: ${t.email}\nContraseña temporal: ${t.pw}\n\nDáselos a ${t.name}. Entra en la misma página de inicio de Key City.`);
  } catch (err) {
    console.error(err);
    const msg = {
      "auth/email-already-in-use": "Ese correo ya tiene una cuenta en Firebase. Usa otro, o bórrala en la consola de Firebase (Authentication) y vuelve a intentar.",
      "auth/invalid-email": "El correo no es válido.",
      "auth/weak-password": "La contraseña es muy débil.",
      "permission-denied": "La cuenta se creó, pero no se pudo guardar su perfil: publica las reglas nuevas de Firestore y presiona Reintentar."
    }[err.code] || "No se pudo crear (" + (err.code || err.message) + ").";
    $("tc-error").textContent = msg;
    btn.textContent = pendingTeacher ? "Reintentar" : "Crear cuenta";
  } finally { btn.disabled = false; }
});

// ---------- Escuela (solo administrador): todos los alumnos y su distribución ----------
function renderSchool() {
  if (!ADMIN) return;
  const act = allStudents.filter(s => s.active);
  const noClass = allStudents.filter(s => !allGroups.some(g => g.id === s.groupId));
  $("sc-stats").innerHTML = [
    ["🧑‍🏫", teachers.filter(t => t.active !== false).length, "maestros"],
    ["🏫", allGroups.length, "clases"],
    ["👥", act.length, "alumnos activos"],
    ["💤", allStudents.length - act.length, "desactivados"],
    ["❓", noClass.length, "sin clase"]
  ].map(([i, n, l]) => `<div class="sc-stat"><span>${i}</span><b>${n}</b><small>${l}</small></div>`).join("");
  // Por maestro → por clase, con barras del número de alumnos activos
  const max = Math.max(1, ...allGroups.map(g => act.filter(s => s.groupId === g.id).length));
  $("sc-dist").innerHTML = teachers.map(t => {
    const cls = classesOf(t.id).sort((a, b) => sortEs(a.name, b.name));
    const tot = studentsOfTeacher(t.id).length;
    return `<div class="sc-teacher"><div class="sc-th">${avatarCircle(t, t.id, 34)}<strong>${esc(t.displayName || t.email)}</strong>
        <span class="muted small">${plural(cls.length, "clase", "clases")} · ${plural(tot, "alumno", "alumnos")}</span></div>
      ${cls.map(g => {
        const n = act.filter(s => s.groupId === g.id).length;
        return `<a class="sc-row" href="#clase/${g.id}"><span class="sc-name">${esc(g.name)}</span>
          <span class="sc-bar" style="--bc:${esc(colorOf(g))}"><span style="width:${(n / max) * 100}%"></span></span><b>${n}</b></a>`;
      }).join("") || `<p class="muted small">Sin clases.</p>`}</div>`;
  }).join("") + (noClass.length ? `<p class="notice">❓ ${plural(noClass.length, "alumno no tiene", "alumnos no tienen")} clase. Búscalos abajo con el filtro "Sin clase" y muévelos con ⋯ desde Alumnos.</p>` : "");
  $("sc-teacher").innerHTML = `<option value="">Todos los maestros</option>` + teachers.map(t => `<option value="${t.id}">${esc(t.displayName || t.email)}</option>`).join("");
  $("sc-teacher").value = scTeacher;
  drawSchoolTable();
  if (!avatars) loadAvatars().then(() => { if (!$("view-escuela").hidden) drawSchoolTable(); });
}
let scTeacher = "";
function drawSchoolTable() {
  const q = $("sc-q").value.trim().toLowerCase(), st = $("sc-state").value;
  const rows = allStudents.filter(s => {
    const g = allGroups.find(x => x.id === s.groupId);
    if (scTeacher && (!g || ownerOf(g) !== scTeacher)) return false;
    if (st === "on" && !s.active) return false;
    if (st === "off" && s.active) return false;
    if (st === "none" && g) return false;
    return !q || `${s.displayName} ${s.username}`.toLowerCase().includes(q);
  }).sort((a, b) => sortEs(groupName(a.groupId), groupName(b.groupId)) || sortEs(a.displayName, b.displayName));
  $("sc-body").innerHTML = rows.map(s => {
    const g = allGroups.find(x => x.id === s.groupId);
    return `<tr class="${s.active ? "" : "off"}"><td><span class="sc-st">${studentCircle(s, 28)}${esc(s.displayName || "")}</span></td>
      <td class="muted">${esc(s.username || "")}</td>
      <td>${g ? `<a href="#clase/${g.id}" class="tc-chip" style="--bc:${esc(colorOf(g))}">${esc(g.name)}</a>` : `<span class="muted">Sin clase</span>`}</td>
      <td>${g ? esc(teacherName(ownerOf(g))) : "—"}</td>
      <td>${s.active ? "✅ Activo" : "💤 Desactivado"}</td></tr>`;
  }).join("") || `<tr><td colspan="5" class="muted">Nadie coincide.</td></tr>`;
  $("sc-count").textContent = `${plural(rows.length, "alumno", "alumnos")} de ${allStudents.length}.`;
}
$("sc-q").oninput = drawSchoolTable;
$("sc-state").onchange = drawSchoolTable;
$("sc-teacher").onchange = e => { scTeacher = e.target.value; drawSchoolTable(); };
