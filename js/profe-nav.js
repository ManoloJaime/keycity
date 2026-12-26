// Barra lateral del profe: Mi perfil, Mis clases, La Plaza, herramientas y Cerrar sesión.
// Se pone en todas las páginas del profe. Se puede plegar (solo íconos); en celular se abre con ☰.
import { app, db, esc, logout, roleBadge, isAdmin, ownerOf } from "./firebase.js?v=c19f1cc2";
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
  { id: "examenes", icon: "📝", label: "Exámenes", href: "profe-examenes.html" },
  { id: "alumnos", icon: "👥", label: "Alumnos", href: "admin.html#alumnos" },
  { id: "extras", icon: "📎", label: "Extras", href: "admin.html#extras" },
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
  const paint = () => { const n = stu + staff, b = $("tnav-unread"); if (b) { b.hidden = !n; b.textContent = n > 99 ? "99+" : n; } };
  idle0(() => Promise.all([import("./buzon.js"), myStudentIds(uid)]).then(([m, mine]) => {
    m.watchTeacherInbox(raw => {
      // Solo las conversaciones con alumnos de tus clases
      const all = mine ? Object.fromEntries(Object.entries(raw).filter(([sid]) => mine.has(sid))) : raw;
      stu = Object.values(all).reduce((a, x) => a + (Number(x?.unreadT) || 0), 0);
      paint();
      document.dispatchEvent(new CustomEvent("kc-inbox", { detail: all }));
    });
    // Mensajes de otros maestros
    m.watchStaffInbox(uid, all => {
      staff = Object.values(all).reduce((a, x) => a + (Number(x?.unread) || 0), 0);
      paint();
      document.dispatchEvent(new CustomEvent("kc-staff", { detail: all }));
    });
  }).catch(e => console.warn(e)));

  // Personaje al día (si se usa en el círculo)
  if (!(profile.photoMode !== "avatar" && profile.photo)) {
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 400));
    idle(() => fetchLook(uid).then(() => refreshTeacherNav(profile, uid)).catch(() => {}));
  }
}

// Alumnos de tus clases (para no avisarte de los mensajes de los alumnos de otro maestro)
async function myStudentIds(uid) {
  try {
    const { collection, getDocs, query, where } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js");
    const [g, s] = await Promise.all([getDocs(collection(db, "groups")), getDocs(query(collection(db, "users"), where("role", "==", "student")))]);
    const mine = new Set(g.docs.filter(d => ownerOf(d.data()) === uid).map(d => d.id));
    return new Set(s.docs.filter(d => mine.has(d.data().groupId)).map(d => d.id));
  } catch (e) { console.warn(e); return null; }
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
