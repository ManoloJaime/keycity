import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { firebaseConfig, SITE_NAME, USER_DOMAIN, CALL_SERVER, ADMIN_UIDS } from "./firebase-config.js?v=8e6d6860";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export { firebaseConfig, SITE_NAME, USER_DOMAIN, CALL_SERVER, ADMIN_UIDS };

// Tipo de perfil: Administrador, Maestro o Alumno
export function roleOf(profile, uid) {
  if (ADMIN_UIDS.includes(uid || profile?.id) || profile?.admin === true) return { key: "admin", label: "Administrador", icon: "🛡️" };
  if (profile?.role === "teacher") return { key: "teacher", label: "Maestro", icon: "🎓" };
  return { key: "student", label: "Alumno", icon: "🎒" };
}
// Administrador principal (fijo en firebase-config.js; no se le puede quitar el rol)
export const isMainAdmin = uid => uid === ADMIN_UIDS[0];
// Administradores (ven todo) y dueño de cada clase (las clases viejas, sin maestro, son del administrador)
export const isAdmin = uid => ADMIN_UIDS.includes(uid);
export const ownerOf = g => g?.teacherId || ADMIN_UIDS[0];
// Clases que se muestran en las herramientas: el administrador ve todas; cada maestro, las suyas
export const visibleGroups = (list, uid) => isAdmin(uid) ? list : list.filter(g => ownerOf(g) === uid);
// Materiales y exámenes: son privados de quien los creó hasta que los publica (shared: true).
// Un maestro ve lo suyo y lo publicado por otros; el administrador, todo. extra = filtros adicionales (where…)
export async function teacherVisible(name, uid, extra = []) {
  const c = collection(db, name);
  const snaps = isAdmin(uid)
    ? [await getDocs(query(c, ...extra))]
    : await Promise.all([getDocs(query(c, where("createdBy", "==", uid), ...extra)), getDocs(query(c, where("shared", "==", true), ...extra))]);
  const out = new Map();
  snaps.forEach(s => s.docs.forEach(d => out.set(d.id, { id: d.id, ...d.data() })));
  return [...out.values()];
}
export const roleBadge = (profile, uid) => {
  const r = roleOf(profile, uid);
  return `<span class="role-badge role-${r.key}" title="Tipo de perfil">${r.icon} ${r.label}</span>`;
};

// "anal42" -> "anal42@alumnos.keycity.app"; un correo completo se deja igual (profesor)
export function toEmail(input) {
  const v = input.trim().toLowerCase();
  return v.includes("@") ? v : `${v}@${USER_DOMAIN}`;
}

export function waitForUser() {
  return new Promise(res => {
    const off = onAuthStateChanged(auth, u => { off(); res(u); });
  });
}

export async function getProfile(uid) {
  const s = await getDoc(doc(db, "users", uid));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}

const halt = () => new Promise(() => {}); // detiene la página mientras redirige

// Protege una página: solo deja pasar al rol indicado ("teacher", "student" o ambos en un arreglo)
export async function requireRole(role) {
  const user = await waitForUser();
  if (!user) { location.replace("index.html"); return halt(); }
  let profile = null;
  try { profile = await getProfile(user.uid); } catch (e) { console.error(e); }
  if (!profile || profile.active !== true) {
    await signOut(auth);
    location.replace("index.html?e=inactiva");
    return halt();
  }
  // Maestro con rol de administrador (lo da el administrador desde Maestros)
  if (profile.role === "teacher" && profile.admin === true && !ADMIN_UIDS.includes(user.uid)) ADMIN_UIDS.push(user.uid);
  if (![].concat(role).includes(profile.role)) {
    location.replace(profile.role === "teacher" ? "admin.html" : "app.html");
    return halt();
  }
  return { user, profile };
}

export async function logout() {
  await signOut(auth);
  location.replace("index.html");
}

export function applySiteName() {
  document.querySelectorAll(".site-name").forEach(el => (el.textContent = SITE_NAME));
  document.title = document.title.replace("Key City", SITE_NAME);
}

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Convierte links de YouTube / Drive / Docs en versión incrustable; null = abrir en pestaña nueva
export function embedUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith("youtube.com") && u.searchParams.get("v"))
      return `https://www.youtube-nocookie.com/embed/${u.searchParams.get("v")}`;
    if (u.hostname === "youtu.be")
      return `https://www.youtube-nocookie.com/embed${u.pathname}`;
    const f = u.pathname.match(/\/file\/d\/([^/]+)/);
    if (u.hostname === "drive.google.com" && f)
      return `https://drive.google.com/file/d/${f[1]}/preview`;
    const d = u.pathname.match(/^\/(document|presentation|spreadsheets)\/d\/([^/]+)/);
    if (u.hostname === "docs.google.com" && d)
      return `https://docs.google.com/${d[1]}/d/${d[2]}/preview`;
  } catch (e) { /* link inválido */ }
  return null;
}
