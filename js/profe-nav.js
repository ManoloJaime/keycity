// Barra lateral del profe: Mi perfil, Mis clases, La Plaza, herramientas y Cerrar sesión.
// Se pone en todas las páginas del profe. Se puede plegar (solo íconos); en celular se abre con ☰.
import { app, db, esc, logout, roleBadge, roleOf, isAdmin, ownerOf } from "./firebase.js?v=c19f1cc2";
import { avatarHtml, lookOf, defaultColor } from "./avatar.js?v=336389a9";

const $ = id => document.getElementById(id);
const pref = k => { try { return localStorage.getItem("kc-" + k); } catch (e) { return null; } };
const setPref = (k, v) => { try { localStorage.setItem("kc-" + k, v); } catch (e) { /* sin almacenamiento */ } };

// active: "perfil" | "clases" | "plaza" | "libros" | "examenes" | "alumnos" | "extras" | "envivo" | "tienda"
const MAIN = [
  { id: "clases", icon: "🏫", label: "Mis clases", href: "admin.html#clases" },
  { id: "horario", icon: "🗓️", label: "Horario", href: "admin.html#horario" },
  { id: "plaza", icon: "🏙️", label: "La Plaza", href: "plaza.html" }
];
const TOOLS = [
  { id: "mensajes", icon: "💬", label: "Mensajes", href: "admin.html#mensajes" },
  { id: "libros", icon: "📖", label: "Libros", href: "libros.html" },
  { id: "materiales", icon: "📚", label: "Materiales", href: "materiales.html" },
  { id: "examenes", icon: "📝", label: "Exámenes", href: "profe-examenes.html" },
  { id: "alumnos", icon: "👥", label: "Alumnos", href: "admin.html#alumnos" },
  { id: "envivo", icon: "📹", label: "En vivo", href: "envivo.html" },
  { id: "tienda", icon: "🛍️", label: "La Tienda", href: "tienda.html" }
];

// Solo el administrador: los maestros y toda la escuela
const ADMIN_ITEMS = [
  { id: "maestros", icon: "🧑‍🏫", label: "Maestros", href: "admin.html#maestros" },
  { id: "escuela", icon: "🏫", label: "Escuela", href: "admin.html#escuela" }
];

// ---------- Imagen de perfil (foto o personaje) ----------
// Tu personaje se guarda en este navegador para que aparezca al instante; se actualiza en segundo plano.
const lookKey = uid => "look-" + uid;
export function cachedLook(uid) {
  try { return JSON.parse(pref(lookKey(uid)) || "null"); } catch (e) { return null; }
}
export async function fetchLook(uid) {
  const { getDatabase, ref, get } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js");
  const av = (await get(ref(getDatabase(app), `avatars/${uid}`))).val() || {};
  const data = { look: lookOf(av), color: av.color || defaultColor(uid) };
  setPref(lookKey(uid), JSON.stringify(data));
  return data;
}
// Círculo con la cara de un personaje (look y color como en La Tienda)
export function lookCircle(look = {}, color = "#1fa2ff", size = 40, teacher = false) {
  return `<span class="pfp pfp-avatar" style="--s:${size}px;--c:${esc(color)}"><span class="pfp-fig">${avatarHtml(look, teacher, 0)}</span></span>`;
}
// Círculo con la foto, o con la cara del personaje si no hay foto (o si elegiste el personaje)
export function avatarCircle(profile, uid, size = 44) {
  const usePhoto = profile.photoMode !== "avatar" && profile.photo;
  if (usePhoto) return `<span class="pfp" style="--s:${size}px"><img src="${esc(profile.photo)}" alt=""></span>`;
  const d = cachedLook(uid) || { look: {}, color: defaultColor(uid) };
  return lookCircle(d.look, d.color, size, true);
}

// ---------- La barra ----------
export function mountTeacherNav({ user, profile, active = "", onLogout = logout }) {
  const uid = user.uid;
  document.body.classList.add("tnav-on");
  if (pref("tnav") === "1") document.body.classList.add("tnav-collapsed");

  const link = it => `<a class="tnav-item ${it.id === active ? "here" : ""}" href="${it.href}" title="${it.label}"
      ${it.id === active ? 'aria-current="page"' : ""}><span class="tnav-ic" aria-hidden="true">${it.icon}</span><span class="tnav-tx">${it.label}</span>${it.id === "mensajes" ? '<span class="tnav-badge" id="tnav-unread" hidden></span>' : ""}</a>`;
  const nav = document.createElement("aside");
  nav.className = "tnav";
  nav.id = "tnav";
  nav.setAttribute("aria-label", "Menú del profe");
  nav.innerHTML = `
    <button class="tnav-fold" type="button" aria-label="Plegar menú" title="Plegar menú"><span aria-hidden="true">«</span></button>
    <a class="tnav-me ${active === "perfil" ? "here" : ""}" href="admin.html#perfil" title="Mi perfil">
      <span id="tnav-pfp">${avatarCircle(profile, uid, 46)}</span>
      <span class="tnav-tx"><strong id="tnav-name">${esc(profile.displayName || "Profe")}</strong>${roleBadge(profile, uid)}</span>
    </a>
    <nav class="tnav-list">
      ${MAIN.map(link).join("")}
      <p class="tnav-sec"><span class="tnav-tx">Herramientas</span></p>
      ${TOOLS.map(link).join("")}
      ${isAdmin(uid) ? `<p class="tnav-sec"><span class="tnav-tx">Administración</span></p>${ADMIN_ITEMS.map(link).join("")}` : ""}
    </nav>
    <button class="tnav-item tnav-out" type="button" title="Cerrar sesión"><span class="tnav-ic" aria-hidden="true">🚪</span><span class="tnav-tx">Cerrar sesión</span></button>`;
  document.body.prepend(nav);
  const shade = document.createElement("div");
  shade.className = "tnav-shade";
  document.body.prepend(shade);

  // Lo que la barra ya ofrece no se repite arriba
  document.querySelectorAll('.topbar #logout, .topbar #back-panel, .topbar a[href="admin.html"]').forEach(el => (el.hidden = true));
  // Botón ☰ para celular
  const burger = document.createElement("button");
  burger.className = "tnav-burger";
  burger.type = "button";
  burger.setAttribute("aria-label", "Abrir menú");
  burger.textContent = "☰";
  document.querySelector(".topbar")?.prepend(burger);

  const mobile = () => matchMedia("(max-width: 760px)").matches;
  const setOpen = on => document.body.classList.toggle("tnav-open", on);
  const syncFold = () => {
    const folded = document.body.classList.contains("tnav-collapsed");
    const b = nav.querySelector(".tnav-fold");
    b.querySelector("span").textContent = folded ? "»" : "«";
    b.title = b.ariaLabel = folded ? "Abrir menú" : "Plegar menú";
  };
  nav.querySelector(".tnav-fold").onclick = () => {
    if (mobile()) return setOpen(false);
    const on = !document.body.classList.contains("tnav-collapsed");
    document.body.classList.toggle("tnav-collapsed", on);
    setPref("tnav", on ? "1" : "0");
    syncFold();
  };
  burger.onclick = () => setOpen(true);
  shade.onclick = () => setOpen(false);
  nav.addEventListener("click", e => { if (e.target.closest("a") && mobile()) setOpen(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") setOpen(false); });
  nav.querySelector(".tnav-out").onclick = () => onLogout();
  syncFold();

  // Mensajes sin leer de tus alumnos (en segundo plano)
  const idle0 = window.requestIdleCallback || (fn => setTimeout(fn, 500));
  let stu = 0, staff = 0;
  const data = { dir: null, inbox: {}, staff: {} };
  const fabUi = mountMessageFab(uid, () => data);
  const paint = () => {
    const n = stu + staff, txt = n > 99 ? "99+" : n;
    for (const b of [$("tnav-unread"), $("fab-unread")]) if (b) { b.hidden = !n; b.textContent = txt; }
    fabUi.render();
  };
  idle0(() => Promise.all([import("./buzon.js?v=a659fb61"), loadDirectory(uid)]).then(([m, dir]) => {
    data.dir = dir || { ids: null, students: [], teachers: [] };
    paint();
    // Si algo de lo nuevo falla, el resto del buzón sigue funcionando
    try { m.startPresence(uid); m.watchPresence(); data.nameTag = m.nameTag; } catch (e) { console.warn("presencia:", e); }
    const mine = dir?.ids;
    m.watchTeacherInbox(raw => {
      // Solo las conversaciones con alumnos de tus clases
      const all = mine ? Object.fromEntries(Object.entries(raw).filter(([sid]) => mine.has(sid))) : raw;
      data.inbox = all;
      stu = Object.values(all).reduce((a, x) => a + (Number(x?.unreadT) || 0), 0);
      paint();
      document.dispatchEvent(new CustomEvent("kc-inbox", { detail: all }));
    });
    // Mensajes de otros maestros
    m.watchStaffInbox(uid, all => {
      data.staff = all;
      staff = Object.values(all).reduce((a, x) => a + (Number(x?.unread) || 0), 0);
      paint();
      document.dispatchEvent(new CustomEvent("kc-staff", { detail: all }));
    });
  }).catch(e => { console.warn(e); data.dir = data.dir || { ids: null, students: [], teachers: [] }; data.error = true; paint(); }));

  // Personaje al día (si se usa en el círculo)
  if (!(profile.photoMode !== "avatar" && profile.photo)) {
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 400));
    idle(() => fetchLook(uid).then(() => refreshTeacherNav(profile, uid)).catch(() => {}));
  }
}

// Tus alumnos y los demás maestros (para el buzón y el botón de mensajes)
async function loadDirectory(uid) {
  try {
    const { collection, getDocs, query, where } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js");
    const [g, s, t] = await Promise.all([
      getDocs(collection(db, "groups")),
      getDocs(query(collection(db, "users"), where("role", "==", "student"))),
      getDocs(query(collection(db, "users"), where("role", "==", "teacher")))
    ]);
    const gname = Object.fromEntries(g.docs.filter(d => ownerOf(d.data()) === uid).map(d => [d.id, d.data().name]));
    const students = s.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => gname[x.groupId] && x.active !== false)
      .map(x => ({ id: x.id, name: x.displayName || x.username, sub: gname[x.groupId] + (x.username ? " · " + x.username : ""), kind: "s" }));
    const teachers = t.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => x.id !== uid && x.active !== false)
      .map(x => ({ id: x.id, name: x.displayName || x.email, sub: roleOf(x, x.id).label, kind: "t", profile: x }));
    return { ids: new Set(students.map(x => x.id)), students, teachers };
  } catch (e) { console.warn(e); return null; }
}

// ---------- Botón flotante de mensajes (esquina inferior derecha) ----------
function mountMessageFab(uid, getData) {
  const fab = document.createElement("button");
  fab.type = "button"; fab.className = "msg-fab"; fab.id = "msg-fab";
  fab.setAttribute("aria-label", "Mensajes"); fab.title = "Mensajes";
  fab.innerHTML = `<span aria-hidden="true">💬</span><span class="msg-fab-badge" id="fab-unread" hidden></span>`;
  const panel = document.createElement("div");
  panel.className = "msg-panel"; panel.hidden = true;
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "Mensajes");
  panel.innerHTML = `
    <div class="mp-head"><strong>💬 Mensajes</strong><button type="button" class="th-close" aria-label="Cerrar">✕</button></div>
    <input class="mp-q" type="search" placeholder="✏️ Nuevo mensaje: busca a alguien…" aria-label="Buscar a quién escribir" autocomplete="off">
    <div class="mp-list"><p class="muted small">Cargando…</p></div>`;
  document.body.append(panel, fab);
  const q = panel.querySelector(".mp-q"), list = panel.querySelector(".mp-list");
  const norm = x => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const circle = c => c.kind === "t" ? avatarCircle(c.profile, c.id, 36) : lookCircle({}, defaultColor(c.id), 36);
  const row = c => `<button type="button" class="mp-row" data-kind="${c.kind}" data-id="${c.id}">${circle(c)}
      <span class="grow"><strong>${getData().nameTag ? getData().nameTag(c.name, { staff: c.kind === "t", uid: c.id }) : esc(c.name)}</strong><small>${c.last ? `${c.mineLast ? "Tú: " : ""}${esc(c.last)}` : (c.kind === "t" ? "🧑‍🏫 " : "🎒 ") + esc(c.sub)}</small></span>
      ${c.unread ? `<span class="dot-badge">${c.unread}</span>` : ""}</button>`;
  function render() {
    const d = getData();
    if (!d.dir) { list.innerHTML = `<p class="muted small">Cargando…</p>`; return; }
    if (d.error && !d.dir.students.length && !d.dir.teachers.length) { list.innerHTML = `<p class="muted small">No se pudo cargar. Recarga la página con Ctrl + F5.</p>`; return; }
    const all = [...d.dir.teachers, ...d.dir.students].map(c => {
      const m = c.kind === "t" ? d.staff[c.id] : d.inbox[c.id];
      return { ...c, unread: Number(c.kind === "t" ? m?.unread : m?.unreadT) || 0, lastAt: m?.lastAt || 0, last: m?.lastText || "",
        mineLast: c.kind === "t" ? m?.lastFrom === uid : m?.lastFrom === "t" };
    });
    const term = norm(q.value.trim());
    if (term) {
      const hits = all.filter(c => norm(c.name + " " + c.sub).includes(term)).sort((a, b) => a.kind.localeCompare(b.kind) * -1 || a.name.localeCompare(b.name, "es"));
      list.innerHTML = hits.length ? hits.slice(0, 40).map(row).join("") : `<p class="muted small">Nadie coincide con “${esc(q.value)}”.</p>`;
      return;
    }
    const recent = all.filter(c => c.lastAt).sort((a, b) => b.unread - a.unread || b.lastAt - a.lastAt).slice(0, 12);
    const rest = all.filter(c => !c.lastAt);
    const sec = (t, arr) => arr.length ? `<p class="mp-sec">${t}</p>${arr.map(row).join("")}` : "";
    list.innerHTML = (sec("Recientes", recent)
      + sec("Maestros", rest.filter(c => c.kind === "t").sort((a, b) => a.name.localeCompare(b.name, "es")))
      + sec("Alumnos", rest.filter(c => c.kind === "s").sort((a, b) => a.sub.localeCompare(b.sub, "es", { numeric: true }) || a.name.localeCompare(b.name, "es"))))
      || `<p class="muted small">Todavía no tienes alumnos ni otros maestros.</p>`;
  }
  const open = on => {
    panel.hidden = !on; fab.classList.toggle("on", on); fab.setAttribute("aria-expanded", on);
    if (on) { q.value = ""; render(); q.focus(); }
  };
  fab.onclick = () => open(panel.hidden);
  panel.querySelector(".th-close").onclick = () => open(false);
  q.oninput = render;
  q.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); list.querySelector(".mp-row")?.click(); } });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden) open(false); });
  document.addEventListener("click", e => { if (!panel.hidden && !e.target.closest(".msg-panel, .msg-fab")) open(false); });
  list.addEventListener("click", async e => {
    const b = e.target.closest(".mp-row");
    if (!b) return;
    const d = getData(), m = await import("./buzon.js?v=a659fb61");
    open(false);
    if (b.dataset.kind === "t") {
      const t = d.dir.teachers.find(x => x.id === b.dataset.id);
      m.openStaffThread({ me: uid, other: t.id, title: t.name, subtitle: t.sub });
    } else {
      const st = d.dir.students.find(x => x.id === b.dataset.id);
      m.openThread({ sid: st.id, who: "t", title: st.name, subtitle: st.sub });
    }
  });
  return { render: () => { if (!panel.hidden) render(); } };
}

// Vuelve a dibujar el nombre y la imagen (después de editar el perfil)
export function refreshTeacherNav(profile, uid) {
  const p = $("tnav-pfp"), n = $("tnav-name");
  if (p) p.innerHTML = avatarCircle(profile, uid, 46);
  if (n) n.textContent = profile.displayName || "Profe";
}

// Marca la sección actual (en la página de inicio, que cambia de vista sin recargar)
export function setNavActive(id) {
  document.querySelectorAll(".tnav-item, .tnav-me").forEach(a => {
    const href = a.getAttribute("href") || "";
    const here = id === "perfil" ? a.classList.contains("tnav-me") : href.endsWith("#" + id) || (id === "clases" && href.endsWith("#clases"));
    a.classList.toggle("here", here);
    if (here) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
}
